-- ════════════════════════════════════════════════════════════════════
--  صيدليات الكريم — منع تسجيل الحضور مرتين + ضبط التسجيل اليدوي
--  Supabase → SQL Editor → paste all → Run. Safe to run more than once.
--  Does NOT change or delete any attendance record that already exists: it only checks NEW rows.
--
--  1) Double QR scans: two emp_check calls for the same employee ran at the same moment (27 ms apart),
--     both did the «last scan > 60 seconds ago» check before either had saved, and both saved.
--     Now every new row in «checkins» first takes a lock for that employee (so two calls for the same
--     employee run one after the other), then refuses a row of the same kind (in/out) within 60 seconds
--     of another → 'too_soon' (the app already shows «تم تسجيلك بالفعل منذ أقل من دقيقة ✓»).
--     The whole call is cancelled, including an automatic check-out it may have written.
--  2) Manual entries («إضافة تسجيل يدوي», source = 'manual'):
--     • a check-in when the employee already has an open check-in (within 16 hours),
--       or just before a later check-in with no check-out between them        → 'already_in:<time>'
--     • a check-out with no open check-in before it                               → 'no_open_in'
--     • a check-out when that check-in already has a check-out after it           → 'already_out'
--  QR check-ins keep their own rules in emp_check (unchanged).
-- ════════════════════════════════════════════════════════════════════
create or replace function public._checkin_guard() returns trigger
 language plpgsql security definer set search_path to 'public' as $$
declare prev record; nxt record;
begin
  if new.emp_id is null or new.at is null then return new; end if;
  -- one at a time per employee; released when the saving transaction ends
  perform pg_advisory_xact_lock(hashtextextended('ek_checkin:' || new.emp_id, 0));

  if exists (select 1 from public.checkins c
              where c.emp_id = new.emp_id and c.kind = new.kind
                and c.at > new.at - interval '60 seconds' and c.at < new.at + interval '60 seconds') then
    raise exception 'too_soon';
  end if;

  if new.source = 'manual' then
    select c.kind, c.at into prev from public.checkins c where c.emp_id = new.emp_id and c.at < new.at order by c.at desc, c.id desc limit 1;
    select c.kind, c.at into nxt  from public.checkins c where c.emp_id = new.emp_id and c.at > new.at order by c.at, c.id limit 1;
    if new.kind = 'in' and prev.kind = 'in' and prev.at > new.at - interval '16 hours' then
      raise exception 'already_in:%', to_char(prev.at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI');
    end if;
    -- a check-in placed just before another check-in (no check-out between them)
    if new.kind = 'in' and nxt.kind = 'in' and nxt.at < new.at + interval '16 hours' then
      raise exception 'already_in:%', to_char(nxt.at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI');
    end if;
    if new.kind = 'out' then
      if prev.kind is distinct from 'in' or prev.at <= new.at - interval '16 hours' then raise exception 'no_open_in'; end if;
      if nxt.kind = 'out' and nxt.at < prev.at + interval '16 hours' then raise exception 'already_out'; end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function public._checkin_guard() from public, anon, authenticated;

drop trigger if exists checkins_guard on public.checkins;
create trigger checkins_guard before insert on public.checkins
  for each row execute function public._checkin_guard();

-- ---------------------------------------------------------------- checks (read only — nothing is changed)
-- c) the guard is installed
select 'installed' as check, tgname from pg_trigger where tgname = 'checkins_guard';
-- a) which sources exist (the manual rules above apply to 'manual')
select 'sources' as check, coalesce(source, '(none)') as source, count(*) as rows from public.checkins group by source order by 3 desc;
-- b) existing pairs of the same employee and kind less than 60 seconds apart (left as they are)
select 'existing doubles (kept)' as check, a.emp_name, a.kind, a.at as first_at, b.at as second_at,
       round(extract(epoch from b.at - a.at) * 1000) as ms_apart, a.source as first_source, b.source as second_source,
       a.dist_m as first_dist_m, b.dist_m as second_dist_m, a.id as first_id, b.id as second_id
  from public.checkins a join public.checkins b
    on b.emp_id = a.emp_id and b.kind = a.kind and b.id > a.id and b.at >= a.at and b.at < a.at + interval '60 seconds'
 where a.at > now() - interval '60 days'
 order by a.at desc;

-- ════════════════════════════════════════════════════════════════════
--  3) Hours adjustment (owners only): «⏱️ تعديل ساعات» adds or removes hours for one employee in one month,
--     with a reason (monthly_data → <month>.hoursAdj). It does not touch check-ins.
--     Only an owner can add, change or delete these; a save by anyone else keeps what was there.
-- ════════════════════════════════════════════════════════════════════
create or replace function public._hours_adj_guard() returns trigger
 language plpgsql security definer set search_path to 'public' as $$
declare k text; nv jsonb; ov jsonb;
begin
  if auth.uid() is null or exists (select 1 from public.profiles where id = auth.uid() and role = 'owner') then return new; end if;
  if jsonb_typeof(new.data) <> 'object' then return new; end if;
  for k in select jsonb_object_keys(new.data) loop
    if jsonb_typeof(new.data -> k) <> 'object' then continue; end if;
    nv := new.data -> k -> 'hoursAdj';
    ov := case when tg_op = 'UPDATE' and jsonb_typeof(old.data) = 'object' and jsonb_typeof(old.data -> k) = 'object' then old.data -> k -> 'hoursAdj' end;
    if nv is distinct from ov then
      new.data := case when ov is null then jsonb_set(new.data, array[k], (new.data -> k) - 'hoursAdj')
                       else jsonb_set(new.data, array[k, 'hoursAdj'], ov) end;
    end if;
  end loop;
  -- a month the old row had adjustments in but the new row dropped entirely
  if tg_op = 'UPDATE' and jsonb_typeof(old.data) = 'object' then
    for k in select jsonb_object_keys(old.data) loop
      if jsonb_typeof(old.data -> k) = 'object' and (old.data -> k) ? 'hoursAdj' and not (new.data ? k) then
        new.data := new.data || jsonb_build_object(k, jsonb_build_object('hoursAdj', old.data -> k -> 'hoursAdj'));
      end if;
    end loop;
  end if;
  return new;
end $$;
revoke all on function public._hours_adj_guard() from public, anon, authenticated;

drop trigger if exists app_store_hours_adj_guard on public.app_store;
create trigger app_store_hours_adj_guard before insert or update on public.app_store
  for each row when (new.id like '%/monthly_data') execute function public._hours_adj_guard();

select 'installed' as check, tgname from pg_trigger where tgname = 'app_store_hours_adj_guard';
