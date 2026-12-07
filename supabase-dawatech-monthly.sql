-- ════════════════════════════════════════════════════════════════════
--  صيدليات الكريم — استيراد التقرير الشهري من Dawatech (نقاط العملاء ومشترياتهم)
--  Supabase → SQL Editor → paste all → Run. Safe to run more than once.
--  Needs: supabase-crm-setup.sql (run it first).
--
--  The monthly report (26 → 25) brings, per customer: Dawatech code, points, spend and invoices of
--  the month, last purchase. They are kept in their OWN table (crm_erp_stats), so the monthly update
--  never rewrites the customer card and does not fill the change history with numbers.
--  Only the owner imports. Every pharmacy user can see a customer's figures on the customer page.
--  Employee sales are NOT touched by this import (they stay manual in the app).
-- ════════════════════════════════════════════════════════════════════

create table if not exists crm_erp_stats (
  customer_id    bigint primary key references crm_customers(id) on delete cascade,
  dawatech_id    text unique,                -- customer code in Dawatech (not the old ERP number in erp_id)
  points         numeric,                    -- loyalty points balance at the end of the period
  month_spend    numeric,                    -- purchases in the period (EGP)
  month_invoices int,
  last_purchase  date,
  period         text not null,              -- pay month the figures belong to, e.g. '2026-12' = 26 Nov → 25 Dec
  branch         text,
  synced_at      timestamptz not null default now()
);
alter table crm_erp_stats enable row level security;   -- no policies: only the functions below reach it
revoke all on crm_erp_stats from anon, authenticated;

-- p_rows: [{dawatech_id, name, phone, area, notes, points, spend, invoices, last_purchase, branch}]
-- Match order: Dawatech code → phone → same name with no phone. Not found → a new customer.
create or replace function crm_dawatech_sync(p_rows jsonb, p_period text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; cid bigint; did text; ph text; nm text; br text;
        added int := 0; updated int := 0; conflicts int := 0; skipped int := 0; other text;
        num_re constant text := '^-?[0-9]+(\.[0-9]+)?$';
begin
  if not crm_is_owner() then raise exception 'not_allowed'; end if;
  if p_period !~ '^\d{4}-\d{2}$' then raise exception 'bad_period'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    nm  := nullif(trim(r->>'name'), '');
    did := nullif(trim(r->>'dawatech_id'), '');
    ph  := crm_phone(r->>'phone');
    br  := nullif(trim(r->>'branch'), '');
    if nm is null or length(nm) < 2 then skipped := skipped + 1; continue; end if;
    cid := null;
    if did is not null then
      select coalesce(c.merged_into, c.id) into cid
        from crm_erp_stats s join crm_customers c on c.id = s.customer_id where s.dawatech_id = did;
    end if;
    if cid is null and ph is not null and length(ph) >= 8 then
      select id into cid from crm_customers where merged_into is null and phone_norm = ph
       order by archived, id limit 1;
    end if;
    if cid is null and ph is null then
      select id into cid from crm_customers where merged_into is null and phone_norm is null and name_search = crm_norm(nm)
       order by archived, id limit 1;
    end if;
    -- the matched customer already carries a different Dawatech code: two Dawatech records, one person
    if cid is not null and did is not null then
      select dawatech_id into other from crm_erp_stats where customer_id = cid;
      if other is not null and other <> did then conflicts := conflicts + 1; continue; end if;
    end if;
    if cid is null then
      insert into crm_customers(name, phone, area, notes, primary_branch, branches, created_by)
      values (nm, nullif(trim(r->>'phone'), ''), nullif(trim(r->>'area'), ''), nullif(trim(r->>'notes'), ''),
              br, case when br is null then '{}' else array[br] end, 'تقرير Dawatech الشهري')
      returning id into cid;
      added := added + 1;
    else
      -- fill only what the card is missing; never overwrite what the staff wrote
      update crm_customers set phone = nullif(trim(r->>'phone'), '') where id = cid and phone is null and ph is not null;
      updated := updated + 1;
    end if;
    insert into crm_erp_stats as s (customer_id, dawatech_id, points, month_spend, month_invoices, last_purchase, period, branch, synced_at)
    values (cid, did,
            case when r->>'points'   ~ num_re then (r->>'points')::numeric end,
            case when r->>'spend'    ~ num_re then (r->>'spend')::numeric end,
            case when r->>'invoices' ~ '^[0-9]+$' then (r->>'invoices')::int end,
            case when r->>'last_purchase' ~ '^\d{4}-\d{2}-\d{2}$' then (r->>'last_purchase')::date end,
            p_period, br, now())
    on conflict (customer_id) do update set
      dawatech_id = coalesce(excluded.dawatech_id, s.dawatech_id), points = excluded.points,
      month_spend = excluded.month_spend, month_invoices = excluded.month_invoices,
      last_purchase = coalesce(excluded.last_purchase, s.last_purchase), period = excluded.period,
      branch = coalesce(excluded.branch, s.branch), synced_at = now();
  end loop;
  return jsonb_build_object('added', added, 'updated', updated, 'conflicts', conflicts, 'skipped', skipped);
end $$;

-- figures of one customer for the customer page (any pharmacy user)
create or replace function crm_customer_erp(p_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(s) from crm_erp_stats s where s.customer_id = p_id and crm_is_user()
$$;

do $$ declare fn text; begin
  foreach fn in array array['crm_dawatech_sync(jsonb,text)', 'crm_customer_erp(bigint)'] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end $$;
