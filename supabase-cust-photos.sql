-- ════════════════════════════════════════════════════════════════════
--  صيدليات الكريم — صور العملاء: المساحة، الحذف التلقائي، والتحميل
--  Supabase → SQL Editor → paste all → Run. Safe to run more than once.
--  Needs (run them first): supabase-customers.sql, supabase-cust-stamps.sql, supabase-notifications.sql.
--
--  Customers' photos (prescriptions, receipts for stamps) are the only big thing in the database.
--  ONLY THE PHOTO is ever removed — the customer, the order / receipt, its text, status and stamps stay.
--    • the owner chooses how long a photo is kept after the order / receipt is finished (default 30 days)
--    • «don't delete a photo before it was downloaded» (default ON): nothing is deleted until the owner
--      downloads it (a ZIP with every photo + an Excel sheet of the data, from «⚙️ صفحة العملاء»)
--    • orders still open and receipts still waiting for review are never touched
--    • owners get a notification when photos wait to be downloaded, and when the space gets full
-- ════════════════════════════════════════════════════════════════════

alter table public.cust_orders   add column if not exists photo_exported_at timestamptz;
alter table public.cust_orders   add column if not exists photo_deleted_at  timestamptz;
alter table public.cust_receipts add column if not exists photo_exported_at timestamptz;
alter table public.cust_receipts add column if not exists photo_deleted_at  timestamptz;

create table if not exists public.cust_photo_settings (
  id            int primary key default 1 check (id = 1),
  keep_days     int not null default 30 check (keep_days between 7 and 3650),
  only_exported boolean not null default true,
  updated_at    timestamptz not null default now(),
  updated_by    text
);
insert into public.cust_photo_settings (id) values (1) on conflict (id) do nothing;
alter table public.cust_photo_settings enable row level security;
revoke all on public.cust_photo_settings from public, anon, authenticated;

-- every customer photo, one row each (no image): kind 'order' | 'receipt'
-- «finished» = when the photo is no longer needed for work: order done / cancelled, receipt decided
create or replace view public._cust_photos as
  select 'order'::text kind, o.id, o.branch, o.account_id, o.created_at,
         case when o.status in ('done', 'cancelled') then coalesce(o.done_at, o.created_at) end finished_at,
         o.status, o.kind detail_kind, o.details, null::text receipt_no, null::numeric amount,
         o.image is not null has_photo, coalesce(octet_length(o.image), 0) bytes, o.photo_exported_at, o.photo_deleted_at
    from public.cust_orders o
  union all
  select 'receipt', r.id, r.branch, r.account_id, r.created_at,
         case when r.status <> 'pending' then coalesce(r.removed_at, r.decided_at, r.created_at) end,
         r.status, null, r.note, r.receipt_no, r.amount,
         r.image is not null, coalesce(octet_length(r.image), 0), r.photo_exported_at, r.photo_deleted_at
    from public.cust_receipts r;
revoke all on public._cust_photos from public, anon, authenticated;

create or replace function public._cust_photo_owner() returns public.profiles
 language plpgsql stable security definer set search_path to 'public' as $$
declare p public.profiles;
begin
  select * into p from public.profiles where id = auth.uid();
  if p.role is distinct from 'owner' then raise exception 'owner_only'; end if;
  return p;
end $$;

-- ---------------------------------------------------------------- daily: delete photos that are due, warn owners
create or replace function public._cust_photo_tick() returns void language plpgsql security definer set search_path to 'public' as $$
declare s public.cust_photo_settings; n_wait int; mb_wait numeric; v_db numeric; v_day text := (now() at time zone 'Africa/Cairo')::date::text;
begin
  select * into s from public.cust_photo_settings where id = 1;
  update public.cust_orders o set image = null, photo_deleted_at = now()
   where o.image is not null and o.status in ('done', 'cancelled') and coalesce(o.done_at, o.created_at) < now() - make_interval(days => s.keep_days)
     and (not s.only_exported or o.photo_exported_at is not null);
  update public.cust_receipts r set image = null, photo_deleted_at = now()
   where r.image is not null and r.status <> 'pending' and coalesce(r.removed_at, r.decided_at, r.created_at) < now() - make_interval(days => s.keep_days)
     and (not s.only_exported or r.photo_exported_at is not null);
  -- photos that would be deleted but wait to be downloaded first: tell the owners once a week
  if s.only_exported and extract(dow from now() at time zone 'Africa/Cairo') = 6 then
    select count(*), round(sum(bytes) / 1048576.0, 1) into n_wait, mb_wait from public._cust_photos
     where has_photo and photo_exported_at is null and finished_at < now() - make_interval(days => s.keep_days);
    if n_wait > 0 then
      perform public._notify_user(p.id, p.emp_id, p.branch, 'cust_photos', '📥 صور عملاء مستنية تتحمّل',
        n_wait || ' صورة (' || mb_wait || ' MB) عدّت مدة الحفظ ومش هتتمسح غير لما تحمّلها — من «طلبات العملاء» ← «💾 صور العملاء والمساحة»',
        '?p=cust_orders', 'cust_photos_wait:' || v_day)
        from public.profiles p where p.role = 'owner';
    end if;
  end if;
  -- the free plan's database is 500 MB: warn at 350 MB and again at 450 MB (once a day at most)
  v_db := pg_database_size(current_database()) / 1048576.0;
  if v_db > 350 then
    perform public._notify_user(p.id, p.emp_id, p.branch, 'cust_photos', '⚠️ مساحة قاعدة البيانات قربت تخلص',
      'المستخدم ' || round(v_db) || ' MB من 500 MB (الخطة المجانية) — حمّل صور العملاء وخلّي الحذف التلقائي شغال',
      '?p=cust_orders', 'db_space:' || case when v_db > 450 then '450:' else '350:' end || v_day)
      from public.profiles p where p.role = 'owner';
  end if;
