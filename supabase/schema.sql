-- =====================================================================
-- 学生ハンドボール 申込・大会運営システム：データベースの設計（全体）
--
-- 使い方：Supabase の「SQL Editor」に全文を貼り付けて「Run」。
--   ※ このファイルは、既存の表をすべて消してから作り直します。
--     データが入ったあとの本番では実行しないでください（変更は別の設定文で行う）。
--   ※ 実行後に supabase/seed.sql（大会と最初の事務局担当者）を実行します。
--
-- 考え方（docs/03_データ設計.md・docs/10_リーグ戦対応_要件と設計.md）
--  * 大会（tournaments）ごとにデータを分ける。全日本学生選手権とリーグ戦は「種類」で切り替える。
--  * 部員の情報（氏名・写真など）は、大学×男女×年度の「部員名簿」に1回だけ入れる。
--    各大会では、名簿からエントリーする人と背番号・ベンチを選ぶ（entries）。
--  * 誰が何を見られるかは memberships（メールアドレス×役割×対象）で決め、
--    データベース自体の「行レベルセキュリティ（RLS）」で制限する。
--  * 提出・承認・差し戻し・ロック解除は専用の関数からしか行えない。
--  * 主要なデータの変更はすべて audit_logs に自動で記録する。
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 0. 以前の版（M2）の表・関数を消す（作り直しのため）
-- ---------------------------------------------------------------------
drop policy if exists team_files_select on storage.objects;
drop policy if exists team_files_insert on storage.objects;
drop policy if exists team_files_update on storage.objects;
drop policy if exists team_files_delete on storage.objects;

drop table if exists public.audit_logs cascade;
drop table if exists public.payments cascade;
drop table if exists public.match_events cascade;
drop table if exists public.lineup_submissions cascade;
drop table if exists public.lineups cascade;
drop table if exists public.matches cascade;
drop table if exists public.review_comments cascade;
drop table if exists public.team_assets cascade;
drop table if exists public.uniforms cascade;
drop table if exists public.entries cascade;
drop table if exists public.members cascade;
drop table if exists public.roster_people cascade;
drop table if exists public.teams cascade;
drop table if exists public.memberships cascade;
drop table if exists public.tournament_universities cascade;
drop table if exists public.divisions cascade;
drop table if exists public.universities cascade;
drop table if exists public.regions cascade;
drop table if exists public.tournaments cascade;

drop function if exists public.current_email() cascade;
drop function if exists public.is_office(uuid) cascade;
drop function if exists public.is_any_office() cascade;
drop function if exists public.is_tournament_member(uuid) cascade;
drop function if exists public.is_team_user(uuid) cascade;
drop function if exists public.is_region_user(uuid) cascade;
drop function if exists public.can_view_team(uuid) cascade;
drop function if exists public.can_view_team_row(uuid, uuid, uuid) cascade;
drop function if exists public.regions_before_update() cascade;
drop function if exists public.team_is_editable(uuid) cascade;
drop function if exists public.can_edit_team(uuid) cascade;
drop function if exists public.can_view_university(uuid) cascade;
drop function if exists public.late_add_open(uuid) cascade;
drop function if exists public.entries_after_late_add() cascade;
drop function if exists public.can_edit_roster(uuid, int) cascade;
drop function if exists public.team_id_from_path(text) cascade;
drop function if exists public.uuid_from_path(text) cascade;
drop function if exists public.can_view_file(text) cascade;
drop function if exists public.can_edit_file(text) cascade;
drop function if exists public.touch_updated_at() cascade;
drop function if exists public.teams_before_insert() cascade;
drop function if exists public.teams_before_update() cascade;
drop function if exists public.mark_team_in_progress() cascade;
drop function if exists public.tu_after_update() cascade;
drop function if exists public.entries_before_write() cascade;
drop function if exists public.write_audit_log() cascade;
drop function if exists public.submit_team(uuid) cascade;
drop function if exists public.review_team(uuid, text, text) cascade;
drop function if exists public.unlock_team(uuid, timestamptz, text) cascade;
drop function if exists public.set_paper_status(uuid, text) cascade;
drop function if exists public.bootstrap_office(uuid, text, text) cascade;
drop function if exists public.can_review_payment(uuid) cascade;
drop function if exists public.lineup_open(uuid) cascade;
drop function if exists public.submit_lineup(uuid, uuid, uuid[], uuid) cascade;
drop function if exists public.public_league(uuid) cascade;
drop function if exists public.tournament_team_names(uuid) cascade;
drop function if exists public.is_match_scorer(uuid) cascade;
drop function if exists public.can_record(uuid) cascade;
drop function if exists public.match_events_check() cascade;
drop function if exists public.match_events_mark() cascade;
drop function if exists public.scoresheet_roster(uuid) cascade;
drop function if exists public.save_record_info(uuid, jsonb) cascade;
drop function if exists public.complete_record(uuid) cascade;
drop function if exists public.reopen_record(uuid) cascade;
drop function if exists public.league_player_stats(uuid) cascade;
drop function if exists public.public_scoresheet(uuid) cascade;
drop function if exists public.payments_before_write() cascade;
drop function if exists public.review_payment(uuid, text, int, text) cascade;

-- ---------------------------------------------------------------------
-- 1. 表
-- ---------------------------------------------------------------------

