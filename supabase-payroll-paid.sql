-- ════════════════════════════════════════════════════════════════════
--  صيدليات الكريم — 💵 مين قبض ومين لسه (كشف الرواتب)
--  Supabase → SQL Editor → paste all → Run. Safe to run more than once.
--
--  One row per employee per branch per pay month when the owner marks the salary as paid:
--  the amount paid, how (cash / transfer / wallet…), when, and by whom.
--  OWNERS ONLY: supervisors and employees can't read or write it (amounts are salaries).
-- ════════════════════════════════════════════════════════════════════
create table if not exists public.payroll_payments (
  branch     text not null,
  mk         text not null,                 -- pay month key as in the app, e.g. '2026-10'
  emp_id     text not null,
  amount     numeric(12,2) not null check (amount >= 0),
  method     text not null default 'كاش',
  paid_on    date not null default ((now() at time zone 'Africa/Cairo')::date),
  note       text,
  paid_by    text,
  updated_at timestamptz not null default now(),
  primary key (branch, mk, emp_id)
);

create or replace function public._pay_owner() returns boolean
 language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'owner')
$$;
revoke all on function public._pay_owner() from public, anon;
grant execute on function public._pay_owner() to authenticated;

alter table public.payroll_payments enable row level security;
drop policy if exists payroll_payments_owner on public.payroll_payments;
create policy payroll_payments_owner on public.payroll_payments
  for all to authenticated using (public._pay_owner()) with check (public._pay_owner());
revoke all on public.payroll_payments from public, anon;
grant select, insert, update, delete on public.payroll_payments to authenticated;

select 'payroll payments ready' as status;
