-- =====================================================================
-- 更新 006：オープン参加（試合はするが順位をつけない）（2026年11月29日）
--
-- 参加大学ごとに、男子・女子それぞれ「オープン参加」を付けられるようにします。
-- オープン参加のチームの試合は、ほかのチームの勝敗・勝ち点・順位に含めません。
-- データは消えません。何度実行しても問題ありません。
-- =====================================================================

alter table public.tournament_universities add column if not exists men_open boolean not null default false;
alter table public.tournament_universities add column if not exists women_open boolean not null default false;

-- 大会のチーム名の一覧に「オープン参加」を加える（返す列が変わるので、いったん消して作り直す）
drop function if exists public.tournament_team_names(uuid);
create function public.tournament_team_names(p_tournament uuid) returns table (id uuid, name text, gender text, division_id uuid, open boolean)
language sql stable security definer set search_path = public as $$
  select tm.id, coalesce(nullif(tm.display_name, ''), u.name), tm.gender, tm.division_id,
         case when tm.gender = 'men' then coalesce(tu.men_open, false) else coalesce(tu.women_open, false) end
    from teams tm join universities u on u.id = tm.university_id
    left join tournament_universities tu on tu.tournament_id = tm.tournament_id and tu.university_id = tm.university_id
   where tm.tournament_id = p_tournament and is_tournament_member(p_tournament)
$$;
grant execute on function public.tournament_team_names(uuid) to authenticated;
revoke execute on function public.tournament_team_names(uuid) from public, anon;

-- 公開ページのチームに「オープン参加」を加える（005 の public_league を置き換え）
create or replace function public.public_league(p_tournament uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when coalesce((t.settings ->> 'publicPage')::boolean, false) is not true then null else
    jsonb_build_object(
      'name', t.name,
      'shortName', t.short_name,
      'startDate', t.start_date,
      'divisions', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'gender', d.gender, 'sortOrder', d.sort_order) order by d.sort_order)
                             from divisions d where d.tournament_id = t.id), '[]'::jsonb),
      'teams', coalesce((select jsonb_agg(jsonb_build_object('id', tm.id, 'name', coalesce(nullif(tm.display_name, ''), u.name), 'gender', tm.gender, 'divisionId', tm.division_id,
                                                     'open', case when tm.gender = 'men' then coalesce(tu.men_open, false) else coalesce(tu.women_open, false) end))
                         from teams tm join universities u on u.id = tm.university_id
                         left join tournament_universities tu on tu.tournament_id = tm.tournament_id and tu.university_id = tm.university_id
                         where tm.tournament_id = t.id and tm.id in (select home_team_id from matches where tournament_id = t.id
                                                                     union select away_team_id from matches where tournament_id = t.id)), '[]'::jsonb),
      'matches', coalesce((select jsonb_agg(jsonb_build_object(
                             'id', m.id, 'divisionId', m.division_id, 'round', m.round, 'matchNo', m.match_no, 'startsAt', m.starts_at, 'venue', m.venue,
                             'homeTeamId', m.home_team_id, 'awayTeamId', m.away_team_id, 'status', m.status, 'note', m.note,
                             'confirmed', m.confirmed_at is not null,
                             'hasRecord', m.confirmed_at is not null and m.record_status = 'completed',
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

grant execute on function public.public_league(uuid) to anon, authenticated;
