-- =====================================================================
-- 更新 007：セキュリティの強化（2026年11月30日）
--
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
