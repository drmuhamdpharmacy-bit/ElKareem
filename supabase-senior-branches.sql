-- ═════════════════════════════════════════════════════════════════
--  صيدليات الكريم — supervisors who work in more than one branch
--  A supervisor listed in the staff list of another branch can switch the app to that branch
--  (tasks, attendance, requests …). Everything a supervisor may see follows the account branch,
--  so switching moves the account branch to the chosen one; switching back works the same way.
--  Only branches where the supervisor is on the staff list are allowed.
--  Run once in the Supabase SQL Editor (needs supabase-multibranch.sql).
-- ═════════════════════════════════════════════════════════════════

create or replace function public.senior_set_branch(p_branch text) returns void
 language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.role is distinct from 'senior' or me.emp_id is null then raise exception 'not_allowed'; end if;
  if p_branch is null or p_branch = me.branch then return; end if;
  if not (p_branch = any(public._emp_branches(me.emp_id, me.branch))) then raise exception 'wrong_branch'; end if;
  update public.profiles set branch = p_branch where id = me.id;
end $$;

revoke all on function public.senior_set_branch(text) from public, anon;
grant execute on function public.senior_set_branch(text) to authenticated;

select 'تم ✓ — المشرف يقدر يبدّل بين فروعه' as result;
