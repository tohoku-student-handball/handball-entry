-- =====================================================================
-- 更新 004：チームの申込を始めるときの権限の修正（2026年11月29日）
--
-- 症状：チーム担当者が「○○チームの申込を始める」を押すと
--       「保存できませんでした。締切を過ぎているか、この操作を行う権限がありません。」と出る。
-- 原因：作ったチームを画面に読み戻すときの「見てよいか」の判定が、
--       まだ見えない新しい行を探しに行っていた。
-- 直し方：判定を、その行の大会・大学・地区だけで行うようにする。
--
-- データは消えません。何度実行しても問題ありません。
-- =====================================================================

create or replace function public.can_view_team_row(p_tournament uuid, p_university uuid, p_region uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_office(p_tournament) or exists (
    select 1 from memberships m
    where m.email = current_email() and m.tournament_id = p_tournament
      and ((m.role = 'team' and m.university_id = p_university) or (m.role = 'region' and m.region_id = p_region))
  )
$$;
grant execute on function public.can_view_team_row(uuid, uuid, uuid) to authenticated;
revoke execute on function public.can_view_team_row(uuid, uuid, uuid) from public, anon;

drop policy if exists teams_select on public.teams;
create policy teams_select on public.teams for select to authenticated using (can_view_team_row(tournament_id, university_id, region_id));
