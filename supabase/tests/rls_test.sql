-- 権限設定（RLS）と提出・承認の流れのテスト。
-- stub_supabase.sql → schema.sql → seed.sql のあとに実行する。本番では実行しない。
\set ON_ERROR_STOP 1
\set QUIET 1

create schema test;
grant usage on schema test to authenticated, anon;
create function test.expect_fail(label text, q text) returns void language plpgsql as $$
begin
  begin
    execute q;
  exception when others then
    raise notice 'OK（拒否された）: % → %', label, sqlerrm;
    return;
  end;
  raise exception 'NG: 「%」が拒否されませんでした', label;
end $$;
create function test.expect_count(label text, q text, n int) returns void language plpgsql as $$
declare c int;
begin
  execute 'select count(*) from (' || q || ') x' into c;
  if c <> n then raise exception 'NG: % → % 件（期待 % 件）', label, c, n; end if;
  raise notice 'OK: % → % 件', label, c;
end $$;
create function test.login(email text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('email', email)::text, false);
$$;
grant execute on all functions in schema test to authenticated, anon;

-- 準備（管理者として）
create temp table ids as
select
  (select id from tournaments where kind = 'national') as nat,
  (select id from tournaments where kind = 'league') as lg;
grant select on ids to authenticated;

insert into universities (id, name) values
  ('aaaaaaaa-0000-0000-0000-000000000001', '東北テスト大学'),
  ('bbbbbbbb-0000-0000-0000-000000000002', '関東テスト大学');
insert into tournament_universities (tournament_id, university_id, region_id)
select t.id, 'aaaaaaaa-0000-0000-0000-000000000001', r.id from tournaments t join regions r on r.tournament_id = t.id and r.code = 'tohoku' where t.kind = 'national';
insert into tournament_universities (tournament_id, university_id, region_id)
select t.id, 'bbbbbbbb-0000-0000-0000-000000000002', r.id from tournaments t join regions r on r.tournament_id = t.id and r.code = 'kanto' where t.kind = 'national';
insert into tournament_universities (tournament_id, university_id, region_id, men, women, men_division_id)
select t.id, 'aaaaaaaa-0000-0000-0000-000000000001', r.id, true, false, d.id
from tournaments t join regions r on r.tournament_id = t.id join divisions d on d.tournament_id = t.id and d.name = '男子2部' where t.kind = 'league';

insert into memberships (tournament_id, email, role, university_id)
select id, 'team-a@example.com', 'team', 'aaaaaaaa-0000-0000-0000-000000000001' from tournaments;  -- 両方の大会
insert into memberships (tournament_id, email, role, university_id)
select nat, 'team-b@example.com', 'team', 'bbbbbbbb-0000-0000-0000-000000000002' from ids;
insert into memberships (tournament_id, email, role, region_id)
select t.id, 'region-tohoku@example.com', 'region', r.id from tournaments t join regions r on r.tournament_id = t.id and r.code = 'tohoku' where t.kind = 'national';
insert into memberships (tournament_id, email, role, region_id)
select t.id, 'region-kanto@example.com', 'region', r.id from tournaments t join regions r on r.tournament_id = t.id and r.code = 'kanto' where t.kind = 'national';
insert into memberships (tournament_id, email, role)
select lg, 'league-office@example.com', 'office' from ids;  -- リーグの主催者（東北学連）

set role authenticated;

