-- =====================================================================
-- 令和9年度の大会（全日本学生選手権・春季東北学生リーグ）と、最初の事務局担当者
-- schema.sql のあとに1回だけ実行します。
--
-- 実行する前に、いちばん下の「ここにメールアドレス」「ここに氏名」を書き換えてください。
-- ※ 書き換えたこのファイルは、GitHub に保存（コミット）しないでください。
--
-- 日程・金額・人数の上限は仮の値です。あとで「大会の設定」画面から変更できます。
-- =====================================================================

-- 全日本学生選手権（2段階承認：地区学連 → 事務局）
with t as (
  insert into public.tournaments (name, short_name, kind, academic_year, organizer, review_flow, status, start_date, entry_deadline, settings, features)
  values (
    '令和9年度 全日本学生ハンドボール選手権大会', '全日本学生選手権', 'national', 2027, '全日本学生ハンドボール連盟', 'two_step', 'preparing',
    '2027-11-06', '2027-10-01 23:59:59+09',
    '{"limits":{"staffMax":6,"playerEntryMax":25,"benchStaffMax":5,"benchPlayerMax":16,"foreignEntryMax":3,"foreignGameEntryMax":2,"numberMin":1,"numberMax":99},"fees":{"entry":75000,"insurancePerPerson":500,"sponsorUniform":10000,"sponsorMode":"per_kind"}}'::jsonb,
    '{"pamphlet":true,"insurance":true,"travel":true,"matches":false,"escort":true,"paper":true,"consentForm":false,"coachLicense":false}'::jsonb
  )
  returning id
)
insert into public.regions (tournament_id, code, name, sort_order)
select t.id, r.code, r.name, r.sort_order
from t, (values
  ('hokkaido', '北海道', 1), ('tohoku', '東北', 2), ('kanto', '関東', 3), ('hokushinetsu', '北信越', 4),
  ('tokai', '東海', 5), ('kansai', '関西', 6), ('chushikoku', '中四国', 7), ('kyushu', '九州', 8)
) as r(code, name, sort_order);

-- 春季東北学生リーグ（1段階承認：東北学連）
-- 値は「令和8年度 第61回 東北学生ハンドボール春季リーグ戦 大会要項」に合わせた仮置き（令和9年度の要項が出たら「大会の設定」で変更）
-- lateAddUntil：提出後も新規登録選手を追加できる期限（代表者会議の開始時刻。令和8年度は5月7日18時）
with t as (
  insert into public.tournaments (name, short_name, kind, academic_year, season, organizer, review_flow, status, start_date, entry_deadline, settings, features)
  values (
    '令和9年度 東北学生ハンドボール春季リーグ戦', '春季リーグ', 'league', 2027, 'spring', '東北学生ハンドボール連盟', 'one_step', 'preparing',
    '2027-05-12', '2027-04-13 23:59:59+09',
    '{"limits":{"staffMax":5,"playerEntryMax":0,"benchStaffMax":5,"benchPlayerMax":16,"foreignEntryMax":0,"foreignGameEntryMax":0,"numberMin":1,"numberMax":99},"fees":{"entry":25000,"insurancePerPerson":0,"sponsorUniform":30000,"sponsorMode":"per_tournament"},"lateAddUntil":"2027-05-06T18:00:00+09:00","paymentDeadline":"2027-04-13T23:59:59+09:00","agreementText":"リーグ戦への参加に当たり、大会要項「22. 同意事項」（健康管理・個人情報の使用・肖像権の使用・危機管理・責任の範囲・納入金の取り扱い・懲戒）に同意します。傷害保険には各チームの責任の下で必ず加入します。肖像権の使用に同意しない場合は、書面にて申し出ます。"}'::jsonb,
    '{"pamphlet":false,"insurance":false,"travel":false,"matches":true,"escort":true,"paper":true,"consentForm":true,"coachLicense":true}'::jsonb
  )
  returning id
), r as (
  insert into public.regions (tournament_id, code, name, sort_order) select t.id, 'tohoku', '東北', 1 from t returning tournament_id
)
insert into public.divisions (tournament_id, gender, name, sort_order)
select r.tournament_id, d.gender, d.name, d.sort_order
from r, (values ('men', '男子1部', 1), ('men', '男子2部', 2), ('women', '女子A', 3), ('women', '女子B', 4)) as d(gender, name, sort_order);

-- 最初の事務局担当者（両方の大会の事務局になります）
select public.bootstrap_office(id, 'ここにメールアドレス', 'ここに氏名')
from public.tournaments where academic_year = 2027;
