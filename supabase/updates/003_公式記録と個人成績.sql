-- =====================================================================
-- 更新 003：公式記録の入力（記録員・iPad）と個人成績（ML2、2026年12月）
--
-- 更新 002 のあとに実行します。データは消えません。何度実行しても問題ありません。
-- （新しく作り直す場合は schema.sql に含まれているので、これは不要です）
-- =====================================================================

-- ---- 試合に記録の項目を追加 ----
-- scorer_emails：この試合の記録員（試合ごとに主催者が決める）
-- record_status：none＝未入力／in_progress＝入力中／completed＝記録員が入力完了
-- record_info  ：審判員・TD・MO・スローオフ・延長の有無（公式記録Excelに書く内容）
alter table public.matches add column if not exists scorer_emails text[] not null default '{}';
alter table public.matches add column if not exists record_status text not null default 'none';
alter table public.matches add column if not exists record_info jsonb not null default '{}'::jsonb;
alter table public.matches add column if not exists record_completed_at timestamptz;
alter table public.matches add column if not exists record_completed_by text;
do $$ begin
  alter table public.matches add constraint matches_record_status_check check (record_status in ('none', 'in_progress', 'completed'));
exception when duplicate_object then null; end $$;

-- ---- 記録（1行＝得点・7mT・警告・退場・失格・タイムアウトの1つ） ----
-- id は iPad 側で作る（電波が途切れて送り直しても二重にならないように）
create table if not exists public.match_events (
  id uuid primary key,
  match_id uuid not null references public.matches on delete cascade,
  team_id uuid not null references public.teams on delete cascade,
  -- 選手・役員のエントリー（チームのタイムアウト・オウンゴールは空）
  entry_id uuid references public.entries on delete set null,
  -- 公式記録用紙に書く番号：背番号／役員は A〜E／オウンゴールは OG／タイムアウトは空
  number text not null default '',
  kind text not null check (kind in ('goal', '7m_goal', '7m_miss', 'warning', 'suspension', 'disqualification', 'dq_report', 'timeout')),
  -- 1：前半 2：後半 3：延長1前 4：延長1後 5：延長2前 6：延長2後 7：7mTC
  period int not null check (period between 1 and 7),
  -- 試合開始からの経過時間（秒）。後半の最初は 30:00＝1800
  game_seconds int not null check (game_seconds >= 0),
  -- 同じ時刻の記録の並び順（入力した順）
  seq bigint not null default 0,
  created_at timestamptz not null default now(),
  created_by text
);
create index if not exists match_events_match on public.match_events (match_id, period, game_seconds, seq);

-- ---- 関数 ----

-- この試合の記録員か
create or replace function public.is_match_scorer(p_match uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from matches m
    where m.id = p_match and current_email() = any(m.scorer_emails) and is_tournament_member(m.tournament_id)
  )
$$;

-- 記録を書き込めるか：主催者（確定前）、または記録員（入力完了前・確定前）
create or replace function public.can_record(p_match uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from matches m
    where m.id = p_match and m.confirmed_at is null
      and (is_office(m.tournament_id) or (m.record_status <> 'completed' and is_match_scorer(m.id)))
  )
$$;

-- 記録の確認：チームは試合のチームで、選手・役員はその試合のメンバーであること
create or replace function public.match_events_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare m matches;
begin
  select * into m from matches where id = new.match_id;
  if new.team_id not in (m.home_team_id, m.away_team_id) then raise exception 'このチームはこの試合に出場していません。'; end if;
  if new.entry_id is not null and not exists (select 1 from lineups l where l.match_id = new.match_id and l.team_id = new.team_id and l.entry_id = new.entry_id) then
    raise exception 'この試合のメンバーに入っていない人です。';
  end if;
  if new.kind = 'timeout' and new.entry_id is not null then raise exception 'タイムアウトはチームで記録します。'; end if;
  new.created_by := coalesce(new.created_by, current_email());
  return new;
end
$$;

-- 記録が入ったら「入力中」にする
create or replace function public.match_events_mark() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update matches set record_status = 'in_progress' where id = coalesce(new.match_id, old.match_id) and record_status = 'none';
  return null;
end
$$;