\echo '--- 部員名簿（チームAの担当者）'
select test.login('team-a@example.com');
insert into roster_people (id, university_id, gender, academic_year, kind, name) values
  ('c0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'men', 2027, 'staff', '監督'),
  ('c0000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'men', 2027, 'player', '選手1'),
  ('c0000000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'men', 2027, 'player', '選手2'),
  ('c0000000-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'men', 2027, 'player', '選手3（未エントリー）');
select test.expect_count('自大学の名簿が見える', $q$select 1 from roster_people$q$, 4);
select test.expect_fail('他大学の名簿に人を追加する',
  $q$insert into roster_people (university_id, gender, academic_year, kind, name) values ('bbbbbbbb-0000-0000-0000-000000000002', 'men', 2027, 'player', 'x')$q$);
select test.expect_fail('担当していない年度の名簿に人を追加する',
  $q$insert into roster_people (university_id, gender, academic_year, kind, name) values ('aaaaaaaa-0000-0000-0000-000000000001', 'men', 2028, 'player', 'x')$q$);
insert into storage.objects (bucket_id, name) values ('team-files', 'aaaaaaaa-0000-0000-0000-000000000001/face1.jpg');

\echo '--- 全日本：チームAの申込'
insert into teams (id, tournament_id, university_id, gender, region_id)
select '11111111-0000-0000-0000-000000000001', nat, 'aaaaaaaa-0000-0000-0000-000000000001', 'men', (select id from regions where code = 'kanto' and tournament_id = nat) from ids;
select test.expect_count('チームAの地区は登録済みの東北に自動で直る',
  $q$select 1 from teams t join regions r on r.id = t.region_id where r.code = 'tohoku'$q$, 1);
select test.expect_fail('他大学のチームを作る',
  $q$insert into teams (tournament_id, university_id, gender, region_id) select nat, 'bbbbbbbb-0000-0000-0000-000000000002', 'men', (select id from regions where code='kanto' and tournament_id = nat) from ids$q$);
insert into entries (team_id, person_id, is_entry, number) values
  ('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', true, null),
  ('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000002', true, 7),
  ('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', true, 7);
select test.expect_count('エントリーするとチームは「入力中」', $q$select 1 from teams where status = 'in_progress'$q$, 1);
select test.expect_fail('チームが自分で状態を「承認済」にする', $q$update teams set status = 'region_approved'$q$);
select test.expect_fail('背番号が重複したまま提出', $q$select submit_team('11111111-0000-0000-0000-000000000001')$q$);
update entries set number = 8 where person_id = 'c0000000-0000-0000-0000-000000000003';
insert into storage.objects (bucket_id, name) values ('team-files', '11111111-0000-0000-0000-000000000001/group.jpg');
select submit_team('11111111-0000-0000-0000-000000000001');
select test.expect_count('提出後は「提出済」', $q$select 1 from teams where status = 'submitted'$q$, 1);
update entries set number = 99 where person_id = 'c0000000-0000-0000-0000-000000000002' and team_id = '11111111-0000-0000-0000-000000000001';
select test.expect_count('提出後は背番号を変更できない', $q$select 1 from entries where number = 99$q$, 0);
select test.expect_fail('提出後にチーム画像を追加',
  $q$insert into storage.objects (bucket_id, name) values ('team-files', '11111111-0000-0000-0000-000000000001/logo.jpg')$q$);
update roster_people set weight_kg = 80 where id = 'c0000000-0000-0000-0000-000000000002';
select test.expect_count('提出後も部員名簿（体重など）は更新できる', $q$select 1 from roster_people where weight_kg = 80$q$, 1);
select test.expect_fail('エントリー済みの人を名簿から削除する（消えない）',
  $q$do $d$ begin delete from roster_people where id = 'c0000000-0000-0000-0000-000000000002'; if not found then raise exception '削除されなかった'; end if; end $d$$q$);
delete from roster_people where id = 'c0000000-0000-0000-0000-000000000004';
select test.expect_count('どこにもエントリーしていない人は削除できる', $q$select 1 from roster_people$q$, 3);
select set_paper_status('11111111-0000-0000-0000-000000000001', 'sent');
select test.expect_fail('チームが自分で「到着確認済」にする',
  $q$select set_paper_status('11111111-0000-0000-0000-000000000001', 'received')$q$);
select test.expect_count('自分の所属だけ見える（2大会分）', $q$select 1 from memberships$q$, 2);
select test.expect_fail('変更履歴は見えない', $q$select 1 from audit_logs$q$);

\echo '--- チームBの担当者'
select test.login('team-b@example.com');
select test.expect_count('チームAは見えない', $q$select 1 from teams$q$, 0);
select test.expect_count('チームAのエントリーは見えない', $q$select 1 from entries$q$, 0);
select test.expect_count('東北テスト大学の名簿は見えない', $q$select 1 from roster_people$q$, 0);
select test.expect_count('チームA・名簿の写真は見えない', $q$select 1 from storage.objects$q$, 0);
select test.expect_fail('東北テスト大学の名簿に写真を入れる',
  $q$insert into storage.objects (bucket_id, name) values ('team-files', 'aaaaaaaa-0000-0000-0000-000000000001/x.jpg')$q$);
select test.expect_fail('ファイル名が不正な写真を入れる',
  $q$insert into storage.objects (bucket_id, name) values ('team-files', 'not-a-team/x.jpg')$q$);
insert into roster_people (id, university_id, gender, academic_year, kind, name) values
  ('d2000000-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', 'men', 2027, 'player', '関東の選手');

\echo '--- 関東の地区学連'
select test.login('region-kanto@example.com');
select test.expect_count('東北のチームは見えない', $q$select 1 from teams$q$, 0);
select test.expect_count('東北テスト大学の名簿は見えない', $q$select 1 from roster_people where university_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, 0);
select test.expect_fail('東北のチームを承認する', $q$select review_team('11111111-0000-0000-0000-000000000001', 'approve')$q$);
select test.expect_fail('他地区のチームの原本到着を記録する', $q$select set_paper_status('11111111-0000-0000-0000-000000000001', 'received')$q$);

\echo '--- 東北の地区学連（全日本）'
select test.login('region-tohoku@example.com');
select test.expect_count('自地区のチームが見える', $q$select 1 from teams$q$, 1);
select test.expect_count('自地区のエントリーが見える', $q$select 1 from entries$q$, 3);
select test.expect_count('自地区の大学の名簿が見える', $q$select 1 from roster_people where name not like '追加選手%'$q$, 3);
select test.expect_count('自地区の写真が見える', $q$select 1 from storage.objects$q$, 2);
select test.expect_fail('地区学連がエントリーを追加する',
  $q$insert into entries (team_id, person_id) values ('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001')$q$);
select test.expect_fail('理由なしで差し戻す', $q$select review_team('11111111-0000-0000-0000-000000000001', 'return', '')$q$);
select review_team('11111111-0000-0000-0000-000000000001', 'return', '選手2の背番号を確認してください');
select test.expect_fail('地区学連が事務局確認をする', $q$select review_team('11111111-0000-0000-0000-000000000001', 'confirm')$q$);

\echo '--- チームA：差し戻し後に直して再提出'
select test.login('team-a@example.com');
select test.expect_count('差し戻しコメントが見える', $q$select 1 from review_comments where action = 'return'$q$, 1);
update entries set number = 9 where person_id = 'c0000000-0000-0000-0000-000000000003';
select test.expect_count('差し戻し中は背番号を直せる', $q$select 1 from entries where number = 9$q$, 1);
select test.expect_fail('他大学の人をエントリーする',
  $q$insert into entries (team_id, person_id) values ('11111111-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000001')$q$);
select submit_team('11111111-0000-0000-0000-000000000001');

\echo '--- 東北の地区学連：承認'
select test.login('region-tohoku@example.com');
select review_team('11111111-0000-0000-0000-000000000001', 'approve');
select set_paper_status('11111111-0000-0000-0000-000000000001', 'received');
select test.expect_count('地区承認済・原本到着', $q$select 1 from teams where status = 'region_approved' and paper_status = 'received'$q$, 1);
select test.expect_fail('承認後に地区学連が差し戻す', $q$select review_team('11111111-0000-0000-0000-000000000001', 'return', '再確認')$q$);

\echo '--- 全日本の事務局'
select test.login('office@example.com');
select review_team('11111111-0000-0000-0000-000000000001', 'confirm');
select test.expect_count('事務局確認済', $q$select 1 from teams where status = 'office_confirmed'$q$, 1);
reset role;
select test.expect_count('変更履歴に操作した人が記録される（管理画面で確認）', $q$select 1 from audit_logs where actor_email = 'team-a@example.com' limit 1$q$, 1);
set role authenticated;
select test.login('office@example.com');

\echo '--- 全日本：参加費の振込報告と入金確認'
select test.login('team-a@example.com');
insert into storage.objects (bucket_id, name) values ('team-files', '11111111-0000-0000-0000-000000000001/receipt-1.jpg');
select test.expect_count('提出・確認済みのあとでも振込控えを出せる', $q$select 1 from storage.objects where name like '%receipt-1.jpg'$q$, 1);
insert into payments (team_id, amount_paid, paid_on, payer_name, receipt_path, status)
values ('11111111-0000-0000-0000-000000000001', 77000, '2027-09-20', 'トウホクテストダイガク', '11111111-0000-0000-0000-000000000001/receipt-1.jpg', 'confirmed');
select test.expect_count('チームが報告すると「確認中」になる（自分で確認済にはできない）', $q$select 1 from payments where status = 'reported'$q$, 1);
update payments set status = 'confirmed' where team_id = '11111111-0000-0000-0000-000000000001';
select test.expect_count('チームが状態を確認済に書き換えても確認中のまま', $q$select 1 from payments where status = 'reported'$q$, 1);
select test.expect_fail('チームが入金を確認する', $q$select review_payment('11111111-0000-0000-0000-000000000001', 'confirmed', 77000)$q$);

select test.login('team-b@example.com');
select test.expect_count('他大学の入金は見えない', $q$select 1 from payments$q$, 0);
select test.expect_fail('他大学に振込控えを出す',
  $q$insert into storage.objects (bucket_id, name) values ('team-files', '11111111-0000-0000-0000-000000000001/receipt-x.jpg')$q$);
select test.expect_fail('他大学の入金を報告する',
  $q$insert into payments (team_id, amount_paid, paid_on) values ('11111111-0000-0000-0000-000000000001', 1, '2027-09-01')$q$);

select test.login('region-kanto@example.com');
select test.expect_fail('他地区の入金を確認する', $q$select review_payment('11111111-0000-0000-0000-000000000001', 'confirmed', 77000)$q$);

select test.login('region-tohoku@example.com');
select test.expect_count('自地区の振込控えが見える', $q$select 1 from storage.objects where name like '%receipt-1.jpg'$q$, 1);
select test.expect_fail('理由なしで要確認にする', $q$select review_payment('11111111-0000-0000-0000-000000000001', 'problem', 77500, '')$q$);
select review_payment('11111111-0000-0000-0000-000000000001', 'problem', 77500, '500円不足しています');
select test.expect_count('要確認とメモが記録される', $q$select 1 from payments where status = 'problem' and reviewer_note like '500円%'$q$, 1);
update regions set bank_account = '{"bank":"七十七銀行"}'::jsonb where code = 'tohoku';
select test.expect_count('地区学連は自地区の口座を登録できる', $q$select 1 from regions where bank_account ->> 'bank' = '七十七銀行'$q$, 1);
update regions set bank_account = '{"bank":"x"}'::jsonb where code = 'kanto';
select test.expect_count('他地区の口座は変えられない', $q$select 1 from regions where bank_account ->> 'bank' = 'x'$q$, 0);

select test.login('team-a@example.com');
update payments set amount_paid = 77500, paid_on = '2027-09-25' where team_id = '11111111-0000-0000-0000-000000000001';
select test.expect_count('差額を払って報告し直すと確認中に戻る', $q$select 1 from payments where status = 'reported' and amount_paid = 77500$q$, 1);

select test.login('region-tohoku@example.com');
select review_payment('11111111-0000-0000-0000-000000000001', 'confirmed', 77500);
select test.expect_count('入金確認済', $q$select 1 from payments where status = 'confirmed' and amount_due = 77500$q$, 1);

select test.login('team-a@example.com');
select test.expect_fail('確認済みのあとにチームが変更する',
  $q$update payments set amount_paid = 1 where team_id = '11111111-0000-0000-0000-000000000001'$q$);
select test.expect_fail('確認済みのあとに振込控えを差し替える',
  $q$insert into storage.objects (bucket_id, name) values ('team-files', '11111111-0000-0000-0000-000000000001/receipt-2.jpg')$q$);

\echo '--- 春季リーグ：チームAの申込（同じ名簿から、別の背番号で）'
select test.login('team-a@example.com');
insert into teams (id, tournament_id, university_id, gender, region_id)
select '22222222-0000-0000-0000-000000000001', lg, 'aaaaaaaa-0000-0000-0000-000000000001', 'men', (select id from regions where tournament_id = lg) from ids;
select test.expect_count('リーグの部は要項どおり4つ（男子1部・2部、女子A・B）', $q$select 1 from divisions$q$, 4);
select test.expect_count('部は登録どおり「男子2部」に自動で入る',
  $q$select 1 from teams t join divisions d on d.id = t.division_id where t.id = '22222222-0000-0000-0000-000000000001' and d.name = '男子2部'$q$, 1);
insert into entries (team_id, person_id, is_entry, number) values
  ('22222222-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', true, null),
  ('22222222-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000002', true, 10),
  ('22222222-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', true, 11);
select test.expect_count('同じ人に大会ごとの背番号（全日本7番・リーグ10番）',
  $q$select 1 from entries where person_id = 'c0000000-0000-0000-0000-000000000002' and number in (7, 10)$q$, 2);
select test.expect_fail('男子のみで登録した大学が女子チームを作る',
  $q$insert into teams (tournament_id, university_id, gender, region_id) select lg, 'aaaaaaaa-0000-0000-0000-000000000001', 'women', (select id from regions where tournament_id = lg) from ids$q$);
select test.expect_fail('チームが部を自分で変える', $q$update teams set division_id = null where id = '22222222-0000-0000-0000-000000000001'$q$);
-- リーグは選手の人数制限なし（上限0）：30人エントリーしても提出できる
insert into roster_people (university_id, gender, academic_year, kind, name)
select 'aaaaaaaa-0000-0000-0000-000000000001', 'men', 2027, 'player', '追加選手' || g from generate_series(1, 30) g;
insert into entries (team_id, person_id, is_entry, number)
select '22222222-0000-0000-0000-000000000001', p.id, true, 40 + row_number() over (order by p.name)
from roster_people p where p.name like '追加選手%';
update roster_people set coach_license_type = 'コーチ3', coach_license_number = '12345678' where id = 'c0000000-0000-0000-0000-000000000001';
select test.expect_count('役員の指導者資格を記録できる', $q$select 1 from roster_people where coach_license_type = 'コーチ3'$q$, 1);
select submit_team('22222222-0000-0000-0000-000000000001');
select test.expect_count('選手32人でも提出できる（人数制限なし）', $q$select 1 from teams where id = '22222222-0000-0000-0000-000000000001' and status = 'submitted'$q$, 1);

\echo '--- 春季リーグ：提出後の新規登録選手の追加（代表者会議まで）'
insert into roster_people (id, university_id, gender, academic_year, kind, name) values
  ('c0000000-0000-0000-0000-000000000009', 'aaaaaaaa-0000-0000-0000-000000000001', 'men', 2027, 'player', '新入生'),
  ('c0000000-0000-0000-0000-000000000010', 'aaaaaaaa-0000-0000-0000-000000000001', 'men', 2027, 'staff', '新任コーチ');
reset role;
update tournaments set settings = settings || jsonb_build_object('lateAddUntil', (now() - interval '1 hour')::text) where kind = 'league';
set role authenticated;
select test.login('team-a@example.com');
select test.expect_fail('期限後に新規選手を追加する',
  $q$insert into entries (team_id, person_id, is_entry, number) values ('22222222-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000009', true, 90)$q$);
reset role;
update tournaments set settings = settings || jsonb_build_object('lateAddUntil', (now() + interval '1 day')::text) where kind = 'league';
set role authenticated;
select test.login('team-a@example.com');
select test.expect_fail('提出後に役員を追加する',
  $q$insert into entries (team_id, person_id, is_entry) values ('22222222-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000010', true)$q$);
select test.expect_fail('提出後に使用中の背番号（10）で追加する',
  $q$insert into entries (team_id, person_id, is_entry, number) values ('22222222-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000009', true, 10)$q$);
insert into entries (team_id, person_id, is_entry, number) values ('22222222-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000009', true, 90);
select test.expect_count('期限内なら新規選手を追加できる', $q$select 1 from entries where number = 90$q$, 1);
select test.expect_count('追加は履歴に残る', $q$select 1 from review_comments where body like '新規登録選手を追加：新入生%'$q$, 1);
update entries set number = 91 where person_id = 'c0000000-0000-0000-0000-000000000002' and team_id = '22222222-0000-0000-0000-000000000001';
select test.expect_count('提出後に既存の選手の背番号は変えられない', $q$select 1 from entries where number = 91$q$, 0);
delete from entries where person_id = 'c0000000-0000-0000-0000-000000000003' and team_id = '22222222-0000-0000-0000-000000000001';
select test.expect_count('提出後に既存の選手を外せない', $q$select 1 from entries where person_id = 'c0000000-0000-0000-0000-000000000003' and team_id = '22222222-0000-0000-0000-000000000001'$q$, 1);

\echo '--- 全日本の東北地区学連からは、リーグは見えない'
select test.login('region-tohoku@example.com');
select test.expect_count('リーグのチームは見えない', $q$select 1 from teams where id = '22222222-0000-0000-0000-000000000001'$q$, 0);
select test.expect_fail('リーグのチームを承認する', $q$select review_team('22222222-0000-0000-0000-000000000001', 'approve')$q$);
select test.expect_fail('全日本の地区学連がリーグの入金を確認する', $q$select review_payment('22222222-0000-0000-0000-000000000001', 'confirmed', 25000)$q$);

\echo '--- リーグの主催者（東北学連）'
select test.login('league-office@example.com');
select test.expect_count('リーグのチームだけが見える', $q$select 1 from teams$q$, 1);
select test.expect_count('全日本の所属者は見えない（リーグの所属だけ）', $q$select 1 from memberships where tournament_id = (select nat from ids)$q$, 0);
select review_team('22222222-0000-0000-0000-000000000001', 'approve');
select test.expect_count('1段階の承認で「事務局確認済」になる', $q$select 1 from teams where status = 'office_confirmed'$q$, 1);
select review_payment('22222222-0000-0000-0000-000000000001', 'confirmed', 25000);
select test.expect_count('リーグの入金は主催者が確認できる', $q$select 1 from payments p join teams t on t.id = p.team_id where p.status = 'confirmed' and p.team_id = '22222222-0000-0000-0000-000000000001'$q$, 1);
select test.expect_fail('全日本の大会設定を変える（0件でなく拒否）',
  $q$do $d$ begin update tournaments set name = 'x' where id = (select nat from ids); if not found then raise exception '更新されなかった'; end if; end $d$$q$);

\echo '--- 締切後のロック'
reset role;
update tournaments set entry_deadline = now() - interval '1 day' where kind = 'national';
select set_config('app.trusted', 'on', false);
update teams set status = 'in_progress' where id = '11111111-0000-0000-0000-000000000001';
select set_config('app.trusted', '', false);
set role authenticated;
select test.login('team-a@example.com');
update entries set number = 50 where team_id = '11111111-0000-0000-0000-000000000001';
select test.expect_count('締切後は背番号を変更できない', $q$select 1 from entries where number = 50 and team_id = '11111111-0000-0000-0000-000000000001'$q$, 0);
select test.expect_fail('締切後に提出', $q$select submit_team('11111111-0000-0000-0000-000000000001')$q$);
select test.expect_fail('チームが自分でロックを解除', $q$select unlock_team('11111111-0000-0000-0000-000000000001', now() + interval '1 day', 'x')$q$);
select test.login('office@example.com');
select test.expect_fail('理由なしでロック解除', $q$select unlock_team('11111111-0000-0000-0000-000000000001', now() + interval '1 day', '')$q$);
select unlock_team('11111111-0000-0000-0000-000000000001', now() + interval '1 day', '大学からの申し出により背番号を修正');
select test.login('team-a@example.com');
update entries set number = 50 where team_id = '11111111-0000-0000-0000-000000000001' and person_id = 'c0000000-0000-0000-0000-000000000002';
select test.expect_count('ロック解除中は背番号を直せる', $q$select 1 from entries where number = 50 and team_id = '11111111-0000-0000-0000-000000000001'$q$, 1);

\echo '--- 試合とメンバー提出（ML1）'
reset role;
-- 相手チーム（別の大学）をリーグに用意する
insert into universities (id, name) values ('dddddddd-0000-0000-0000-000000000004', 'リーグ相手大学');
insert into tournament_universities (tournament_id, university_id, region_id, men, women, men_division_id)
select t.id, 'dddddddd-0000-0000-0000-000000000004', r.id, true, false, d.id
from tournaments t join regions r on r.tournament_id = t.id join divisions d on d.tournament_id = t.id and d.name = '男子2部' where t.kind = 'league';
insert into teams (id, tournament_id, university_id, gender, region_id)
select '44444444-0000-0000-0000-000000000004', lg, 'dddddddd-0000-0000-0000-000000000004', 'men', (select id from regions where tournament_id = lg) from ids;
insert into memberships (tournament_id, email, role, university_id) select lg, 'team-d@example.com', 'team', 'dddddddd-0000-0000-0000-000000000004' from ids;
set role authenticated;

select test.login('team-a@example.com');
select test.expect_fail('チームが試合を登録する',
  $q$insert into matches (tournament_id, home_team_id, away_team_id) values ((select lg from ids), '22222222-0000-0000-0000-000000000001', '44444444-0000-0000-0000-000000000004')$q$);

select test.login('league-office@example.com');
insert into matches (id, tournament_id, division_id, round, match_no, starts_at, venue, home_team_id, away_team_id)
select 'eeeeeeee-0000-0000-0000-000000000001', lg, (select id from divisions where tournament_id = lg and name = '男子2部'), 1, '1', now() + interval '2 days', 'テスト体育館',
       '22222222-0000-0000-0000-000000000001', '44444444-0000-0000-0000-000000000004' from ids;
insert into matches (id, tournament_id, round, match_no, starts_at, home_team_id, away_team_id)
select 'eeeeeeee-0000-0000-0000-000000000002', lg, 1, '2', now() + interval '10 minutes', '44444444-0000-0000-0000-000000000004', '22222222-0000-0000-0000-000000000001' from ids;
select test.expect_count('主催者は試合を登録できる', $q$select 1 from matches$q$, 2);
select test.expect_fail('同じチーム同士の試合', $q$insert into matches (tournament_id, home_team_id, away_team_id) values ((select lg from ids), '22222222-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001')$q$);

select test.login('team-a@example.com');
select test.expect_count('チームは日程を見られる', $q$select 1 from matches$q$, 2);
select test.expect_fail('チームが結果を書き込む（0件でなく拒否）',
  $q$do $d$ begin update matches set home_score = 99; if not found then raise exception '更新されなかった'; end if; end $d$$q$);
select test.expect_fail('主将なしで提出',
  $q$select submit_lineup('eeeeeeee-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001',
     array(select id from entries where team_id = '22222222-0000-0000-0000-000000000001' and number in (10, 11)), null)$q$);
select test.expect_fail('相手チームのメンバーを提出',
  $q$select submit_lineup('eeeeeeee-0000-0000-0000-000000000001', '44444444-0000-0000-0000-000000000004', array[]::uuid[], null)$q$);
select test.expect_fail('ベンチ入り選手の上限（16名）を超える',
  $q$select submit_lineup('eeeeeeee-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001',
     array(select e.id from entries e join roster_people p on p.id = e.person_id where e.team_id = '22222222-0000-0000-0000-000000000001' and p.kind = 'player' limit 17),
     (select id from entries where team_id = '22222222-0000-0000-0000-000000000001' and number = 10))$q$);
select test.expect_fail('締切（開始30分前）を過ぎた試合に提出',
  $q$select submit_lineup('eeeeeeee-0000-0000-0000-000000000002', '22222222-0000-0000-0000-000000000001',
     array(select id from entries where team_id = '22222222-0000-0000-0000-000000000001' and number = 10),
     (select id from entries where team_id = '22222222-0000-0000-0000-000000000001' and number = 10))$q$);
select submit_lineup('eeeeeeee-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001',
  array(select e.id from entries e where e.team_id = '22222222-0000-0000-0000-000000000001' and (e.number in (10, 11) or e.number is null)),
  (select id from entries where team_id = '22222222-0000-0000-0000-000000000001' and number = 10));
select test.expect_count('メンバーを提出できる（選手2・役員1）', $q$select 1 from lineups where match_id = 'eeeeeeee-0000-0000-0000-000000000001'$q$, 3);
select test.expect_count('役員には記号Aが付く', $q$select 1 from lineups where officer_letter = 'A'$q$, 1);
select test.expect_count('主将は1名', $q$select 1 from lineups where is_captain$q$, 1);
select test.expect_count('提出の記録が残る', $q$select 1 from lineup_submissions where submitted_by = 'team-a@example.com'$q$, 1);
select submit_lineup('eeeeeeee-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001',
  array(select id from entries where team_id = '22222222-0000-0000-0000-000000000001' and number = 11),
  (select id from entries where team_id = '22222222-0000-0000-0000-000000000001' and number = 11));
select test.expect_count('締切前なら出し直せる（置き換え）', $q$select 1 from lineups where match_id = 'eeeeeeee-0000-0000-0000-000000000001'$q$, 1);
select test.expect_fail('メンバーを直接書き込む',
  $q$insert into lineups (match_id, team_id, entry_id) select 'eeeeeeee-0000-0000-0000-000000000002', team_id, id from entries where team_id = '22222222-0000-0000-0000-000000000001' and number = 10$q$);

select test.login('team-d@example.com');
select test.expect_count('相手チームの名前は読める', $q$select 1 from tournament_team_names((select lg from ids)) where id = '22222222-0000-0000-0000-000000000001'$q$, 1);
select test.expect_count('相手チームの中身（チーム表）は見えない', $q$select 1 from teams where id = '22222222-0000-0000-0000-000000000001'$q$, 0);
select test.expect_count('関係のない大会のチーム名は読めない', $q$select 1 from tournament_team_names((select nat from ids))$q$, 0);
select test.expect_count('相手チームのメンバーは見えない', $q$select 1 from lineups$q$, 0);
select test.expect_fail('相手大学の選手を自チームのメンバーにする',
  $q$select submit_lineup('eeeeeeee-0000-0000-0000-000000000001', '44444444-0000-0000-0000-000000000004',
     array(select id from entries where team_id = '22222222-0000-0000-0000-000000000001' and number = 10),
     (select id from entries where team_id = '22222222-0000-0000-0000-000000000001' and number = 10))$q$);

select test.login('league-office@example.com');
select submit_lineup('eeeeeeee-0000-0000-0000-000000000002', '22222222-0000-0000-0000-000000000001',
  array(select id from entries where team_id = '22222222-0000-0000-0000-000000000001' and number = 10),
  (select id from entries where team_id = '22222222-0000-0000-0000-000000000001' and number = 10));
select test.expect_count('主催者は締切後でも代わりに提出できる', $q$select 1 from lineups where match_id = 'eeeeeeee-0000-0000-0000-000000000002'$q$, 1);
update matches set status = 'finished', home_first = 12, away_first = 10, home_score = 25, away_score = 22 where id = 'eeeeeeee-0000-0000-0000-000000000001';
select test.expect_count('主催者は結果を入力できる', $q$select 1 from matches where home_score = 25$q$, 1);

select test.login('region-tohoku@example.com');
select test.expect_count('全日本の地区学連からはリーグの試合は見えない', $q$select 1 from matches$q$, 0);

\echo '--- 公開ページ（ログインなし）'
reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.expect_fail('ログインなしで試合の表を読む', $q$select 1 from public.matches$q$);
reset role;
select test.expect_count('公開をオンにするまでは何も返さない（大会を指定）', $q$select 1 from tournaments where kind = 'league' and public_league(id) is not null$q$, 0);
update tournaments set settings = settings || '{"publicPage": true}' where kind = 'league';
create temp table lg_id as select id from tournaments where kind = 'league';
grant select on lg_id to anon;
set role anon;
select test.expect_count('公開をオンにすると試合が返る', $q$select jsonb_array_elements(public.public_league((select id from lg_id)) -> 'matches')$q$, 2);
select test.expect_count('未確定のスコアは返さない', $q$select 1 from jsonb_array_elements(public.public_league((select id from lg_id)) -> 'matches') m where m ->> 'homeScore' is not null$q$, 0);
reset role;
update matches set confirmed_at = now() where id = 'eeeeeeee-0000-0000-0000-000000000001';
set role anon;
select test.expect_count('確定したスコアは返る', $q$select 1 from jsonb_array_elements(public.public_league((select id from lg_id)) -> 'matches') m where (m ->> 'homeScore')::int = 25$q$, 1);
select test.expect_count('個人情報（選手名）は含まない', $q$select 1 where public.public_league((select id from lg_id))::text like '%選手1%'$q$, 0);
select test.expect_fail('ログインなしでメンバー提出を呼ぶ', $q$select public.submit_lineup('eeeeeeee-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001', array[]::uuid[], null)$q$);
select test.expect_fail('ログインなしでチーム名一覧を呼ぶ', $q$select * from public.tournament_team_names((select id from lg_id))$q$);
reset role;

\echo '--- 公式記録（ML2）'
reset role;
insert into memberships (tournament_id, email, role) select lg, 'scorer@example.com', 'scorer' from ids;
insert into memberships (tournament_id, email, role) select lg, 'scorer2@example.com', 'scorer' from ids;
insert into roster_people (id, university_id, gender, academic_year, kind, name) values
  ('d3000000-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000004', 'men', 2027, 'player', '相手選手1');
insert into entries (id, team_id, person_id, is_entry, number) values
  ('d1000000-0000-0000-0000-000000000001', '44444444-0000-0000-0000-000000000004', 'd3000000-0000-0000-0000-000000000001', true, 5);
create temp table ev as select
  (select id from entries where team_id = '22222222-0000-0000-0000-000000000001' and number = 10) as a10,
  (select id from entries where team_id = '22222222-0000-0000-0000-000000000001' and number = 11) as a11;
grant select on ev to authenticated;
set role authenticated;

select test.login('league-office@example.com');
select submit_lineup('eeeeeeee-0000-0000-0000-000000000002', '44444444-0000-0000-0000-000000000004',
  array['d1000000-0000-0000-0000-000000000001']::uuid[], 'd1000000-0000-0000-0000-000000000001');
update matches set scorer_emails = '{scorer@example.com}' where id = 'eeeeeeee-0000-0000-0000-000000000002';

select test.login('scorer@example.com');
select test.expect_count('記録員は両チームのメンバーを読める', $q$select jsonb_array_elements(scoresheet_roster('eeeeeeee-0000-0000-0000-000000000002'))$q$, 2);
select test.expect_fail('記録員が試合の表を直接書き換える（0件でなく拒否）',
  $q$do $d$ begin update matches set home_score = 99 where id = 'eeeeeeee-0000-0000-0000-000000000002'; if not found then raise exception '更新されなかった'; end if; end $d$$q$);
insert into match_events (id, match_id, team_id, entry_id, number, kind, period, game_seconds, seq) values
  ('f0000000-0000-0000-0000-000000000001', 'eeeeeeee-0000-0000-0000-000000000002', '22222222-0000-0000-0000-000000000001', (select a10 from ev), '10', 'goal', 1, 65, 1),
  ('f0000000-0000-0000-0000-000000000002', 'eeeeeeee-0000-0000-0000-000000000002', '22222222-0000-0000-0000-000000000001', (select a10 from ev), '10', '7m_goal', 2, 1900, 2),
  ('f0000000-0000-0000-0000-000000000003', 'eeeeeeee-0000-0000-0000-000000000002', '44444444-0000-0000-0000-000000000004', 'd1000000-0000-0000-0000-000000000001', '5', 'goal', 1, 300, 3),
  ('f0000000-0000-0000-0000-000000000004', 'eeeeeeee-0000-0000-0000-000000000002', '44444444-0000-0000-0000-000000000004', 'd1000000-0000-0000-0000-000000000001', '5', 'suspension', 2, 2000, 4),
  ('f0000000-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000002', '44444444-0000-0000-0000-000000000004', null, '', 'timeout', 2, 2100, 5);
select test.expect_count('記録員は記録を入力できる', $q$select 1 from match_events$q$, 5);
select test.expect_count('記録が入ると「入力中」になる', $q$select 1 from matches where record_status = 'in_progress'$q$, 1);
select test.expect_fail('メンバーに入っていない選手の記録', $q$insert into match_events (id, match_id, team_id, entry_id, number, kind, period, game_seconds)
  values (gen_random_uuid(), 'eeeeeeee-0000-0000-0000-000000000002', '22222222-0000-0000-0000-000000000001', (select a11 from ev), '11', 'goal', 1, 10)$q$);
select test.expect_fail('試合に出ていないチームの記録', $q$insert into match_events (id, match_id, team_id, number, kind, period, game_seconds)
  values (gen_random_uuid(), 'eeeeeeee-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', '1', 'goal', 1, 10)$q$);
select test.expect_fail('担当でない試合に記録', $q$insert into match_events (id, match_id, team_id, number, kind, period, game_seconds)
  values (gen_random_uuid(), 'eeeeeeee-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001', 'OG', 'goal', 1, 10)$q$);
select save_record_info('eeeeeeee-0000-0000-0000-000000000002', '{"referees": ["審判 一", "審判 二"], "throwOff": "A"}');
select complete_record('eeeeeeee-0000-0000-0000-000000000002');
select test.expect_count('入力完了で得点が計算される（前半1-1・最終1-2）',
  $q$select 1 from matches where id = 'eeeeeeee-0000-0000-0000-000000000002' and home_first = 1 and away_first = 1 and home_score = 1 and away_score = 2 and status = 'finished' and record_status = 'completed'$q$, 1);
select test.expect_fail('入力完了後は記録員は追加できない', $q$insert into match_events (id, match_id, team_id, number, kind, period, game_seconds)
  values (gen_random_uuid(), 'eeeeeeee-0000-0000-0000-000000000002', '44444444-0000-0000-0000-000000000004', 'OG', 'goal', 2, 3000)$q$);
select test.expect_fail('記録員が入力完了を取り消す', $q$select reopen_record('eeeeeeee-0000-0000-0000-000000000002')$q$);

select test.login('scorer2@example.com');
select test.expect_fail('担当でない記録員はメンバーを読めない', $q$select scoresheet_roster('eeeeeeee-0000-0000-0000-000000000002')$q$);
select test.expect_count('担当でない記録員は記録を見られない', $q$select 1 from match_events$q$, 0);

select test.login('team-a@example.com');
select test.expect_count('チームは自分の試合の記録を見られる', $q$select 1 from match_events$q$, 5);
select test.expect_fail('チームはメンバー一覧（記録員用）を読めない', $q$select scoresheet_roster('eeeeeeee-0000-0000-0000-000000000002')$q$);
select test.expect_fail('チームが記録を書き込む', $q$insert into match_events (id, match_id, team_id, number, kind, period, game_seconds)
  values (gen_random_uuid(), 'eeeeeeee-0000-0000-0000-000000000002', '22222222-0000-0000-0000-000000000001', 'OG', 'goal', 1, 10)$q$);

select test.login('league-office@example.com');
select reopen_record('eeeeeeee-0000-0000-0000-000000000002');
select test.login('scorer@example.com');
insert into match_events (id, match_id, team_id, number, kind, period, game_seconds, seq) values
  ('f0000000-0000-0000-0000-000000000006', 'eeeeeeee-0000-0000-0000-000000000002', '22222222-0000-0000-0000-000000000001', 'OG', 'goal', 2, 3500, 6);
select complete_record('eeeeeeee-0000-0000-0000-000000000002');
select test.expect_count('やり直し後にオウンゴールを追加して再計算（最終1-3）', $q$select 1 from matches where id = 'eeeeeeee-0000-0000-0000-000000000002' and home_score = 1 and away_score = 3$q$, 1);
select test.login('league-office@example.com');
update matches set confirmed_at = now() where id = 'eeeeeeee-0000-0000-0000-000000000002';
select test.expect_fail('確定後は主催者も記録を変えられない', $q$do $d$ begin delete from match_events where id = 'f0000000-0000-0000-0000-000000000006'; if not found then raise exception '削除されなかった'; end if; end $d$$q$);

select test.login('team-d@example.com');
select test.expect_count('個人成績：得点（10番は2点）', $q$select 1 from jsonb_array_elements(league_player_stats((select lg from ids))) x where (x ->> 'number')::int = 10 and (x ->> 'goals')::int = 2 and (x ->> 'sevenGoals')::int = 1$q$, 1);
select test.expect_count('個人成績：退場', $q$select 1 from jsonb_array_elements(league_player_stats((select lg from ids))) x where (x ->> 'name') = '相手選手1' and (x ->> 'suspensions')::int = 1$q$, 1);
select test.expect_count('関係のない大会の個人成績は読めない', $q$select 1 where league_player_stats((select nat from ids)) is not null$q$, 0);
reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.expect_count('公開ページに個人成績が出る', $q$select jsonb_array_elements(public.public_league((select id from lg_id)) -> 'players')$q$, 2);
select test.expect_fail('ログインなしで記録の表を読む', $q$select 1 from public.match_events$q$);
select test.expect_count('確定した試合の公式記録はログインなしで読める', $q$select jsonb_array_elements(public.public_scoresheet('eeeeeeee-0000-0000-0000-000000000002') -> 'events')$q$, 6);
select test.expect_count('公式記録にメンバーが入っている', $q$select jsonb_array_elements(public.public_scoresheet('eeeeeeee-0000-0000-0000-000000000002') -> 'roster')$q$, 2);
select test.expect_count('公式記録のない試合は読めない', $q$select 1 where public.public_scoresheet('eeeeeeee-0000-0000-0000-000000000001') is not null$q$, 0);
select test.expect_count('公開ページに「公式記録あり」が出る', $q$select 1 from jsonb_array_elements(public.public_league((select id from lg_id)) -> 'matches') x where (x ->> 'hasRecord')::boolean$q$, 1);
reset role;

\echo '--- オープン参加'
set role authenticated;
select test.login('league-office@example.com');
update tournament_universities set men_open = true where university_id = 'dddddddd-0000-0000-0000-000000000004';
select test.expect_count('主催者はオープン参加を付けられる', $q$select 1 from tournament_team_names((select lg from ids)) where open$q$, 1);
select test.login('team-a@example.com');
select test.expect_fail('チームはオープン参加を変えられない（0件でなく拒否）',
  $q$do $d$ begin update tournament_universities set men_open = false where university_id = 'dddddddd-0000-0000-0000-000000000004'; if not found then raise exception '更新されなかった'; end if; end $d$$q$);
select test.expect_count('相手がオープン参加かどうかは見える', $q$select 1 from tournament_team_names((select lg from ids)) where open and id = '44444444-0000-0000-0000-000000000004'$q$, 1);
reset role;
set role anon;
select test.expect_count('公開ページにオープン参加が出る', $q$select 1 from jsonb_array_elements(public.public_league((select id from lg_id)) -> 'teams') x where (x ->> 'open')::boolean$q$, 1);
reset role;

\echo '--- チームの申込を始める（作った行を読み戻す）'
reset role;
insert into universities (id, name) values ('99999999-0000-0000-0000-000000000009', '仙台テスト大学');
insert into tournament_universities (tournament_id, university_id, region_id, men, women, men_division_id)
select t.id, '99999999-0000-0000-0000-000000000009', r.id, true, false, d.id from tournaments t join regions r on r.tournament_id = t.id join divisions d on d.tournament_id = t.id and d.name = '男子2部' where t.kind = 'league';
insert into memberships (tournament_id, email, role, university_id) select lg, 'sendai@example.com', 'team', '99999999-0000-0000-0000-000000000009' from ids;
set role authenticated;
select test.login('sendai@example.com');
do $d$ declare x uuid; begin
  insert into teams (tournament_id, university_id, gender, region_id, display_name)
  select t.id, '99999999-0000-0000-0000-000000000009', 'men', r.id, '仙台テスト大学' from tournaments t join regions r on r.tournament_id = t.id where t.kind = 'league'
  returning id into x;
  raise notice 'OK: チーム担当者が申込を始め、作ったチームを読み戻せる';
end $d$;
select test.expect_count('ほかの大学のチームは見えない', $q$select 1 from teams where university_id <> '99999999-0000-0000-0000-000000000009'$q$, 0);
reset role;

\echo '--- セキュリティの強化（更新 007）'
set role authenticated;
select test.login('office@example.com');
select test.expect_fail('事務局でも変更履歴は画面側から読めない', $q$select 1 from audit_logs$q$);
select test.login('region-tohoku@example.com');
select test.expect_fail('地区学連が地区の名前を変える', $q$update regions set name = 'x' where code = 'tohoku' and tournament_id = (select nat from ids)$q$);
update regions set bank_account = '{"bank":"テスト銀行"}' where code = 'tohoku' and tournament_id = (select nat from ids);
select test.expect_count('地区学連は振込口座は変えられる', $q$select 1 from regions where bank_account ->> 'bank' = 'テスト銀行'$q$, 1);
reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.expect_fail('ログインなしで承認の関数を呼ぶ', $q$select public.review_team('22222222-0000-0000-0000-000000000001', 'approve')$q$);
select test.expect_fail('ログインなしで権限確認の関数を呼ぶ', $q$select public.is_office('22222222-0000-0000-0000-000000000001')$q$);
reset role;

\echo '--- ログインしていない人'
reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.expect_fail('チームの表を読む（表の読み取り自体が拒否される）', $q$select 1 from public.teams$q$);
select test.expect_fail('部員名簿を読む', $q$select 1 from public.roster_people$q$);
reset role;
\echo 'すべてのテストに合格しました'
