-- ════════════════════════════════════════════════════════════════════
--  صيدليات الكريم — gross / net profit: OWNERS ONLY
--  Supabase → SQL Editor → paste all → Run. Safe to run more than once.
--
--  Until now «إجمالي الربح / صافي الربح» of «الإدخال الشهري» were saved inside '<branch>/monthly_data',
--  which supervisors also read (hours, sales …). This moves them to their own table that only owners
--  can read or write, and makes sure they never go back into monthly_data:
--    • owner_month_figures (branch, mk = 'YYYY-M' as in the app, gp, np) — owners only (row level security)
--    • the numbers already saved are moved there, then removed from monthly_data
--    • a trigger removes gp / np from monthly_data on every save (an owner's older app copy that still
--      sends them has them moved to owner_month_figures first)
--  When «المالية» has the month, the app takes the numbers from there automatically; this table only
--  keeps what an owner typed by hand for months the finance books do not have.
-- ════════════════════════════════════════════════════════════════════
create table if not exists public.owner_month_figures (
  branch     text not null,
  mk         text not null,
  gp         numeric,
  np         numeric,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (branch, mk)
);

create or replace function public._figures_owner() returns boolean
 language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'owner')
$$;
revoke all on function public._figures_owner() from public, anon;
grant execute on function public._figures_owner() to authenticated;

alter table public.owner_month_figures enable row level security;
drop policy if exists owner_month_figures_owner on public.owner_month_figures;
create policy owner_month_figures_owner on public.owner_month_figures for all to authenticated
  using (public._figures_owner()) with check (public._figures_owner());
revoke all on public.owner_month_figures from public, anon, authenticated;
grant select, insert, update, delete on public.owner_month_figures to authenticated;

-- ---------------------------------------------------------------- keep gp / np out of monthly_data
create or replace function public._profit_guard() returns trigger
 language plpgsql security definer set search_path to 'public' as $$
declare k text; is_owner boolean := public._figures_owner(); v jsonb;
begin
  if jsonb_typeof(new.data) <> 'object' then return new; end if;
  for k in select jsonb_object_keys(new.data) loop
    v := new.data -> k;
    if jsonb_typeof(v) <> 'object' or not (v ? 'gp' or v ? 'np') then continue; end if;
    if is_owner and (coalesce((v ->> 'gp')::numeric, 0) <> 0 or coalesce((v ->> 'np')::numeric, 0) <> 0) then
      insert into public.owner_month_figures (branch, mk, gp, np)
      values (split_part(new.id, '/', 1), k, nullif(v ->> 'gp', '')::numeric, nullif(v ->> 'np', '')::numeric)
      on conflict (branch, mk) do update set gp = excluded.gp, np = excluded.np, updated_at = now(), updated_by = auth.uid();
    end if;
    new.data := jsonb_set(new.data, array[k], v - 'gp' - 'np');
  end loop;
  return new;
end $$;
revoke all on function public._profit_guard() from public, anon, authenticated;

drop trigger if exists app_store_profit_guard on public.app_store;
create trigger app_store_profit_guard before insert or update on public.app_store
  for each row when (new.id like '%/monthly_data') execute function public._profit_guard();

-- ---------------------------------------------------------------- move what is already saved
insert into public.owner_month_figures (branch, mk, gp, np)
select split_part(s.id, '/', 1), m.key, nullif(m.value ->> 'gp', '')::numeric, nullif(m.value ->> 'np', '')::numeric
  from public.app_store s, jsonb_each(case when jsonb_typeof(s.data) = 'object' then s.data else '{}'::jsonb end) m
 where s.id like '%/monthly_data' and jsonb_typeof(m.value) = 'object'
   and (coalesce(nullif(m.value ->> 'gp', '')::numeric, 0) <> 0 or coalesce(nullif(m.value ->> 'np', '')::numeric, 0) <> 0)
on conflict (branch, mk) do nothing;

update public.app_store set data = data
 where id like '%/monthly_data' and (data::text like '%"gp"%' or data::text like '%"np"%');

select 'owner_month_figures' as t, count(*) as months_saved from public.owner_month_figures;