-- 大会（全日本学生選手権・春季リーグ・秋季リーグなど）
create table public.tournaments (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  short_name text not null default '',
  -- national：全日本学生選手権など（地区学連→事務局の2段階承認）
  -- league  ：地区のリーグ戦（主催学連の1段階承認、部・試合あり）
  kind text not null default 'national' check (kind in ('national', 'league')),
  -- 年度（部員名簿の年度。例：令和9年度 = 2027）
  academic_year int not null,
  season text not null default '' check (season in ('', 'spring', 'autumn')),
  organizer text not null default '',
  review_flow text not null default 'two_step' check (review_flow in ('two_step', 'one_step')),
  status text not null default 'preparing'
    check (status in ('preparing', 'open', 'closed', 'finished', 'archived')),
  start_date date not null,
  entry_deadline timestamptz not null,
  -- 金額・人数の上限・画像条件など（src/lib/types.ts の TournamentSettings と同じ形）
  settings jsonb not null default '{}'::jsonb,
  -- 使う機能 {"pamphlet":true,"insurance":true,"travel":true,"matches":false}
  features jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.regions (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments on delete cascade,
  code text not null,
  name text not null,
  sort_order int not null default 0,
  -- 振込先口座 {bank, branch, type, number, holder}
  bank_account jsonb not null default '{}'::jsonb,
  unique (tournament_id, code)
);

-- 部（リーグの男子1部・男子2部・女子など）
create table public.divisions (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments on delete cascade,
  gender text not null check (gender in ('men', 'women')),
  name text not null,
  sort_order int not null default 0,
  entry_fee int,
  unique (tournament_id, name)
);

-- 大学（年度をまたいで使う）
create table public.universities (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  kana text not null default '',
  created_at timestamptz not null default now()
);

-- その大会に参加する大学と、所属地区・部
create table public.tournament_universities (
  tournament_id uuid not null references public.tournaments on delete cascade,
  university_id uuid not null references public.universities on delete restrict,
  region_id uuid not null references public.regions on delete restrict,
  -- 参加する区分（男子・女子・男女両方）
  men boolean not null default true,
  women boolean not null default true,
  men_division_id uuid references public.divisions on delete set null,
  women_division_id uuid references public.divisions on delete set null,
  -- オープン参加（試合はするが順位をつけない。更新 006）
  men_open boolean not null default false,
  women_open boolean not null default false,
  primary key (tournament_id, university_id),
  check (men or women)
);

-- 所属（ログインしたメールアドレスごとの役割）
create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments on delete cascade,
  email text not null check (email = lower(email)),
  role text not null check (role in ('team', 'region', 'office', 'agency', 'scorer')),
  university_id uuid references public.universities on delete cascade,
  region_id uuid references public.regions on delete cascade,
  display_name text not null default '',
  invited_at timestamptz,
  created_at timestamptz not null default now(),
  check (
    (role = 'team' and university_id is not null and region_id is null) or
    (role = 'region' and region_id is not null and university_id is null) or
    (role in ('office', 'agency', 'scorer') and university_id is null and region_id is null)
  )
);
create unique index memberships_unique on public.memberships
  (tournament_id, email, role, coalesce(university_id, '00000000-0000-0000-0000-000000000000'::uuid),
   coalesce(region_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index memberships_email on public.memberships (email);

-- 年度の部員名簿（大学×男女×年度。人に関する情報はここに1回だけ入れる）
create table public.roster_people (
  id uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities on delete cascade,
  gender text not null check (gender in ('men', 'women')),
  academic_year int not null,
  kind text not null check (kind in ('player', 'staff')),
  name text not null default '',
  kana text not null default '',
  birth_date date,
  grade int,
  faculty text not null default '',
  position text not null default '',
  high_school text not null default '',
  height_cm numeric(5,1),
  weight_kg numeric(5,1),
  handedness text not null default '',
  foreign_status text not null default 'none' check (foreign_status in ('none', 'foreign', 'short_term')),
  -- 役員：ふだんの役職・学生かどうか・指導者資格（種類と登録番号）
  default_title text not null default '',
  is_student boolean not null default false,
  coach_license_type text not null default '',
  coach_license_number text not null default '',
  photo_path text,
  photo_consent boolean not null default false,
  doping_consent_checked boolean not null default false,
  -- 退部などで名簿から外した人（過去の大会の記録は残す）
  active boolean not null default true,
  updated_at timestamptz not null default now()
);
create index roster_people_univ on public.roster_people (university_id, gender, academic_year);

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments on delete cascade,
  university_id uuid not null references public.universities on delete restrict,
  gender text not null check (gender in ('men', 'women')),
  region_id uuid not null references public.regions on delete restrict,
  division_id uuid references public.divisions on delete set null,
  status text not null default 'not_started'
    check (status in ('not_started', 'in_progress', 'submitted', 'region_approved', 'office_confirmed', 'returned')),
  display_name text not null default '',
  contact_name text not null default '',
  contact_phone text not null default '',
  contact_email text not null default '',
  jha_number text not null default '',
  registration_confirmed boolean not null default false,
  escort jsonb not null default '{"name":"","title":"","qualified":false,"staffMemberId":null}'::jsonb,
  comment text not null default '',
  paper_status text not null default 'not_sent'
    check (paper_status in ('not_sent', 'sent', 'received')),
  unlocked_until timestamptz,
  submitted_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (tournament_id, university_id, gender)
);
create index teams_region on public.teams (region_id);

-- 大会ごとのエントリー（名簿の人を選び、その大会の背番号・ベンチを決める）
create table public.entries (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams on delete cascade,
  person_id uuid not null references public.roster_people on delete cascade,
  -- 選手：true = エントリー（背番号あり）、false = 氏名のみ掲載
  is_entry boolean not null default true,
  number int check (number is null or number between 0 and 999),
  bench boolean not null default false,
  -- 役員：この大会での役職・保険の任意加入
  title text not null default '',
  insurance_opt_in boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (team_id, person_id)
);
create index entries_team on public.entries (team_id);
create index entries_person on public.entries (person_id);

create table public.uniforms (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams on delete cascade,
  use text not null check (use in ('CP', 'GK')),
  color text not null default '',
  tone text not null check (tone in ('dark', 'light')),
  sponsor boolean not null default false,
  updated_at timestamptz not null default now()
);
create index uniforms_team on public.uniforms (team_id);

create table public.team_assets (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams on delete cascade,
  -- group：集合写真／logo：ロゴ／consent：大会参加承諾書（PDF）
  kind text not null check (kind in ('group', 'logo', 'consent')),
  path text not null,
  width int,
  height int,
  updated_at timestamptz not null default now(),
  unique (team_id, kind)
);

create table public.review_comments (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams on delete cascade,
  author_email text not null,
  author_role text not null,
  action text not null check (action in ('submit', 'approve', 'return', 'confirm', 'unlock', 'note')),
  body text not null default '',
  created_at timestamptz not null default now()
);
create index review_comments_team on public.review_comments (team_id, created_at);

-- 参加費の入金（1チーム1件）。チームが振込を報告し、地区学連（全日本）または主催者（リーグ）が確認する
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null unique references public.teams on delete cascade,
  -- unpaid：未入金／reported：確認中（チームが報告済み）／confirmed：入金確認済／problem：要確認（金額違いなど）
  status text not null default 'unpaid' check (status in ('unpaid', 'reported', 'confirmed', 'problem')),
  amount_paid int,
  paid_on date,
  payer_name text not null default '',
  -- 振込控え（画像またはPDF）：team-files/{チームID}/receipt-…
  receipt_path text,
  -- 確認した時点の請求額と、確認者のメモ
  amount_due int,
  reviewer_note text not null default '',
  reviewed_by text,
  reviewed_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_email text,
  table_name text not null,
  row_id uuid,
  action text not null,
  old_data jsonb,
  new_data jsonb
);
create index audit_logs_at on public.audit_logs (at desc);

