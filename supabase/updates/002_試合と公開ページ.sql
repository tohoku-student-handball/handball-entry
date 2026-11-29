-- =====================================================================
-- 更新 002：試合日程・試合ごとのメンバー提出・結果・公開ページ（ML1、2026年12月）
--
-- すでに schema.sql で作ったデータベースに、データを消さずに追加します。
-- Supabase の SQL Editor に全文を貼り付けて「Run」。何度実行しても問題ありません。
-- （新しく作り直す場合は schema.sql に含まれているので、これは不要です）
-- =====================================================================

-- ---- 表 ----

-- 試合（部ごと）。スコアは confirmed_at が入ってはじめて公開ページに出る
create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments on delete cascade,
  division_id uuid references public.divisions on delete set null,
  -- 節（第1節＝1）
  round int,
  match_no text not null default '',
  starts_at timestamptz,
  venue text not null default '',
  home_team_id uuid not null references public.teams on delete cascade,
  away_team_id uuid not null references public.teams on delete cascade,
  -- scheduled：予定／postponed：延期／finished：終了／forfeit：没収試合／cancelled：中止
  status text not null default 'scheduled' check (status in ('scheduled', 'postponed', 'finished', 'forfeit', 'cancelled')),
  home_first int,
  away_first int,
  home_score int,
  away_score int,
  note text not null default '',
  confirmed_at timestamptz,
  updated_at timestamptz not null default now(),
  check (home_team_id <> away_team_id)
);
create index if not exists matches_tournament on public.matches (tournament_id, starts_at);

-- 試合ごとのメンバー（ベンチに入る選手・役員）
create table if not exists public.lineups (
  match_id uuid not null references public.matches on delete cascade,
  team_id uuid not null references public.teams on delete cascade,
  entry_id uuid not null references public.entries on delete cascade,
  is_captain boolean not null default false,
  -- 役員の記号（公式記録用紙の A〜E）
  officer_letter text not null default '',
  primary key (match_id, entry_id)
);
create index if not exists lineups_team on public.lineups (match_id, team_id);

-- メンバーを提出した記録
create table if not exists public.lineup_submissions (
  match_id uuid not null references public.matches on delete cascade,
  team_id uuid not null references public.teams on delete cascade,
  submitted_at timestamptz not null default now(),
  submitted_by text,
  primary key (match_id, team_id)
);

-- ---- 関数 ----

-- メンバーを出せる期間か（試合が予定どおりで、開始の lineupDeadlineMinutes 分前まで。既定は30分前）
create or replace function public.lineup_open(p_match uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from matches m join tournaments t on t.id = m.tournament_id
    where m.id = p_match and m.status = 'scheduled' and m.starts_at is not null
      and now() <= m.starts_at - make_interval(mins => coalesce((t.settings ->> 'lineupDeadlineMinutes')::int, 30))
  )
$$;