-- 公式記録の入力画面に出す、両チームのメンバー（記録員と主催者だけ）
create or replace function public.scoresheet_roster(p_match uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m matches;
begin
  select * into m from matches where id = p_match;
  if m.id is null or not (is_office(m.tournament_id) or is_match_scorer(m.id)) then
    raise exception 'この試合の記録員として登録されていません。';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'teamId', l.team_id, 'entryId', l.entry_id, 'kind', p.kind,
      'number', case when p.kind = 'player' then e.number::text else l.officer_letter end,
      'name', p.name, 'captain', l.is_captain, 'title', coalesce(nullif(e.title, ''), p.default_title)
    ) order by l.team_id, p.kind, e.number, l.officer_letter)
    from lineups l join entries e on e.id = l.entry_id join roster_people p on p.id = e.person_id
    where l.match_id = p_match), '[]'::jsonb);
end
$$;

-- 審判員などの試合情報を保存（記録員・主催者）
create or replace function public.save_record_info(p_match uuid, p_info jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_record(p_match) then raise exception '記録を変更できません（入力完了後・確定後は主催者が「入力をやり直す」を押してください）。'; end if;
  update matches set record_info = coalesce(p_info, '{}'::jsonb),
         record_status = case when record_status = 'none' then 'in_progress' else record_status end
   where id = p_match;
end
$$;

-- 記録員の「入力完了」：記録から得点を計算して試合の結果に入れる（確定は主催者）
create or replace function public.complete_record(p_match uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m matches; hf int; af int; hs int; as_ int;
begin
  select * into m from matches where id = p_match;
  if not can_record(p_match) then raise exception '記録を完了できません。'; end if;
  select count(*) filter (where team_id = m.home_team_id and period = 1 and kind in ('goal', '7m_goal')),
         count(*) filter (where team_id = m.away_team_id and period = 1 and kind in ('goal', '7m_goal')),
         count(*) filter (where team_id = m.home_team_id and period < 7 and kind in ('goal', '7m_goal')),
         count(*) filter (where team_id = m.away_team_id and period < 7 and kind in ('goal', '7m_goal'))
    into hf, af, hs, as_ from match_events where match_id = p_match;
  update matches set record_status = 'completed', record_completed_at = now(), record_completed_by = current_email(),
         status = case when status in ('scheduled', 'postponed') then 'finished' else status end,
         home_first = hf, away_first = af, home_score = hs, away_score = as_
   where id = p_match;
end
$$;

-- 主催者が「入力をやり直す」（入力完了を取り消し、記録員がまた入力できるようにする）
create or replace function public.reopen_record(p_match uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m matches;
begin
  select * into m from matches where id = p_match;
  if m.id is null or not is_office(m.tournament_id) then raise exception '主催者だけが操作できます。'; end if;
  if m.confirmed_at is not null then raise exception '確定済みです。先に確定を取り消してください。'; end if;
  update matches set record_status = 'in_progress', record_completed_at = null, record_completed_by = null where id = p_match;
end
$$;

-- 個人成績（確定した試合の記録から集計）。大会の関係者、または公開ページがオンなら誰でも
create or replace function public.league_player_stats(p_tournament uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not (is_tournament_member(p_tournament)
                        or coalesce((select (settings ->> 'publicPage')::boolean from tournaments where id = p_tournament), false))
    then null else coalesce((
      select jsonb_agg(x order by x ->> 'teamId', (x ->> 'goals')::int desc)
      from (
        select jsonb_build_object(
          'entryId', e.id, 'teamId', e.team_id, 'divisionId', t.division_id, 'name', p.name, 'kind', p.kind,
          'number', e.number,
          'played', (select count(distinct l.match_id) from lineups l join matches mm on mm.id = l.match_id
                      where l.entry_id = e.id and mm.confirmed_at is not null),
          'goals', count(*) filter (where ev.kind in ('goal', '7m_goal')),
          'sevenGoals', count(*) filter (where ev.kind = '7m_goal'),
          'sevenAttempts', count(*) filter (where ev.kind in ('7m_goal', '7m_miss')),
          'warnings', count(*) filter (where ev.kind = 'warning'),
          'suspensions', count(*) filter (where ev.kind = 'suspension'),
          'disqualifications', count(*) filter (where ev.kind in ('disqualification', 'dq_report')),
          'reports', count(*) filter (where ev.kind = 'dq_report')
        ) as x
        from match_events ev
        join matches m on m.id = ev.match_id and m.confirmed_at is not null and m.tournament_id = p_tournament
        join entries e on e.id = ev.entry_id
        join roster_people p on p.id = e.person_id
        join teams t on t.id = e.team_id
        where ev.period < 7
        group by e.id, e.team_id, t.division_id, p.name, p.kind, e.number
      ) s), '[]'::jsonb) end
$$;

-- 公開ページの読み出し口に個人成績を加える（002 の public_league を置き換え）
create or replace function public.public_league(p_tournament uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when coalesce((t.settings ->> 'publicPage')::boolean, false) is not true then null else
    jsonb_build_object(
      'name', t.name,
      'shortName', t.short_name,
      'startDate', t.start_date,
      'divisions', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'gender', d.gender, 'sortOrder', d.sort_order) order by d.sort_order)
                             from divisions d where d.tournament_id = t.id), '[]'::jsonb),
      'teams', coalesce((select jsonb_agg(jsonb_build_object('id', tm.id, 'name', coalesce(nullif(tm.display_name, ''), u.name), 'gender', tm.gender, 'divisionId', tm.division_id))
                         from teams tm join universities u on u.id = tm.university_id
                         where tm.tournament_id = t.id and tm.id in (select home_team_id from matches where tournament_id = t.id
                                                                     union select away_team_id from matches where tournament_id = t.id)), '[]'::jsonb),
      'matches', coalesce((select jsonb_agg(jsonb_build_object(
                             'id', m.id, 'divisionId', m.division_id, 'round', m.round, 'matchNo', m.match_no, 'startsAt', m.starts_at, 'venue', m.venue,
                             'homeTeamId', m.home_team_id, 'awayTeamId', m.away_team_id, 'status', m.status, 'note', m.note,
                             'confirmed', m.confirmed_at is not null,
                             'homeFirst', case when m.confirmed_at is not null then m.home_first end,
                             'awayFirst', case when m.confirmed_at is not null then m.away_first end,
                             'homeScore', case when m.confirmed_at is not null then m.home_score end,
                             'awayScore', case when m.confirmed_at is not null then m.away_score end)
                             order by m.starts_at nulls last, m.match_no)
                           from matches m where m.tournament_id = t.id and m.status <> 'cancelled'), '[]'::jsonb),
      'players', coalesce(league_player_stats(t.id), '[]'::jsonb)
    ) end
  from tournaments t where t.id = p_tournament
$$;

-- ---- 行レベルセキュリティ ----
alter table public.match_events enable row level security;
drop policy if exists match_events_select on public.match_events;
drop policy if exists match_events_write on public.match_events;
-- 見られる人：主催者・この試合の記録員・試合に出る2チーム
create policy match_events_select on public.match_events for select to authenticated using (
  exists (select 1 from matches m where m.id = match_id
          and (is_office(m.tournament_id) or is_match_scorer(m.id) or can_view_team(m.home_team_id) or can_view_team(m.away_team_id)))
);
-- 書ける人：主催者（確定前）・記録員（入力完了前）
create policy match_events_write on public.match_events for all to authenticated using (can_record(match_id)) with check (can_record(match_id));

-- 記録員は、自分が担当する試合の行だけ見られる（大会の関係者として既存の matches_select でも見える）

-- ---- トリガー ----
drop trigger if exists match_events_check on public.match_events;
create trigger match_events_check before insert or update on public.match_events for each row execute function public.match_events_check();
drop trigger if exists match_events_mark on public.match_events;
create trigger match_events_mark after insert on public.match_events for each row execute function public.match_events_mark();
drop trigger if exists audit_match_events on public.match_events;
create trigger audit_match_events after insert or update or delete on public.match_events for each row execute function public.write_audit_log();

-- ---- 使う許可 ----
grant select, insert, update, delete on public.match_events to authenticated;
revoke all on public.match_events from anon;
grant execute on function public.is_match_scorer(uuid), public.can_record(uuid), public.scoresheet_roster(uuid),
  public.save_record_info(uuid, jsonb), public.complete_record(uuid), public.reopen_record(uuid) to authenticated;
revoke execute on function public.is_match_scorer(uuid), public.can_record(uuid), public.scoresheet_roster(uuid),
  public.save_record_info(uuid, jsonb), public.complete_record(uuid), public.reopen_record(uuid) from public, anon;
grant execute on function public.league_player_stats(uuid), public.public_league(uuid) to anon, authenticated;
