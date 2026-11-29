-- =====================================================================
-- 更新 005：確定した試合の公式記録Excelを、だれでもダウンロードできるようにする（2026年11月29日）
--
-- 主催者が結果を確定した試合（公式記録の入力完了済み）について、
-- 公式記録Excelを作るための内容（試合情報・両チームのメンバー・記録）を読み出せるようにします。
-- 大会の関係者はいつでも、ログインしていない人は公開ページがオンのときだけ読めます。
-- 更新 003 のあとに実行します。データは消えません。何度実行しても問題ありません。
-- =====================================================================

create or replace function public.public_scoresheet(p_match uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case
    when m.confirmed_at is null or m.record_status <> 'completed'
      or not (is_tournament_member(m.tournament_id) or coalesce((t.settings ->> 'publicPage')::boolean, false))
    then null
    else jsonb_build_object(
      'tournamentName', t.name,
      'gender', ht.gender,
      'match', jsonb_build_object('startsAt', m.starts_at, 'venue', m.venue, 'round', m.round, 'matchNo', m.match_no,
                                  'homeTeamId', m.home_team_id, 'awayTeamId', m.away_team_id),
      'homeName', coalesce(nullif(ht.display_name, ''), hu.name),
      'awayName', coalesce(nullif(at.display_name, ''), au.name),
      'info', m.record_info,
      'roster', coalesce((
        select jsonb_agg(jsonb_build_object(
          'teamId', l.team_id, 'entryId', l.entry_id, 'kind', p.kind,
          'number', case when p.kind = 'player' then e.number::text else l.officer_letter end,
          'name', p.name, 'captain', l.is_captain, 'title', coalesce(nullif(e.title, ''), p.default_title)))
        from lineups l join entries e on e.id = l.entry_id join roster_people p on p.id = e.person_id
        where l.match_id = m.id), '[]'::jsonb),
      'events', coalesce((
        select jsonb_agg(jsonb_build_object('id', ev.id, 'teamId', ev.team_id, 'entryId', ev.entry_id, 'number', ev.number,
                                            'kind', ev.kind, 'period', ev.period, 'gameSeconds', ev.game_seconds, 'seq', ev.seq))
        from match_events ev where ev.match_id = m.id), '[]'::jsonb)
    ) end
  from matches m
  join tournaments t on t.id = m.tournament_id
  join teams ht on ht.id = m.home_team_id join universities hu on hu.id = ht.university_id
  join teams at on at.id = m.away_team_id join universities au on au.id = at.university_id
  where m.id = p_match
$$;

-- 公開ページの試合一覧に「公式記録あり」を加える（003 の public_league を置き換え）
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

grant execute on function public.public_scoresheet(uuid), public.public_league(uuid) to anon, authenticated;