-- メンバーの提出（まとめて置き換え）。チームは締切まで、主催者はいつでも
create or replace function public.submit_lineup(p_match uuid, p_team uuid, p_entries uuid[], p_captain uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  m matches;
  s jsonb;
  office boolean;
  n_players int; n_staff int; n_foreign int; n_bad int; n_short int;
  lim int;
begin
  select * into m from matches where id = p_match;
  if m.id is null then raise exception '試合が見つかりません。'; end if;
  if p_team not in (m.home_team_id, m.away_team_id) then raise exception 'このチームはこの試合に出場しません。'; end if;
  office := is_office(m.tournament_id);
  if not office then
    if not is_team_user(p_team) then raise exception 'このチームのメンバーを提出する権限がありません。'; end if;
    if not lineup_open(p_match) then raise exception 'メンバー提出の締切を過ぎています。変更が必要な場合は主催者にご連絡ください。'; end if;
  end if;
  select settings -> 'limits' into s from tournaments where id = m.tournament_id;

  select count(*) filter (where e.team_id <> p_team or (p.kind = 'player' and not e.is_entry)),
         count(*) filter (where p.kind = 'player' and e.team_id = p_team and e.is_entry),
         count(*) filter (where p.kind = 'staff' and e.team_id = p_team),
         count(*) filter (where p.kind = 'player' and p.foreign_status = 'foreign' and e.team_id = p_team),
         count(*) filter (where p.kind = 'player' and p.foreign_status = 'short_term')
    into n_bad, n_players, n_staff, n_foreign, n_short
    from unnest(p_entries) as x(id) join entries e on e.id = x.id join roster_people p on p.id = e.person_id;
  if n_bad > 0 or coalesce(array_length(p_entries, 1), 0) <> n_players + n_staff + n_bad then
    raise exception 'エントリーしていない人が含まれています。';
  end if;
  if n_players = 0 then raise exception '選手を選んでください。'; end if;
  lim := coalesce((s ->> 'benchPlayerMax')::int, 16);
  if lim > 0 and n_players > lim then raise exception 'ベンチに入れる選手は%名までです（いま%名）。', lim, n_players; end if;
  lim := coalesce((s ->> 'benchStaffMax')::int, 5);
  if lim > 0 and n_staff > lim then raise exception 'ベンチに入れる役員は%名までです（いま%名）。', lim, n_staff; end if;
  lim := coalesce((s ->> 'foreignGameEntryMax')::int, 2);
  if lim > 0 and n_foreign > lim then raise exception '留学生は%名までです（いま%名）。', lim, n_foreign; end if;
  if n_short > 0 then raise exception '短期留学生は出場できません。'; end if;
  if p_captain is null or not (p_captain = any(p_entries))
     or not exists (select 1 from entries e join roster_people p on p.id = e.person_id where e.id = p_captain and p.kind = 'player') then
    raise exception '主将を、選んだ選手の中から1名指定してください。';
  end if;

  delete from lineups where match_id = p_match and team_id = p_team;
  insert into lineups (match_id, team_id, entry_id, is_captain, officer_letter)
  select p_match, p_team, x.id, x.id = p_captain,
         case when p.kind = 'staff' then chr(64 + (row_number() over (partition by p.kind order by x.ord))::int) else '' end
    from unnest(p_entries) with ordinality as x(id, ord)
    join entries e on e.id = x.id join roster_people p on p.id = e.person_id;
  insert into lineup_submissions (match_id, team_id, submitted_at, submitted_by)
  values (p_match, p_team, now(), current_email())
  on conflict (match_id, team_id) do update set submitted_at = excluded.submitted_at, submitted_by = excluded.submitted_by;
end
$$;

-- 大会のチーム名の一覧（対戦相手の名前を出すため。大会の関係者だけ。名前と部以外は返さない）
create or replace function public.tournament_team_names(p_tournament uuid) returns table (id uuid, name text, gender text, division_id uuid)
language sql stable security definer set search_path = public as $$
  select tm.id, coalesce(nullif(tm.display_name, ''), u.name), tm.gender, tm.division_id
    from teams tm join universities u on u.id = tm.university_id
   where tm.tournament_id = p_tournament and is_tournament_member(p_tournament)
$$;

-- 公開ページ用の読み出し口（ログインなしで呼べる）。大会名・部・チーム名・日程・確定したスコアだけを返す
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
                           from matches m where m.tournament_id = t.id and m.status <> 'cancelled'), '[]'::jsonb)
    ) end
  from tournaments t where t.id = p_tournament
$$;

-- ---- 行レベルセキュリティ ----
alter table public.matches enable row level security;
alter table public.lineups enable row level security;
alter table public.lineup_submissions enable row level security;

drop policy if exists matches_select on public.matches;
drop policy if exists matches_write on public.matches;
drop policy if exists lineups_select on public.lineups;
drop policy if exists lineup_submissions_select on public.lineup_submissions;
-- 試合：大会の関係者は見られる。登録・結果入力は主催者だけ
create policy matches_select on public.matches for select to authenticated using (is_tournament_member(tournament_id));
create policy matches_write on public.matches for all to authenticated using (is_office(tournament_id)) with check (is_office(tournament_id));
-- メンバー：自チームと主催者だけ（相手チームには見えない）。書き込みは submit_lineup からのみ
create policy lineups_select on public.lineups for select to authenticated using (can_view_team(team_id));
create policy lineup_submissions_select on public.lineup_submissions for select to authenticated using (can_view_team(team_id));

-- ---- 変更履歴 ----
drop trigger if exists audit_matches on public.matches;
create trigger audit_matches after insert or update or delete on public.matches for each row execute function public.write_audit_log();
drop trigger if exists matches_touch on public.matches;
create trigger matches_touch before update on public.matches for each row execute function public.touch_updated_at();

-- ---- 使う許可 ----
grant select, insert, update, delete on public.matches, public.lineups, public.lineup_submissions to authenticated;
revoke all on public.matches, public.lineups, public.lineup_submissions from anon;
grant execute on function public.lineup_open(uuid), public.submit_lineup(uuid, uuid, uuid[], uuid), public.tournament_team_names(uuid) to authenticated;
revoke execute on function public.lineup_open(uuid), public.submit_lineup(uuid, uuid, uuid[], uuid), public.tournament_team_names(uuid) from public, anon;
-- 公開ページは、ログインしていない人（anon）も呼べる
grant usage on schema public to anon;
grant execute on function public.public_league(uuid) to anon, authenticated;