end $$;
revoke all on function public._cust_photo_tick() from public, anon, authenticated;

-- ---------------------------------------------------------------- owner: space + settings
create or replace function public.owner_cust_photos_info() returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._cust_photo_owner(); s public.cust_photo_settings;
begin
  select * into s from public.cust_photo_settings where id = 1;
  return (select jsonb_build_object(
    'db_bytes', pg_database_size(current_database()), 'db_limit', 500 * 1048576,
    'keep_days', s.keep_days, 'only_exported', s.only_exported,
    'photos', count(*) filter (where has_photo), 'photo_bytes', coalesce(sum(bytes), 0),
    'orders', count(*) filter (where has_photo and kind = 'order'), 'receipts', count(*) filter (where has_photo and kind = 'receipt'),
    'not_exported', count(*) filter (where has_photo and photo_exported_at is null),
    'not_exported_bytes', coalesce(sum(bytes) filter (where photo_exported_at is null), 0),
    'waiting', count(*) filter (where has_photo and photo_exported_at is null and finished_at < now() - make_interval(days => s.keep_days)),
    'next_week', count(*) filter (where has_photo and finished_at < now() - make_interval(days => s.keep_days - 7)
                                    and (not s.only_exported or photo_exported_at is not null)),
    'deleted', count(*) filter (where photo_deleted_at is not null),
    'oldest', min(created_at) filter (where has_photo),
    'last_30_bytes', coalesce(sum(bytes) filter (where created_at > now() - interval '30 days'), 0))
    from public._cust_photos);
end $$;

create or replace function public.owner_cust_photos_settings(p_keep_days int, p_only_exported boolean) returns void
 language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._cust_photo_owner();
begin
  if p_keep_days is null or p_keep_days not between 7 and 3650 then raise exception 'bad_days'; end if;
  update public.cust_photo_settings set keep_days = p_keep_days, only_exported = coalesce(p_only_exported, true),
         updated_at = now(), updated_by = me.name where id = 1;
end $$;

-- ---------------------------------------------------------------- owner: download
-- the photos to download (data only, no image): between two days, or only those never downloaded
create or replace function public.owner_cust_photos_list(p_from date default null, p_to date default null, p_new_only boolean default true)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._cust_photo_owner();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'id', x.id, 'branch', x.branch, 'created_at', x.created_at,
            'status', x.status, 'detail_kind', x.detail_kind, 'details', x.details, 'receipt_no', x.receipt_no, 'amount', x.amount,
            'bytes', x.bytes, 'exported_at', x.photo_exported_at, 'name', a.name, 'phone', a.phone) order by x.created_at, x.kind, x.id), '[]'::jsonb)
    from public._cust_photos x left join public.cust_accounts a on a.id = x.account_id
   where x.has_photo and (not coalesce(p_new_only, true) or x.photo_exported_at is null)
     and (p_from is null or (x.created_at at time zone 'Africa/Cairo')::date >= p_from)
     and (p_to is null or (x.created_at at time zone 'Africa/Cairo')::date <= p_to));
end $$;

-- the photos themselves, a few at a time
create or replace function public.owner_cust_photos_get(p_kind text, p_ids bigint[]) returns jsonb
 language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._cust_photo_owner();
begin
  if cardinality(p_ids) > 50 then raise exception 'too_many'; end if;
  if p_kind = 'order' then
    return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'image', image)), '[]'::jsonb) from public.cust_orders where id = any(p_ids) and image is not null);
  elsif p_kind = 'receipt' then
    return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'image', image)), '[]'::jsonb) from public.cust_receipts where id = any(p_ids) and image is not null);
  end if;
  raise exception 'bad_kind';
end $$;

-- after the ZIP was saved: these photos may now be deleted when their time comes
create or replace function public.owner_cust_photos_mark(p_kind text, p_ids bigint[]) returns int
 language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._cust_photo_owner(); n int;
begin
  if p_kind = 'order' then update public.cust_orders set photo_exported_at = now() where id = any(p_ids) and image is not null;
  elsif p_kind = 'receipt' then update public.cust_receipts set photo_exported_at = now() where id = any(p_ids) and image is not null;
  else raise exception 'bad_kind'; end if;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------- permissions + schedule
revoke all on function public._cust_photo_owner() from public, anon, authenticated;
do $$ declare fn text; begin
  for fn in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('owner_cust_photos_info', 'owner_cust_photos_settings', 'owner_cust_photos_list',
                                                         'owner_cust_photos_get', 'owner_cust_photos_mark') loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end $$;

-- every day at 03:10 Cairo time (01:10 UTC; 00:10 UTC in summer time — still the night)
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'elkareem-cust-photos';
    perform cron.schedule('elkareem-cust-photos', '10 1 * * *', 'select public._cust_photo_tick()');
  end if;
end $$;

select 'تم ✓ — صور العملاء: الحذف التلقائي بعد ' || keep_days || ' يوم' ||
       case when only_exported then ' (بعد ما تتحمّل بس)' else '' end as result from public.cust_photo_settings;