-- ---------------------------------------------------------------------
-- 2. 権限を判定する関数
-- ---------------------------------------------------------------------

create function public.current_email() returns text
language sql stable as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

create function public.is_office(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from memberships m
    where m.tournament_id = t and m.email = current_email() and m.role = 'office'
  )
$$;

create function public.is_any_office() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships m where m.email = current_email() and m.role = 'office')
$$;

create function public.is_tournament_member(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships m where m.tournament_id = t and m.email = current_email())
$$;

-- そのチームの大学の担当者か
create function public.is_team_user(team uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from teams tm join memberships m
      on m.tournament_id = tm.tournament_id and m.university_id = tm.university_id
    where tm.id = team and m.email = current_email() and m.role = 'team'
  )
$$;

-- そのチームの地区の地区学連担当者か
create function public.is_region_user(team uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from teams tm join memberships m
      on m.tournament_id = tm.tournament_id and m.region_id = tm.region_id
    where tm.id = team and m.email = current_email() and m.role = 'region'
  )
$$;

-- チームの行そのもの（大会・大学・地区）で見てよいかを判定する。
-- 作ったばかりの行を読み戻すときにも使えるよう、teams 表は見に行かない（更新 004）
create function public.can_view_team_row(p_tournament uuid, p_university uuid, p_region uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_office(p_tournament) or exists (
    select 1 from memberships m
    where m.email = current_email() and m.tournament_id = p_tournament
      and ((m.role = 'team' and m.university_id = p_university) or (m.role = 'region' and m.region_id = p_region))
  )
$$;

create function public.can_view_team(team uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_team_user(team) or is_region_user(team)
      or exists (select 1 from teams tm where tm.id = team and is_office(tm.tournament_id))
$$;

-- 締切前（またはロック解除中）で、提出前・差し戻し中のチームか
create function public.team_is_editable(team uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from teams tm join tournaments t on t.id = tm.tournament_id
    where tm.id = team
      and tm.status in ('not_started', 'in_progress', 'returned')
      and (now() <= t.entry_deadline or (tm.unlocked_until is not null and now() <= tm.unlocked_until))
  )
$$;

create function public.can_edit_team(team uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (is_team_user(team) and team_is_editable(team))
      or exists (select 1 from teams tm where tm.id = team and is_office(tm.tournament_id))
$$;

-- 提出後でも「新規登録選手の追加」ができる期間か（大会の設定 settings.lateAddUntil まで。リーグの代表者会議など）
create function public.late_add_open(team uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from teams tm join tournaments t on t.id = tm.tournament_id
    where tm.id = team
      and tm.status in ('submitted', 'region_approved', 'office_confirmed')
      and coalesce(t.settings ->> 'lateAddUntil', '') <> ''
      and now() <= (t.settings ->> 'lateAddUntil')::timestamptz
  )
$$;

-- その大学の部員名簿を見られるか（その大学の担当者・その大学が参加する大会の地区学連・事務局）
create function public.can_view_university(univ uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from memberships m
    where m.email = current_email() and m.role = 'team' and m.university_id = univ
  ) or exists (
    select 1 from tournament_universities tu join memberships m on m.tournament_id = tu.tournament_id
    where tu.university_id = univ and m.email = current_email()
      and (m.role = 'office' or (m.role = 'region' and m.region_id = tu.region_id))
  )
$$;

-- その大学のその年度の部員名簿を編集できるか（その年度の大会のチーム担当者）
create function public.can_edit_roster(univ uuid, yr int) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from memberships m join tournaments t on t.id = m.tournament_id
    where m.email = current_email() and m.role = 'team' and m.university_id = univ and t.academic_year = yr
  )
$$;

-- 保存ファイルのパス（先頭のフォルダ名）から ID を取り出す
--   チームの画像：{チームID}/{ファイル名}
--   部員の顔写真：{大学ID}/{ファイル名}
create function public.uuid_from_path(p text) returns uuid
language plpgsql immutable as $$
begin
  return split_part(p, '/', 1)::uuid;
exception when others then
  return null;
end
$$;

create function public.can_view_file(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from teams where id = uuid_from_path(p)) then can_view_team(uuid_from_path(p))
    when exists (select 1 from universities where id = uuid_from_path(p)) then can_view_university(uuid_from_path(p))
    else false end
$$;

-- 入金を確認できるか（全日本：その地区の地区学連か事務局／リーグ：主催者）
create function public.can_review_payment(team uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from teams tm where tm.id = team and is_office(tm.tournament_id))
      or exists (select 1 from teams tm join tournaments t on t.id = tm.tournament_id
                 where tm.id = team and t.review_flow = 'two_step' and is_region_user(team))
$$;

create function public.can_edit_file(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    -- 振込控えは、提出後・締切後でもチームが出せる（入金確認済みになるまで）
    when split_part(p, '/', 2) like 'receipt-%' and exists (select 1 from teams where id = uuid_from_path(p)) then
      is_team_user(uuid_from_path(p)) and not exists (select 1 from payments where team_id = uuid_from_path(p) and status = 'confirmed')
      or exists (select 1 from teams tm where tm.id = uuid_from_path(p) and is_office(tm.tournament_id))
    when exists (select 1 from teams where id = uuid_from_path(p)) then can_edit_team(uuid_from_path(p))
    when exists (select 1 from universities where id = uuid_from_path(p)) then exists (
      select 1 from memberships m where m.email = current_email() and m.role = 'team' and m.university_id = uuid_from_path(p))
    else false end
$$;

-- ---------------------------------------------------------------------
-- 3. 自動処理（トリガー）
-- ---------------------------------------------------------------------

create function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end
$$;
create trigger teams_touch before update on public.teams for each row execute function public.touch_updated_at();
create trigger roster_touch before update on public.roster_people for each row execute function public.touch_updated_at();
create trigger entries_touch before update on public.entries for each row execute function public.touch_updated_at();
create trigger uniforms_touch before update on public.uniforms for each row execute function public.touch_updated_at();
create trigger team_assets_touch before update on public.team_assets for each row execute function public.touch_updated_at();

-- チームを作るとき：所属地区・部は、事務局が登録した内容に自動で合わせる
create function public.teams_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare tu tournament_universities;
begin
  select * into tu from tournament_universities
   where tournament_id = new.tournament_id and university_id = new.university_id;
  if tu.university_id is null then
    raise exception 'この大学はこの大会の参加大学として登録されていません。主催者にお問い合わせください。';
  end if;
  if (new.gender = 'men' and not tu.men) or (new.gender = 'women' and not tu.women) then
    raise exception 'この大学は、この大会に%チームとして登録されていません。主催者にお問い合わせください。', case when new.gender = 'men' then '男子' else '女子' end;
  end if;
  new.region_id := tu.region_id;
  new.division_id := case when new.gender = 'men' then tu.men_division_id else tu.women_division_id end;
  new.status := 'not_started';
  new.unlocked_until := null;
  new.submitted_at := null;
  new.registration_confirmed := false;
  new.paper_status := 'not_sent';
  return new;
end
$$;
create trigger teams_insert before insert on public.teams for each row execute function public.teams_before_insert();

-- チームの更新：状態・ロック・確認済みなどの項目は、専用の関数か事務局しか変えられない
create function public.teams_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('app.trusted', true), '') = 'on' or is_office(old.tournament_id) then
    return new;
  end if;
  if new.status is distinct from old.status
     or new.unlocked_until is distinct from old.unlocked_until
     or new.submitted_at is distinct from old.submitted_at
     or new.registration_confirmed is distinct from old.registration_confirmed
     or new.paper_status is distinct from old.paper_status
     or new.region_id is distinct from old.region_id
     or new.division_id is distinct from old.division_id
     or new.university_id is distinct from old.university_id
     or new.tournament_id is distinct from old.tournament_id
     or new.gender is distinct from old.gender then
    raise exception 'この項目は変更できません。';
  end if;
  if old.status = 'not_started' then
    new.status := 'in_progress';
  end if;
  return new;
end
$$;
create trigger teams_update before update on public.teams for each row execute function public.teams_before_update();

-- 部の割り当てを変えたら、すでにあるチームの部も合わせる
create function public.tu_after_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.trusted', 'on', true);
  update teams set division_id = new.men_division_id
   where tournament_id = new.tournament_id and university_id = new.university_id and gender = 'men';
  update teams set division_id = new.women_division_id
   where tournament_id = new.tournament_id and university_id = new.university_id and gender = 'women';
  perform set_config('app.trusted', '', true);
  return new;
end
$$;
create trigger tu_update after update on public.tournament_universities for each row execute function public.tu_after_update();

-- エントリーを変えたら、チームを「入力中」にする。名簿の人と同じ大学・男女のチームか確かめる
create function public.entries_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare ok boolean;
begin
  select exists (
    select 1 from teams tm join tournaments t on t.id = tm.tournament_id
      join roster_people p on p.id = new.person_id
    where tm.id = new.team_id and p.university_id = tm.university_id and p.gender = tm.gender
      and p.academic_year = t.academic_year
  ) into ok;
  if not ok then raise exception 'この人は、このチームの部員名簿に入っていません。'; end if;
  -- 提出後の追加（新規登録選手）：選手だけ・背番号必須・重複不可
  if tg_op = 'INSERT' and not team_is_editable(new.team_id) and not exists (
       select 1 from teams tm where tm.id = new.team_id and is_office(tm.tournament_id)) then
    if not exists (select 1 from roster_people p where p.id = new.person_id and p.kind = 'player') then
      raise exception '提出後に追加できるのは、新規登録の選手だけです。';
    end if;
    if new.number is null or not new.is_entry then raise exception '追加する選手の背番号を入力してください。'; end if;
    if exists (select 1 from entries e where e.team_id = new.team_id and e.number = new.number and e.is_entry) then
      raise exception '背番号%はすでに使われています。', new.number;
    end if;
    new.bench := false;
  end if;
  return new;
end
$$;
-- 提出後に追加したときは、主催者が見る履歴に残す
create function public.entries_after_late_add() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text;
begin
  if not team_is_editable(new.team_id) then
    select name into who from roster_people where id = new.person_id;
    insert into review_comments (team_id, author_email, author_role, action, body)
    values (new.team_id, current_email(), 'team', 'note', '新規登録選手を追加：' || coalesce(who, '') || '（背番号' || new.number || '）');
  end if;
  return new;
end
$$;
create trigger entries_late_add after insert on public.entries for each row execute function public.entries_after_late_add();
create trigger entries_check before insert or update on public.entries for each row execute function public.entries_before_write();

create function public.mark_team_in_progress() returns trigger
language plpgsql security definer set search_path = public as $$
declare tid uuid := coalesce(new.team_id, old.team_id);
begin
  perform set_config('app.trusted', 'on', true);
  update teams set status = 'in_progress' where id = tid and status = 'not_started';
  perform set_config('app.trusted', '', true);
  return coalesce(new, old);
end
$$;
create trigger entries_progress after insert or update on public.entries for each row execute function public.mark_team_in_progress();

-- 入金の報告：チームが書けるのは振込の内容だけ。状態は自動で「確認中」になる。確認済みのあとは変えられない
create function public.payments_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('app.trusted', true), '') = 'on' then
    new.updated_at := now();
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'confirmed' then
    raise exception '入金確認済みのため変更できません。変更が必要な場合は確認者にご連絡ください。';
  end if;
  if tg_op = 'UPDATE' then
    new.amount_due := old.amount_due;
    new.reviewer_note := old.reviewer_note;
    new.reviewed_by := old.reviewed_by;
    new.reviewed_at := old.reviewed_at;
  else
    new.amount_due := null;
    new.reviewer_note := '';
    new.reviewed_by := null;
    new.reviewed_at := null;
  end if;
  new.status := case when new.amount_paid is not null and new.paid_on is not null then 'reported' else 'unpaid' end;
  new.updated_at := now();
  return new;
end
$$;
create trigger payments_write before insert or update on public.payments for each row execute function public.payments_before_write();

-- 変更履歴
create function public.write_audit_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into audit_logs (actor_email, table_name, row_id, action, old_data, new_data)
  values (
    nullif(current_email(), ''),
    tg_table_name,
    coalesce((to_jsonb(new) ->> 'id')::uuid, (to_jsonb(old) ->> 'id')::uuid),
    lower(tg_op),
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end
  );
  return coalesce(new, old);
end
$$;
create trigger audit_tournaments after insert or update or delete on public.tournaments for each row execute function public.write_audit_log();
create trigger audit_teams after insert or update or delete on public.teams for each row execute function public.write_audit_log();
create trigger audit_roster after insert or update or delete on public.roster_people for each row execute function public.write_audit_log();
create trigger audit_entries after insert or update or delete on public.entries for each row execute function public.write_audit_log();
create trigger audit_uniforms after insert or update or delete on public.uniforms for each row execute function public.write_audit_log();
create trigger audit_team_assets after insert or update or delete on public.team_assets for each row execute function public.write_audit_log();
create trigger audit_memberships after insert or update or delete on public.memberships for each row execute function public.write_audit_log();
create trigger audit_review_comments after insert on public.review_comments for each row execute function public.write_audit_log();
create trigger audit_payments after insert or update or delete on public.payments for each row execute function public.write_audit_log();

-- ---------------------------------------------------------------------
-- 4. 行レベルセキュリティ（RLS）：誰がどの行を見られる・変えられるか
-- ---------------------------------------------------------------------

alter table public.tournaments enable row level security;
alter table public.regions enable row level security;
alter table public.divisions enable row level security;
alter table public.universities enable row level security;
alter table public.tournament_universities enable row level security;
alter table public.memberships enable row level security;
alter table public.roster_people enable row level security;
alter table public.teams enable row level security;
alter table public.entries enable row level security;
alter table public.uniforms enable row level security;
alter table public.team_assets enable row level security;
alter table public.review_comments enable row level security;
alter table public.audit_logs enable row level security;
alter table public.payments enable row level security;

create policy tournaments_select on public.tournaments for select to authenticated using (is_tournament_member(id));
create policy tournaments_update on public.tournaments for update to authenticated using (is_office(id)) with check (is_office(id));
create policy regions_select on public.regions for select to authenticated using (is_tournament_member(tournament_id));
create policy regions_write on public.regions for all to authenticated using (is_office(tournament_id)) with check (is_office(tournament_id));
-- 地区学連は、自分の地区の振込口座を登録できる
create policy regions_update_own on public.regions for update to authenticated
  using (exists (select 1 from memberships m where m.email = current_email() and m.role = 'region' and m.region_id = regions.id))
  with check (exists (select 1 from memberships m where m.email = current_email() and m.role = 'region' and m.region_id = regions.id));
create policy divisions_select on public.divisions for select to authenticated using (is_tournament_member(tournament_id));
create policy divisions_write on public.divisions for all to authenticated using (is_office(tournament_id)) with check (is_office(tournament_id));

create policy universities_select on public.universities for select to authenticated using (is_any_office() or can_view_university(id));
create policy universities_write on public.universities for all to authenticated using (is_any_office()) with check (is_any_office());

create policy tu_select on public.tournament_universities for select to authenticated using (
  is_office(tournament_id)
  or exists (select 1 from memberships m where m.email = current_email() and m.tournament_id = tournament_universities.tournament_id
             and (m.university_id = tournament_universities.university_id or m.region_id = tournament_universities.region_id))
);
create policy tu_write on public.tournament_universities for all to authenticated using (is_office(tournament_id)) with check (is_office(tournament_id));

create policy memberships_select on public.memberships for select to authenticated using (email = current_email() or is_office(tournament_id));
create policy memberships_write on public.memberships for all to authenticated using (is_office(tournament_id)) with check (is_office(tournament_id));

-- 部員名簿：見られるのはその大学の関係者。編集はその年度の大学の担当者
create policy roster_select on public.roster_people for select to authenticated using (can_view_university(university_id));
create policy roster_insert on public.roster_people for insert to authenticated with check (can_edit_roster(university_id, academic_year));
create policy roster_update on public.roster_people for update to authenticated
  using (can_edit_roster(university_id, academic_year)) with check (can_edit_roster(university_id, academic_year));
-- 削除は、どの大会にもエントリーしていない人だけ（エントリー済みの人は「名簿から外す」= active=false）
create policy roster_delete on public.roster_people for delete to authenticated using (
  can_edit_roster(university_id, academic_year) and not exists (select 1 from entries e where e.person_id = roster_people.id)
);

create policy teams_select on public.teams for select to authenticated using (can_view_team_row(tournament_id, university_id, region_id));
create policy teams_insert on public.teams for insert to authenticated with check (
  is_office(tournament_id)
  or exists (select 1 from memberships m join tournaments t on t.id = m.tournament_id
             where m.email = current_email() and m.role = 'team'
               and m.tournament_id = teams.tournament_id and m.university_id = teams.university_id
               and now() <= t.entry_deadline)
);
create policy teams_update on public.teams for update to authenticated using (can_edit_team(id)) with check (can_edit_team(id));
create policy teams_delete on public.teams for delete to authenticated using (is_office(tournament_id));

create policy entries_select on public.entries for select to authenticated using (can_view_team(team_id));
create policy entries_insert on public.entries for insert to authenticated
  with check (can_edit_team(team_id) or (is_team_user(team_id) and late_add_open(team_id)));
create policy entries_update on public.entries for update to authenticated using (can_edit_team(team_id)) with check (can_edit_team(team_id));
create policy entries_delete on public.entries for delete to authenticated using (can_edit_team(team_id));

create policy uniforms_select on public.uniforms for select to authenticated using (can_view_team(team_id));
create policy uniforms_insert on public.uniforms for insert to authenticated with check (can_edit_team(team_id));
create policy uniforms_update on public.uniforms for update to authenticated using (can_edit_team(team_id)) with check (can_edit_team(team_id));
create policy uniforms_delete on public.uniforms for delete to authenticated using (can_edit_team(team_id));

create policy assets_select on public.team_assets for select to authenticated using (can_view_team(team_id));
create policy assets_insert on public.team_assets for insert to authenticated with check (can_edit_team(team_id));
create policy assets_update on public.team_assets for update to authenticated using (can_edit_team(team_id)) with check (can_edit_team(team_id));
create policy assets_delete on public.team_assets for delete to authenticated using (can_edit_team(team_id));

create policy comments_select on public.review_comments for select to authenticated using (can_view_team(team_id));
create policy audit_select on public.audit_logs for select to authenticated using (is_any_office());

-- 入金：見られるのはチームを見られる人。チームは自分の振込を報告できる（確認は関数 review_payment から）
create policy payments_select on public.payments for select to authenticated using (can_view_team(team_id));
create policy payments_insert on public.payments for insert to authenticated with check (is_team_user(team_id));
create policy payments_update on public.payments for update to authenticated using (is_team_user(team_id)) with check (is_team_user(team_id));

-- ---------------------------------------------------------------------
-- 5. 提出・承認・差し戻し・ロック解除（専用の関数）
-- ---------------------------------------------------------------------

-- チームが提出する。人数・背番号の重複・留学生の上限はここでも確認する
create function public.submit_team(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  tm teams;
  s jsonb;
  n_entry int; n_staff int; n_foreign int; n_foreign_bench int; n_bench_p int; n_bench_s int; n_short int; n_dup int; n_bad_num int;
  problems text[] := '{}';
begin
  select * into tm from teams where id = p_team for update;
  if tm.id is null or not is_team_user(p_team) then
    raise exception 'このチームを提出する権限がありません。';
  end if;
  if not team_is_editable(p_team) then
    raise exception '締切を過ぎているか、すでに提出済みのため提出できません。';
  end if;
  select settings -> 'limits' into s from tournaments where id = tm.tournament_id;

  select count(*) filter (where p.kind = 'player' and e.is_entry),
         count(*) filter (where p.kind = 'staff'),
         count(*) filter (where p.kind = 'player' and e.is_entry and p.foreign_status = 'foreign'),
         count(*) filter (where p.kind = 'player' and e.is_entry and p.foreign_status = 'foreign' and e.bench),
         count(*) filter (where p.kind = 'player' and e.is_entry and e.bench),
         count(*) filter (where p.kind = 'staff' and e.bench),
         count(*) filter (where p.kind = 'player' and e.is_entry and p.foreign_status = 'short_term'),
         count(*) filter (where p.kind = 'player' and e.is_entry
                          and (e.number is null or e.number < coalesce((s ->> 'numberMin')::int, 1) or e.number > coalesce((s ->> 'numberMax')::int, 99)))
    into n_entry, n_staff, n_foreign, n_foreign_bench, n_bench_p, n_bench_s, n_short, n_bad_num
    from entries e join roster_people p on p.id = e.person_id where e.team_id = p_team;
  select count(*) into n_dup from (
    select e.number from entries e join roster_people p on p.id = e.person_id
    where e.team_id = p_team and p.kind = 'player' and e.is_entry and e.number is not null
    group by e.number having count(*) > 1) d;

  -- 上限が 0 の項目は「制限なし」
  if n_entry = 0 or (coalesce((s ->> 'playerEntryMax')::int, 25) > 0 and n_entry > (s ->> 'playerEntryMax')::int) then problems := array_append(problems, 'エントリー選手の人数'); end if;
  if n_staff = 0 or (coalesce((s ->> 'staffMax')::int, 6) > 0 and n_staff > (s ->> 'staffMax')::int) then problems := array_append(problems, '役員の人数'); end if;
  if coalesce((s ->> 'foreignEntryMax')::int, 3) > 0 and n_foreign > (s ->> 'foreignEntryMax')::int then problems := array_append(problems, '留学生のエントリー人数'); end if;
  if coalesce((s ->> 'foreignGameEntryMax')::int, 2) > 0 and n_foreign_bench > (s ->> 'foreignGameEntryMax')::int then problems := array_append(problems, '留学生のベンチ登録人数'); end if;
  if coalesce((s ->> 'benchPlayerMax')::int, 16) > 0 and n_bench_p > (s ->> 'benchPlayerMax')::int then problems := array_append(problems, 'ベンチ登録の選手の人数'); end if;
  if coalesce((s ->> 'benchStaffMax')::int, 5) > 0 and n_bench_s > (s ->> 'benchStaffMax')::int then problems := array_append(problems, 'ベンチ登録の役員の人数'); end if;
  if n_short > 0 then problems := array_append(problems, '短期留学生のエントリー'); end if;
  if n_dup > 0 then problems := array_append(problems, '背番号の重複'); end if;
  if n_bad_num > 0 then problems := array_append(problems, '背番号の範囲'); end if;
  if array_length(problems, 1) > 0 then
    raise exception '提出できません。次の点を確認してください：%', array_to_string(problems, '、');
  end if;

  perform set_config('app.trusted', 'on', true);
  update teams set status = 'submitted', submitted_at = now() where id = p_team;
  perform set_config('app.trusted', '', true);
  insert into review_comments (team_id, author_email, author_role, action, body)
  values (p_team, current_email(), 'team', 'submit', '');
end
$$;

-- 確認：approve（承認）／return（差し戻し）／confirm（事務局確認）
--  2段階（全日本）：提出 →[地区学連が approve]→ 地区承認済 →[事務局が confirm]→ 事務局確認済
--  1段階（リーグ）：提出 →[主催者（事務局）が approve]→ 事務局確認済
create function public.review_team(p_team uuid, p_action text, p_comment text default '') returns void
language plpgsql security definer set search_path = public as $$
declare
  tm teams;
  flow text;
  office boolean;
  region boolean;
  new_status text;
begin
  select * into tm from teams where id = p_team for update;
  if tm.id is null then raise exception 'チームが見つかりません。'; end if;
  select review_flow into flow from tournaments where id = tm.tournament_id;
  office := is_office(tm.tournament_id);
  region := flow = 'two_step' and is_region_user(p_team);
  if not (office or region) then raise exception 'このチームを確認する権限がありません。'; end if;

  if p_action = 'approve' then
    if tm.status <> 'submitted' then raise exception '提出済みのチームだけ承認できます。'; end if;
    new_status := case when flow = 'one_step' then 'office_confirmed' else 'region_approved' end;
  elsif p_action = 'return' then
    if tm.status not in ('submitted', 'region_approved', 'office_confirmed') then
      raise exception '提出済みのチームだけ差し戻せます。';
    end if;
    if not office and tm.status <> 'submitted' then
      raise exception '地区承認後の差し戻しは事務局が行います。';
    end if;
    if coalesce(trim(p_comment), '') = '' then raise exception '差し戻しの理由を入力してください。'; end if;
    new_status := 'returned';
  elsif p_action = 'confirm' then
    if not office then raise exception '事務局確認は事務局だけが行えます。'; end if;
    if tm.status <> 'region_approved' then raise exception '地区承認済みのチームだけ確認できます。'; end if;
    new_status := 'office_confirmed';
  else
    raise exception '不明な操作です：%', p_action;
  end if;

  perform set_config('app.trusted', 'on', true);
  update teams set status = new_status where id = p_team;
  -- 締切後に差し戻した場合は、直せるように7日間ロックを解除する
  if new_status = 'returned' then
    update teams t set unlocked_until = greatest(coalesce(t.unlocked_until, now()), now() + interval '7 days')
      from tournaments tr where tr.id = t.tournament_id and t.id = p_team and now() > tr.entry_deadline;
  end if;
  perform set_config('app.trusted', '', true);

  insert into review_comments (team_id, author_email, author_role, action, body)
  values (p_team, current_email(), case when office then 'office' else 'region' end, p_action, coalesce(p_comment, ''));
end
$$;

-- 事務局：締切後のロックを一時的に解除する（p_until が null なら解除を取り消す）
create function public.unlock_team(p_team uuid, p_until timestamptz, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare tm teams;
begin
  select * into tm from teams where id = p_team;
  if tm.id is null or not is_office(tm.tournament_id) then raise exception '事務局だけが操作できます。'; end if;
  if p_until is not null and coalesce(trim(p_reason), '') = '' then raise exception '解除の理由を入力してください。'; end if;
  update teams set unlocked_until = p_until where id = p_team;
  insert into review_comments (team_id, author_email, author_role, action, body)
  values (p_team, current_email(), 'office', 'unlock',
          case when p_until is null then 'ロック解除を取り消し' else to_char(p_until at time zone 'Asia/Tokyo', 'YYYY-MM-DD HH24:MI') || ' までロック解除：' || p_reason end);
end
$$;

-- 申込書原本の郵送・到着の記録（チーム：郵送済にする／地区学連・事務局：到着確認）
create function public.set_paper_status(p_team uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare tm teams;
begin
  select * into tm from teams where id = p_team;
  if tm.id is null then raise exception 'チームが見つかりません。'; end if;
  if p_status not in ('not_sent', 'sent', 'received') then raise exception '不明な状態です：%', p_status; end if;
  if not (is_office(tm.tournament_id) or is_region_user(p_team)
          or (is_team_user(p_team) and p_status in ('not_sent', 'sent') and tm.paper_status <> 'received')) then
    raise exception 'この操作を行う権限がありません。';
  end if;
  perform set_config('app.trusted', 'on', true);
  update teams set paper_status = p_status where id = p_team;
  perform set_config('app.trusted', '', true);
end
$$;

-- 入金の確認：confirmed（入金確認済）／problem（要確認：メモ必須）／unpaid（未入金に戻す）
create function public.review_payment(p_team uuid, p_status text, p_amount_due int, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_review_payment(p_team) then raise exception '入金を確認する権限がありません。'; end if;
  if p_status not in ('confirmed', 'problem', 'unpaid', 'reported') then raise exception '不明な状態です：%', p_status; end if;
  if p_status = 'problem' and coalesce(trim(p_note), '') = '' then raise exception '要確認の理由（例：金額が1,000円不足）を入力してください。'; end if;
  perform set_config('app.trusted', 'on', true);
  insert into payments (team_id, status, amount_due, reviewer_note, reviewed_by, reviewed_at)
  values (p_team, p_status, p_amount_due, coalesce(p_note, ''), current_email(), now())
  on conflict (team_id) do update set status = excluded.status, amount_due = excluded.amount_due,
    reviewer_note = excluded.reviewer_note, reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at;
  perform set_config('app.trusted', '', true);
  insert into review_comments (team_id, author_email, author_role, action, body)
  values (p_team, current_email(), case when exists (select 1 from teams tm where tm.id = p_team and is_office(tm.tournament_id)) then 'office' else 'region' end,
          'note', case p_status when 'confirmed' then '入金を確認しました' when 'problem' then '入金に要確認：' || p_note when 'unpaid' then '入金の状態を未入金に戻しました' else '入金を確認中に戻しました' end);
end
$$;

-- 最初の事務局担当者を登録する（設定のときに使う。その大会に事務局が1人でもいれば使えない）
create function public.bootstrap_office(p_tournament uuid, p_email text, p_name text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from memberships where tournament_id = p_tournament and role = 'office') then
    raise exception 'すでに事務局担当者が登録されています。追加は管理画面から行ってください。';
  end if;
  insert into memberships (tournament_id, email, role, display_name) values (p_tournament, lower(trim(p_email)), 'office', p_name);
end
$$;

-- ---------------------------------------------------------------------
-- 6. 写真の保存場所（Storage）
--   チームの画像：team-files/{チームID}/{ファイル名}
--   部員の顔写真：team-files/{大学ID}/{ファイル名}
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('team-files', 'team-files', false, 20971520, array['image/jpeg', 'image/png', 'application/pdf'])
on conflict (id) do update set allowed_mime_types = excluded.allowed_mime_types;

create policy team_files_select on storage.objects for select to authenticated
  using (bucket_id = 'team-files' and can_view_file(name));
create policy team_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'team-files' and can_edit_file(name));
create policy team_files_update on storage.objects for update to authenticated
  using (bucket_id = 'team-files' and can_edit_file(name));
create policy team_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'team-files' and can_edit_file(name));

-- ---------------------------------------------------------------------
-- 6-2. 試合日程・試合ごとのメンバー・公開ページ（更新 002 と同じ内容）
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 6-3. 公式記録の入力と個人成績（更新 003 と同じ内容）
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 6-4. 確定した試合の公式記録の公開（更新 005 と同じ内容）
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 6-5. オープン参加（更新 006 と同じ内容）
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 7. 使う許可（ログインした人だけ。ログインしていない人には表を使わせない）
-- ---------------------------------------------------------------------

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;
alter default privileges in schema public grant execute on functions to authenticated;
revoke execute on function public.bootstrap_office(uuid, text, text) from public, anon, authenticated;
revoke all on all tables in schema public from anon;
grant usage on schema public to anon;
grant execute on function public.public_league(uuid) to anon, authenticated;
grant execute on function public.league_player_stats(uuid) to anon, authenticated;
grant execute on function public.public_scoresheet(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 8. セキュリティの強化（更新 007 と同じ内容。最後に実行する）
-- ---------------------------------------------------------------------
-- 1. 変更履歴（audit_logs）を画面側から読めないようにする
--    （個人情報の変更前後が入っているため。確認は Supabase の管理画面だけで行う）
-- 2. 地区学連が自分の地区を変更するとき、振込口座以外は変えられないようにする
-- 3. ログインしていない人（anon）が呼べる関数を、公開ページ用の3つだけにする
-- データは消えません。何度実行しても問題ありません。
-- =====================================================================

-- 1. 変更履歴：画面側（API）からは誰も読めない（RLS が有効で、許可の決まりがないため）
drop policy if exists audit_select on public.audit_logs;
revoke all on public.audit_logs from anon, authenticated;

-- 2. 地区学連：振込口座（bank_account）以外の項目は変えられない
create or replace function public.regions_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if is_office(old.tournament_id) then return new; end if;
  if new.id is distinct from old.id or new.tournament_id is distinct from old.tournament_id or new.code is distinct from old.code
     or new.name is distinct from old.name or new.sort_order is distinct from old.sort_order then
    raise exception '地区学連が変更できるのは振込口座だけです。';
  end if;
  return new;
end
$$;
drop trigger if exists regions_before_update on public.regions;
create trigger regions_before_update before update on public.regions for each row execute function public.regions_before_update();

-- 3. 関数を呼べる人：ログインした人だけ。ログインしていない人は公開ページ用の3つだけ
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.bootstrap_office(uuid, text, text) from public, anon, authenticated;
grant execute on function public.public_league(uuid), public.public_scoresheet(uuid), public.league_player_stats(uuid) to anon;
-- これから作る関数も、最初は anon から呼べないようにする
alter default privileges in schema public revoke execute on functions from public, anon;
