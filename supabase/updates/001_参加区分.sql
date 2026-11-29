-- =====================================================================
-- 更新 001：参加大学の「参加区分（男子のみ・女子のみ・男女両方）」を追加（2026年12月）
--
-- すでに schema.sql で作ったデータベースに、データを消さずに追加します。
-- Supabase の SQL Editor に全文を貼り付けて「Run」。何度実行しても問題ありません。
-- （新しく作り直す場合は schema.sql に含まれているので、これは不要です）
-- =====================================================================

alter table public.tournament_universities add column if not exists men boolean not null default true;
alter table public.tournament_universities add column if not exists women boolean not null default true;

-- すでに登録済みのリーグの大学は、部が入っている区分だけを「参加」にする
update public.tournament_universities tu
   set men = (tu.men_division_id is not null), women = (tu.women_division_id is not null)
  from public.tournaments t
 where t.id = tu.tournament_id and t.kind = 'league'
   and (tu.men_division_id is not null or tu.women_division_id is not null);

alter table public.tournament_universities drop constraint if exists tournament_universities_participation_check;
alter table public.tournament_universities add constraint tournament_universities_participation_check check (men or women);

create or replace function public.teams_before_insert() returns trigger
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
