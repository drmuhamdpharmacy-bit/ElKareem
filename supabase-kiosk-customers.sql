-- ════════════════════════════════════════════════════════════════════
--  صيدليات الكريم — «شاشة الحضور» can serve customers
--  Supabase → SQL Editor → paste all → Run. Safe to run more than once.
--  Needs (run them first): supabase-crm-setup.sql, supabase-customers.sql, supabase-cust-stamps.sql,
--  supabase-cust-health.sql. If you run one of those again later, run THIS file again after it
--  (it replaces their «who is signed in» helpers).
--
--  The branch's attendance-screen account is shared, so before any customer work the screen asks
--  «مين بيسجّل؟» and only lists employees who are checked in at that branch RIGHT NOW. Everything
--  done from the screen (follow-ups, orders, stamps, coupons, health view) is then saved under that
--  employee (their KPI), with «(📺 شاشة الحضور)» after the name in the logs. As soon as that
--  employee checks out, the screen can do nothing until another checked-in employee is picked.
--  The screen gets an employee's rights only — never a supervisor's or owner's.
-- ════════════════════════════════════════════════════════════════════

-- who is using each attendance-screen account now
create table if not exists public.kiosk_actor (
  user_id  uuid primary key,
  emp_id   text not null,
  emp_name text,
  set_at   timestamptz not null default now()
);
alter table public.kiosk_actor enable row level security;
revoke all on public.kiosk_actor from public, anon, authenticated;

-- employees whose last scan (any branch) is a check-in at this branch in the last 16 hours
create or replace function public._kiosk_present(p_branch text)
 returns table (emp_id text, emp_name text, since timestamptz) language sql stable security definer set search_path to 'public' as $$
  select l.emp_id, l.emp_name, l.at from (
    select distinct on (c.emp_id) c.emp_id, c.emp_name, c.kind, c.branch, c.at
      from public.checkins c where c.emp_id is not null and c.at > now() - interval '16 hours'
     order by c.emp_id, c.at desc) l
   where l.kind = 'in' and l.branch = p_branch $$;

-- the signed-in user; for an attendance-screen account: the picked employee (still checked in), with
-- an employee's rights. null = nobody (a screen with no one picked, or not signed in).
create or replace function public._kiosk_me() returns public.profiles
 language plpgsql stable security definer set search_path to 'public' as $$
declare p public.profiles; k public.kiosk_actor; v_name text;
begin
  select * into p from public.profiles where id = auth.uid();
  if p.id is null or p.role is distinct from 'kiosk' then return p; end if;
  select * into k from public.kiosk_actor where user_id = p.id;
  if k.user_id is null then return null; end if;
  select pr.emp_name into v_name from public._kiosk_present(p.branch) pr where pr.emp_id = k.emp_id;
  if not found then return null; end if;
  p.role := 'employee'; p.emp_id := k.emp_id;
  p.name := coalesce(nullif(k.emp_name, ''), v_name, k.emp_id) || ' (📺 شاشة الحضور)';
  return p;
end $$;

-- ---------------------------------------------------------------- the screen's own functions
create or replace function public.kiosk_present() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare p public.profiles;
begin
  select * into p from public.profiles where id = auth.uid();
  if p.role is distinct from 'kiosk' then raise exception 'not_allowed'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('emp_id', pr.emp_id, 'name', pr.emp_name, 'since', pr.since) order by pr.emp_name), '[]'::jsonb)
            from public._kiosk_present(p.branch) pr);
end $$;

create or replace function public.kiosk_set_actor(p_emp text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare p public.profiles; v_name text;
begin
  select * into p from public.profiles where id = auth.uid();
  if p.role is distinct from 'kiosk' then raise exception 'not_allowed'; end if;
  if p_emp is null then delete from public.kiosk_actor where user_id = p.id; return null; end if;
  select pr.emp_name into v_name from public._kiosk_present(p.branch) pr where pr.emp_id = p_emp;
  if not found then raise exception 'kiosk_not_present'; end if;
  insert into public.kiosk_actor (user_id, emp_id, emp_name, set_at) values (p.id, p_emp, v_name, now())
  on conflict (user_id) do update set emp_id = excluded.emp_id, emp_name = excluded.emp_name, set_at = now();
  return jsonb_build_object('emp_id', p_emp, 'name', v_name);
end $$;

-- ---------------------------------------------------------------- «who is signed in» helpers (replaced)
-- CRM (supabase-crm-setup.sql)
create or replace function crm_me_role() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((public._kiosk_me()).role, (select role from profiles where id = auth.uid())) $$;
create or replace function crm_me_emp() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(m.emp_id, case when m.role = 'owner' then 'OWN-' || left(replace(m.id::text, '-', ''), 8) end)
    from (select (public._kiosk_me()).*) m where m.id is not null $$;
create or replace function crm_me_name() returns text
language sql stable security definer set search_path = public as $$
  select (public._kiosk_me()).name $$;
create or replace function crm_me_branch() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((public._kiosk_me()).branch, (select branch from profiles where id = auth.uid())) $$;

-- customer app, stamps, health (supabase-customers.sql)
create or replace function public._cust_staff() returns public.profiles
 language plpgsql stable security definer set search_path to 'public' as $$
declare p public.profiles := public._kiosk_me();
begin
  if p.id is null or p.role not in ('owner', 'senior', 'employee') then raise exception 'not_allowed'; end if;
  return p;
end $$;

-- ---------------------------------------------------------------- permissions
revoke all on function public._kiosk_present(text) from public, anon, authenticated;
revoke all on function public._kiosk_me() from public, anon, authenticated;
revoke all on function public.kiosk_present() from public, anon;
revoke all on function public.kiosk_set_actor(text) from public, anon;
grant execute on function public.kiosk_present() to authenticated;
grant execute on function public.kiosk_set_actor(text) to authenticated;

select 'تم ✓ — شاشة الحضور تقدر تخدم العملاء (بعد اختيار موظف حاضر)' as result;
