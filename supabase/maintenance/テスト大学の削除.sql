-- =====================================================================
-- テストで登録した大学を、関係するデータごと削除する（2026年11月30日）
-- 対象：仙台体育大学・船岡大学・東北体育大学
--
-- 消えるもの：その大学のチーム（申込・エントリー・ユニフォーム・承諾書・コメント・入金・試合・
--             試合のメンバー・公式記録）、部員名簿、参加大学の登録、担当者の登録、大学そのもの。
-- ほかの大学のデータには影響しません。
-- 最後に、消した件数と「残り0校」を表示します。
-- =====================================================================
begin;

create temp table del_uni on commit drop as
  select id from public.universities where name in ('仙台体育大学', '船岡大学', '東北体育大学');

-- 試合（相手チームのものも含め、その大学が出る試合）。メンバー・公式記録は一緒に消える
delete from public.matches
 where home_team_id in (select id from public.teams where university_id in (select id from del_uni))
    or away_team_id in (select id from public.teams where university_id in (select id from del_uni));
-- チーム（エントリー・ユニフォーム・承諾書・コメント・入金は一緒に消える）
delete from public.teams where university_id in (select id from del_uni);
-- 部員名簿
delete from public.roster_people where university_id in (select id from del_uni);
-- 担当者・参加大学の登録
delete from public.memberships where university_id in (select id from del_uni);
delete from public.tournament_universities where university_id in (select id from del_uni);
-- 大学
delete from public.universities where id in (select id from del_uni);

select '残り' as 確認, count(*) as 校数 from public.universities where name in ('仙台体育大学', '船岡大学', '東北体育大学');
commit;
