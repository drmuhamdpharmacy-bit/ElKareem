-- ════════════════════════════════════════════════════════════════════
--  صيدليات الكريم — owner-only decisions
--   1) KPI parts set by hand (below)
--   2) a supervisor's own requests (day off / late permission) are decided by an owner only
--  Supabase → SQL Editor → paste all → Run. Safe to run more than once.
--
--  The owner can set the mark of one KPI part for one employee and month («⭐ محرك KPI» → 🔍 تفاصيل).
--  It is saved in '<branch>/monthly_data' → { "<month>": { "kpiEdit": { "<emp>": { "<part>": {score, note, by, at} } } } }.
--  Supervisors also save monthly_data (hours, sales …), so this trigger keeps kpiEdit exactly as it was
--  whenever someone who is not an owner saves: they can neither add, change nor remove a hand-set mark.
-- ════════════════════════════════════════════════════════════════════
create or replace function public._kpi_edit_guard() returns trigger
 language plpgsql security definer set search_path to 'public' as $$
declare k text; me public.profiles; old_months jsonb := case when tg_op = 'UPDATE' and jsonb_typeof(old.data) = 'object' then old.data else '{}'::jsonb end;
begin
  if jsonb_typeof(new.data) <> 'object' then return new; end if;
  select * into me from public.profiles where id = auth.uid();
  if me.role = 'owner' then return new; end if;
  for k in select jsonb_object_keys(new.data) loop
    if jsonb_typeof(new.data -> k) <> 'object' then continue; end if;
    -- a supervisor cannot excuse his own lateness: his entry in lateExcuse stays as it was
    if me.emp_id is not null and (coalesce(new.data -> k -> 'lateExcuse' -> me.emp_id, 'null') is distinct from coalesce(old_months -> k -> 'lateExcuse' -> me.emp_id, 'null')) then
      if old_months -> k -> 'lateExcuse' ? me.emp_id then
        new.data := jsonb_set(new.data, array[k, 'lateExcuse'], coalesce(new.data -> k -> 'lateExcuse', '{}'::jsonb) || jsonb_build_object(me.emp_id, old_months -> k -> 'lateExcuse' -> me.emp_id));
      elsif new.data -> k ? 'lateExcuse' then
        new.data := jsonb_set(new.data, array[k, 'lateExcuse'], (new.data -> k -> 'lateExcuse') - me.emp_id);
      end if;
    end if;
    if old_months -> k ? 'kpiEdit' then
      new.data := jsonb_set(new.data, array[k, 'kpiEdit'], old_months -> k -> 'kpiEdit');
    elsif new.data -> k ? 'kpiEdit' then
      new.data := jsonb_set(new.data, array[k], (new.data -> k) - 'kpiEdit');
    end if;
  end loop;
  return new;
end $$;
revoke all on function public._kpi_edit_guard() from public, anon, authenticated;

drop trigger if exists app_store_kpi_edit on public.app_store;
create trigger app_store_kpi_edit before insert or update on public.app_store
  for each row when (new.id like '%/monthly_data') execute function public._kpi_edit_guard();

-- ---------------------------------------------------------------- 2) a supervisor's own requests → owner only
create or replace function public._leave_owner_guard() returns trigger
 language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles;
begin
  if new.status is not distinct from old.status then return new; end if;
  select * into me from public.profiles where id = auth.uid();
  if me.id is null or me.role = 'owner' then return new; end if;
  -- the request is from a supervisor (or the one deciding is deciding his own request)
  if new.emp_id = me.emp_id or exists (select 1 from public.profiles p where p.emp_id = new.emp_id and p.role in ('senior', 'owner')) then
    raise exception 'owner_only';
  end if;
  return new;
end $$;
revoke all on function public._leave_owner_guard() from public, anon, authenticated;
drop trigger if exists leave_owner_guard on public.leave_requests;
create trigger leave_owner_guard before update on public.leave_requests
  for each row execute function public._leave_owner_guard();
