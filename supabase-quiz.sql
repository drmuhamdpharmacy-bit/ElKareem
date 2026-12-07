-- ═════════════════════════════════════════════════════════════════
--  صيدليات الكريم — 🧠 سؤال اليوم (daily quiz game)
--  Every day at 11:00 (Cairo) one question goes to everyone (employees + supervisors) on the app and Telegram;
--  Thursday = «تحدي الخميس»: 3 harder questions, double points. 30 seconds, one try, choices shuffled per person.
--  The right answer never leaves the server before you answer. Points: 10 + up to 5 for speed, +20 every
--  7 days in a row (days without a check-in do not break it), wrong answers come back after a week as a
--  revision question (5 points). Points shop (owner approves), monthly prizes (1st = gold ball, 80%+ = blue ball).
--  Questions start as drafts — only questions an owner approved are used.
--  Run once in the Supabase SQL Editor, AFTER supabase-notifications.sql and supabase-balls.sql. Safe to run again.
-- ═════════════════════════════════════════════════════════════════

create table if not exists public.quiz_questions (
  id          bigserial primary key,
  seed_key    text unique,
  cat         text not null,
  level       smallint not null default 1 check (level between 1 and 3),
  q           text not null,
  choices     jsonb not null,                -- 4 strings
  answer      smallint not null check (answer between 0 and 3),
  explain     text,
  status      text not null default 'draft' check (status in ('draft', 'active', 'off', 'suggested', 'rejected')),
  author_emp  text,
  author_name text,
  created_at  timestamptz not null default now(),
  last_used   date,
  used_count  int not null default 0
);
create table if not exists public.quiz_days (
  day         date not null,
  slot        smallint not null,
  question_id bigint references public.quiz_questions (id) on delete set null,
  primary key (day, slot)
);
create table if not exists public.quiz_answers (
  id          bigserial primary key,
  day         date not null,
  slot        smallint not null,               -- 0 = revision question
  kind        text not null default 'daily' check (kind in ('daily', 'review')),
  emp_id      text not null,
  emp_name    text,
  branch      text,
  question_id bigint references public.quiz_questions (id) on delete set null,
  choice      smallint,
  correct     boolean,
  secs        numeric,
  points      int not null default 0,
  opened_at   timestamptz not null default now(),
  answered_at timestamptz,
  unique (emp_id, day, slot, kind)
);
create index if not exists quiz_answers_q on public.quiz_answers (question_id);
create table if not exists public.quiz_ledger (       -- every point earned or spent
  id       bigserial primary key,
  emp_id   text not null,
  emp_name text,
  branch   text,
  kind     text not null check (kind in ('answer', 'streak', 'suggest', 'bonus', 'shop', 'refund')),
  points   int not null,
  note     text,
  ref      text unique,
  at       timestamptz not null default now()
);
create index if not exists quiz_ledger_emp on public.quiz_ledger (emp_id);
create table if not exists public.quiz_shop_items (
  id     bigserial primary key,
  name   text not null,
  icon   text not null default '🎁',
  cost   int not null check (cost > 0),
  kind   text not null default 'prize' check (kind in ('prize', 'ball_B', 'ball_Y')),
  active boolean not null default true,
  sort   int not null default 0
);
create table if not exists public.quiz_shop_requests (
  id         bigserial primary key,
  emp_id     text not null,
  emp_name   text,
  branch     text,
  item_id    bigint,
  item_name  text,
  icon       text,
  kind       text,
  cost       int not null,
  status     text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  note       text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by text
);
create table if not exists public.quiz_awards (
  period  text primary key,                    -- e.g. 2026-11 (pay month key)
  label   text,
  data    jsonb,
  by_name text,
  at      timestamptz not null default now()
);

alter table public.quiz_questions     enable row level security;
alter table public.quiz_days          enable row level security;
alter table public.quiz_answers       enable row level security;
alter table public.quiz_ledger        enable row level security;
alter table public.quiz_shop_items    enable row level security;
alter table public.quiz_shop_requests enable row level security;
alter table public.quiz_awards        enable row level security;
revoke all on public.quiz_questions, public.quiz_days, public.quiz_answers, public.quiz_ledger,
              public.quiz_shop_items, public.quiz_shop_requests, public.quiz_awards from anon, authenticated;

insert into public.quiz_shop_items (name, icon, cost, kind, sort)
select * from (values ('قهوة أو سناك على حساب الصيدلية', '☕', 300, 'prize', 1),
                      ('نصف ساعة انصراف مبكر', '⏰', 600, 'prize', 2),
                      ('الكرة الزرقاء (مكافأة 50 ج.م)', '🔵', 1000, 'ball_B', 3),
                      ('الكرة الذهبية', '🟡', 2000, 'ball_Y', 4)) v
 where not exists (select 1 from public.quiz_shop_items);

-- ───────────────────────────────────────────── helpers
create or replace function public._quiz_me() returns public.profiles language sql stable security definer set search_path to 'public' as
$$ select * from public.profiles where id = auth.uid() $$;
create or replace function public._quiz_today() returns date language sql stable as
$$ select (now() at time zone 'Africa/Cairo')::date $$;
create or replace function public._quiz_ready() returns boolean language sql stable as
$$ select (now() at time zone 'Africa/Cairo')::time >= time '11:00' $$;
create or replace function public._quiz_is_player(p public.profiles) returns boolean language sql immutable as
$$ select p.emp_id is not null and p.role in ('employee', 'senior') $$;
-- the pay month (26th → 25th) a day belongs to
create or replace function public._quiz_month(d date, out m_from date, out m_to date, out m_key text) language sql immutable as $$
  select f, (f + interval '1 month' - interval '1 day')::date,
         to_char(f + interval '1 month', 'YYYY') || '-' || (extract(month from f + interval '1 month')::int - 1)
    from (select case when extract(day from d) >= 26 then make_date(extract(year from d)::int, extract(month from d)::int, 26)
                      else (date_trunc('month', d) - interval '1 month')::date + 25 end f) x $$;
create or replace function public._quiz_week(d date) returns date language sql immutable as
$$ select d - ((extract(dow from d)::int + 1) % 7) $$;   -- weeks start on Saturday
create or replace function public._quiz_title(p int) returns text language sql immutable as $$
  select case when p >= 1500 then '👑 أسطورة الكريم' when p >= 700 then '🏅 محترف' when p >= 300 then '🧪 خبير'
              when p >= 100 then '💡 شاطر' else '🌱 مبتدئ' end $$;
create or replace function public._quiz_balance(p_emp text) returns int language sql stable as
$$ select coalesce(sum(points), 0)::int from public.quiz_ledger where emp_id = p_emp $$;
create or replace function public._quiz_earned(p_emp text) returns int language sql stable as
$$ select coalesce(sum(points), 0)::int from public.quiz_ledger where emp_id = p_emp and kind in ('answer', 'streak', 'suggest', 'bonus') $$;

-- choose the question(s) of a day: 1 a day, 3 harder ones on Thursday; never one used in the last 75 days if avoidable
create or replace function public._quiz_pick(d date) returns void language plpgsql security definer set search_path to 'public' as $$
declare n int := case when extract(dow from d) = 4 then 3 else 1 end; s int; v_id bigint;
begin
  for s in 1..n loop
    if exists (select 1 from public.quiz_days where day = d and slot = s) then continue; end if;
    select id into v_id from public.quiz_questions
     where status = 'active' and (last_used is null or last_used < d - 75)
       and id not in (select question_id from public.quiz_days where day = d and question_id is not null)
     order by (case when n = 3 and level >= 2 then 0 else 1 end), used_count, random() limit 1;
    if v_id is null then
      select id into v_id from public.quiz_questions
       where status = 'active' and id not in (select question_id from public.quiz_days where day = d and question_id is not null)
       order by last_used nulls first, random() limit 1;
    end if;
    if v_id is null then return; end if;
    insert into public.quiz_days (day, slot, question_id) values (d, s, v_id) on conflict do nothing;
    if found then update public.quiz_questions set last_used = d, used_count = used_count + 1 where id = v_id; end if;
  end loop;
end $$;

-- days in a row with an answer; a day without a check-in (day off) or without a question does not break it
create or replace function public._quiz_streak(p_emp text, d date) returns int language plpgsql stable security definer set search_path to 'public' as $$
declare s int := 0; x date; first_day date := (select min(day) from public.quiz_days);
begin
  if first_day is null then return 0; end if;
  for i in 0..120 loop
    x := d - i;
    exit when x < first_day;
    if exists (select 1 from public.quiz_answers where emp_id = p_emp and day = x and kind = 'daily' and answered_at is not null) then s := s + 1;
    elsif x = d then null;                                                   -- today: not answered yet
    elsif exists (select 1 from public.quiz_days where day = x)
      and exists (select 1 from public.checkins c where c.emp_id = p_emp and (c.at at time zone 'Africa/Cairo')::date = x) then exit;
    end if;
  end loop;
  return s;
end $$;

-- leaderboard between two days (both branches together)
create or replace function public._quiz_board(p_from date, p_to date) returns jsonb language sql stable security definer set search_path to 'public' as $$
  with pts as (
    select emp_id, sum(points)::int pts from public.quiz_ledger
     where kind in ('answer', 'streak', 'suggest', 'bonus') and (at at time zone 'Africa/Cairo')::date between p_from and p_to group by emp_id),
  ans as (
    select emp_id, count(*) filter (where answered_at is not null)::int answered, count(*) filter (where correct)::int right_n
      from public.quiz_answers where day between p_from and p_to group by emp_id),
  pl as (select emp_id, name, branch from public.profiles where emp_id is not null and role in ('employee', 'senior'))
  select coalesce(jsonb_agg(jsonb_build_object('emp', pl.emp_id, 'name', pl.name, 'branch', pl.branch,
           'branch_name', coalesce((select b ->> 'name' from public.app_store s, jsonb_array_elements(s.data) b where s.id = 'branches' and b ->> 'id' = pl.branch), pl.branch),
           'pts', coalesce(pts.pts, 0), 'answered', coalesce(ans.answered, 0), 'right', coalesce(ans.right_n, 0),
           'title', public._quiz_title(public._quiz_earned(pl.emp_id)))
         order by coalesce(pts.pts, 0) desc, coalesce(ans.right_n, 0) desc, pl.name), '[]'::jsonb)
    from pl left join pts on pts.emp_id = pl.emp_id left join ans on ans.emp_id = pl.emp_id $$;

-- the question as the player sees it: choices shuffled for this person, no answer
create or replace function public._quiz_public(p_q public.quiz_questions, p_emp text, p_day date, p_slot int) returns jsonb language sql stable as $$
  select jsonb_build_object('id', p_q.id, 'cat', p_q.cat, 'level', p_q.level, 'q', p_q.q,
    'choices', (select jsonb_agg(jsonb_build_object('k', i - 1, 't', t) order by md5(p_emp || p_day || p_slot || i))
                  from jsonb_array_elements_text(p_q.choices) with ordinality c(t, i))) $$;

-- every 5 minutes: at 11:00 pick the day's question and tell everyone
create or replace function public.quiz_daily_tick() returns void language plpgsql security definer set search_path to 'public' as $$
declare d date := public._quiz_today(); thu boolean := extract(dow from d) = 4;
        msgs text[] := array['عندك 30 ثانية… وريّنا شطارتك 😎', 'سؤال النهارده هيفرّق معاك في الترتيب 🔥', 'جاوب بسرعة واكسب نقاط زيادة ⚡',
                             'المتصدر مستنيك تلحقه 🏃', 'كل إجابة صح = نقاط في المتجر 🛒', 'اثبت إنك عبقري الكريم 🧠'];
begin
  if not public._quiz_ready() then return; end if;
  if not exists (select 1 from public.quiz_questions where status = 'active') then return; end if;
  perform public._quiz_pick(d);
  if not exists (select 1 from public.quiz_days where day = d) then return; end if;
  perform public._notify_user(p.id, p.emp_id, p.branch, 'quiz',
            case when thu then '⚡ تحدي الخميس — 3 أسئلة بنقاط مضاعفة!' else '🧠 سؤال اليوم جاهز!' end,
            msgs[1 + (extract(doy from d)::int % array_length(msgs, 1))], '?p=quiz', 'quiz:' || d)
     from public.profiles p where p.emp_id is not null and p.role in ('employee', 'senior');
end $$;

-- ───────────────────────────────────────────── player RPCs
create or replace function public.quiz_home() returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._quiz_me(); d date := public._quiz_today(); ready boolean := public._quiz_ready();
        mon record; wk date; slots jsonb; rev jsonb := null; v_q public.quiz_questions; a public.quiz_answers; player boolean;
begin
  if me.id is null then raise exception 'not_allowed'; end if;
  player := public._quiz_is_player(me);
  if ready then perform public._quiz_pick(d); end if;
  select * into mon from public._quiz_month(d); wk := public._quiz_week(d);
  select coalesce(jsonb_agg(jsonb_build_object('slot', qd.slot,
           'state', case when an.answered_at is not null then 'done' when an.id is not null then 'open' else 'new' end,
           'result', case when an.answered_at is not null then jsonb_build_object('correct', an.correct, 'points', an.points, 'choice', an.choice,
                          'answer', q.answer, 'explain', q.explain, 'q', q.q, 'cat', q.cat, 'choices', q.choices) end)
         order by qd.slot), '[]'::jsonb)
    into slots
    from public.quiz_days qd left join public.quiz_questions q on q.id = qd.question_id
    left join public.quiz_answers an on an.emp_id = me.emp_id and an.day = d and an.slot = qd.slot and an.kind = 'daily'
   where qd.day = d and ready;
  if player and ready then
    select * into a from public.quiz_answers where emp_id = me.emp_id and day = d and kind = 'review';
    if a.id is not null then
      rev := jsonb_build_object('state', case when a.answered_at is not null then 'done' else 'open' end, 'correct', a.correct, 'points', a.points);
    elsif exists (select 1 from public.quiz_answers w where w.emp_id = me.emp_id and w.kind = 'daily' and w.correct is false and w.day <= d - 7
                     and not exists (select 1 from public.quiz_answers r where r.emp_id = me.emp_id and r.kind = 'review' and r.question_id = w.question_id)) then
      rev := jsonb_build_object('state', 'new');
    end if;
  end if;
  return jsonb_build_object(
    'day', d, 'ready', ready, 'thursday', extract(dow from d) = 4, 'player', player, 'slots', slots, 'review', rev,
    'has_questions', exists (select 1 from public.quiz_questions where status = 'active'),
    'me', case when player then jsonb_build_object('emp', me.emp_id, 'name', me.name, 'balance', public._quiz_balance(me.emp_id),
            'earned', public._quiz_earned(me.emp_id), 'title', public._quiz_title(public._quiz_earned(me.emp_id)),
            'streak', public._quiz_streak(me.emp_id, d)) end,
    'week', public._quiz_board(wk, wk + 6), 'month', public._quiz_board(mon.m_from, mon.m_to),
    'month_key', mon.m_key, 'month_from', mon.m_from, 'month_to', mon.m_to,
    'answered_today', (select count(distinct emp_id) from public.quiz_answers where day = d and kind = 'daily' and answered_at is not null),
    'players', (select count(*) from public.profiles where emp_id is not null and role in ('employee', 'senior')),
    'shop', (select coalesce(jsonb_agg(to_jsonb(i) order by i.sort, i.cost), '[]'::jsonb) from public.quiz_shop_items i where i.active),
    'my_requests', (select coalesce(jsonb_agg(to_jsonb(r) order by r.id desc), '[]'::jsonb) from (select * from public.quiz_shop_requests where emp_id = me.emp_id order by id desc limit 10) r),
    'awards', (select coalesce(jsonb_agg(jsonb_build_object('period', period, 'label', label, 'data', data) order by at desc), '[]'::jsonb) from (select * from public.quiz_awards order by at desc limit 6) aw));
end $$;

-- open a question (the 30 seconds start now, once)
create or replace function public.quiz_open(p_slot int, p_kind text default 'daily') returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._quiz_me(); d date := public._quiz_today(); v_qid bigint; v_q public.quiz_questions; a public.quiz_answers;
begin
  if not public._quiz_is_player(me) then raise exception 'not_allowed'; end if;
  if not public._quiz_ready() then raise exception 'quiz_not_yet'; end if;
  perform public._quiz_pick(d);
  if p_kind = 'review' then
    select * into a from public.quiz_answers where emp_id = me.emp_id and day = d and kind = 'review';
    if a.id is null then
      select w.question_id into v_qid from public.quiz_answers w
       where w.emp_id = me.emp_id and w.kind = 'daily' and w.correct is false and w.day <= d - 7 and w.question_id is not null
         and not exists (select 1 from public.quiz_answers r where r.emp_id = me.emp_id and r.kind = 'review' and r.question_id = w.question_id)
       order by w.day limit 1;
      if v_qid is null then raise exception 'quiz_none'; end if;
      insert into public.quiz_answers (day, slot, kind, emp_id, emp_name, branch, question_id) values (d, 0, 'review', me.emp_id, me.name, me.branch, v_qid)
      on conflict do nothing;
      select * into a from public.quiz_answers where emp_id = me.emp_id and day = d and kind = 'review';
    end if;
  else
    select question_id into v_qid from public.quiz_days where day = d and slot = p_slot;
    if v_qid is null then raise exception 'quiz_none'; end if;
    insert into public.quiz_answers (day, slot, kind, emp_id, emp_name, branch, question_id) values (d, p_slot, 'daily', me.emp_id, me.name, me.branch, v_qid)
    on conflict do nothing;
    select * into a from public.quiz_answers where emp_id = me.emp_id and day = d and slot = p_slot and kind = 'daily';
  end if;
  if a.answered_at is not null then raise exception 'quiz_done'; end if;
  select * into v_q from public.quiz_questions where id = a.question_id;
  return public._quiz_public(v_q, me.emp_id, d, a.slot) || jsonb_build_object('slot', a.slot, 'kind', a.kind,
    'secs_left', greatest(0, 30 - extract(epoch from now() - a.opened_at)), 'double', p_kind = 'daily' and extract(dow from d) = 4);
end $$;

create or replace function public.quiz_answer(p_slot int, p_kind text, p_choice int) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._quiz_me(); d date := public._quiz_today(); a public.quiz_answers; v_q public.quiz_questions;
        v_secs numeric; ok boolean; pts int := 0; bonus int := 0; timeout boolean; dbl boolean; st int := 0; st_bonus int := 0;
begin
  if not public._quiz_is_player(me) then raise exception 'not_allowed'; end if;
  select * into a from public.quiz_answers where emp_id = me.emp_id and day = d and slot = p_slot and kind = coalesce(p_kind, 'daily') for update;
  if a.id is null then raise exception 'quiz_none'; end if;
  if a.answered_at is not null then raise exception 'quiz_done'; end if;
  select * into v_q from public.quiz_questions where id = a.question_id;
  v_secs := extract(epoch from now() - a.opened_at);
  timeout := v_secs > 33;                                                     -- 30 s + a little for the network
  ok := not timeout and p_choice is not null and p_choice = v_q.answer;
  dbl := a.kind = 'daily' and extract(dow from d) = 4;
  if ok then
    if a.kind = 'review' then pts := 5;
    else
      bonus := case when v_secs <= 5 then 5 when v_secs <= 10 then 4 when v_secs <= 15 then 3 when v_secs <= 20 then 2 when v_secs <= 25 then 1 else 0 end;
      pts := (10 + bonus) * case when dbl then 2 else 1 end;
    end if;
  end if;
  update public.quiz_answers set choice = case when timeout then null else p_choice end, correct = ok, secs = round(least(v_secs, 999), 1),
         points = pts, answered_at = now() where id = a.id;
  if pts > 0 then
    insert into public.quiz_ledger (emp_id, emp_name, branch, kind, points, note, ref)
    values (me.emp_id, me.name, me.branch, 'answer', pts, case when a.kind = 'review' then 'سؤال مراجعة' when dbl then 'تحدي الخميس' else 'سؤال اليوم' end, 'ans:' || a.id)
    on conflict do nothing;
  end if;
  if a.kind = 'daily' then
    st := public._quiz_streak(me.emp_id, d);
    if st > 0 and st % 7 = 0 then
      insert into public.quiz_ledger (emp_id, emp_name, branch, kind, points, note, ref)
      values (me.emp_id, me.name, me.branch, 'streak', 20, '🔥 ' || st || ' أيام متتالية', 'streak:' || me.emp_id || ':' || d)
      on conflict do nothing;
      if found then st_bonus := 20; end if;
    end if;
  end if;
  return jsonb_build_object('correct', ok, 'timeout', timeout, 'answer', v_q.answer, 'choice', p_choice, 'explain', v_q.explain,
    'points', pts, 'bonus', bonus, 'double', dbl, 'secs', round(v_secs, 1), 'streak', st, 'streak_bonus', st_bonus,
    'balance', public._quiz_balance(me.emp_id));
end $$;

-- suggest a question (an owner approves it → +30 points)
create or replace function public.quiz_suggest(p jsonb) returns void language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._quiz_me(); v_id bigint;
begin
  if not public._quiz_is_player(me) then raise exception 'not_allowed'; end if;
  if length(btrim(coalesce(p ->> 'q', ''))) < 8 or jsonb_typeof(p -> 'choices') <> 'array' or jsonb_array_length(p -> 'choices') <> 4
     or (p ->> 'answer')::int not between 0 and 3 then raise exception 'quiz_bad_question'; end if;
  insert into public.quiz_questions (cat, level, q, choices, answer, explain, status, author_emp, author_name)
  values (coalesce(nullif(p ->> 'cat', ''), 'متنوع'), coalesce((p ->> 'level')::int, 1), btrim(p ->> 'q'), p -> 'choices', (p ->> 'answer')::int,
          nullif(btrim(coalesce(p ->> 'explain', '')), ''), 'suggested', me.emp_id, me.name)
  returning id into v_id;
  perform public._notify_user(o.id, null, me.branch, 'quiz', '💡 سؤال مقترح جديد', me.name || ' اقترح سؤالاً — راجعه في «بنك الأسئلة»', '?p=quiz_bank', 'quizsug:' || v_id)
     from public.profiles o where o.role = 'owner';
end $$;

create or replace function public.quiz_shop_buy(p_item bigint) returns void language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._quiz_me(); it public.quiz_shop_items; v_id bigint;
begin
  if not public._quiz_is_player(me) then raise exception 'not_allowed'; end if;
  perform pg_advisory_xact_lock(hashtext('quizshop:' || me.emp_id));
  select * into it from public.quiz_shop_items where id = p_item and active;
  if it.id is null then raise exception 'quiz_none'; end if;
  if public._quiz_balance(me.emp_id) < it.cost then raise exception 'quiz_no_points'; end if;
  insert into public.quiz_shop_requests (emp_id, emp_name, branch, item_id, item_name, icon, kind, cost)
  values (me.emp_id, me.name, me.branch, it.id, it.name, it.icon, it.kind, it.cost) returning id into v_id;
  insert into public.quiz_ledger (emp_id, emp_name, branch, kind, points, note, ref)
  values (me.emp_id, me.name, me.branch, 'shop', -it.cost, it.icon || ' ' || it.name, 'shop:' || v_id);
  perform public._notify_user(o.id, null, me.branch, 'quiz', '🛒 طلب من متجر النقاط', me.name || ' — ' || it.icon || ' ' || it.name || ' (' || it.cost || ' نقطة) — بانتظار موافقتك',
          '?p=quiz_bank', 'quizshop:' || v_id)
     from public.profiles o where o.role = 'owner';
end $$;

create or replace function public.quiz_shop_cancel(p_id bigint) returns void language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._quiz_me(); r public.quiz_shop_requests;
begin
  select * into r from public.quiz_shop_requests where id = p_id and emp_id = me.emp_id and status = 'pending' for update;
  if r.id is null then return; end if;
  update public.quiz_shop_requests set status = 'cancelled', decided_at = now() where id = p_id;
  insert into public.quiz_ledger (emp_id, emp_name, branch, kind, points, note, ref)
  values (r.emp_id, r.emp_name, r.branch, 'refund', r.cost, 'إلغاء طلب: ' || r.item_name, 'refund:' || p_id) on conflict do nothing;
end $$;

-- ───────────────────────────────────────────── owner RPCs
create or replace function public.quiz_admin() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare me public.profiles := public._quiz_me(); d date := public._quiz_today(); mon record;
begin
  if me.role is distinct from 'owner' then raise exception 'owner_only'; end if;
  select * into mon from public._quiz_month(d);
  return jsonb_build_object(
    'questions', (select coalesce(jsonb_agg(to_jsonb(qq) || jsonb_build_object(
                    'n', (select count(*) from public.quiz_answers a where a.question_id = qq.id and a.answered_at is not null),
                    'right', (select count(*) from public.quiz_answers a where a.question_id = qq.id and a.correct)) order by qq.id desc), '[]'::jsonb)
                  from public.quiz_questions qq),
    'today', (select coalesce(jsonb_agg(jsonb_build_object('slot', qd.slot, 'q', q.q, 'id', q.id) order by qd.slot), '[]'::jsonb)
                from public.quiz_days qd left join public.quiz_questions q on q.id = qd.question_id where qd.day = d),
    'requests', (select coalesce(jsonb_agg(to_jsonb(r) order by r.id desc), '[]'::jsonb) from (select * from public.quiz_shop_requests order by id desc limit 60) r),
    'items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.sort, i.cost), '[]'::jsonb) from public.quiz_shop_items i),
    'cats', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
               select jsonb_build_object('emp', a.emp_id, 'name', max(a.emp_name), 'cat', q.cat, 'n', count(*), 'right', count(*) filter (where a.correct)) x
                 from public.quiz_answers a join public.quiz_questions q on q.id = a.question_id
                where a.answered_at is not null and a.day between mon.m_from and mon.m_to group by a.emp_id, q.cat) t),
    'participation', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'n', n) order by day), '[]'::jsonb) from (
               select day, count(distinct emp_id) n from public.quiz_answers where kind = 'daily' and answered_at is not null and day > d - 14 group by day) p),
    'month', public._quiz_board(mon.m_from, mon.m_to), 'month_key', mon.m_key, 'month_from', mon.m_from, 'month_to', mon.m_to,
    'prev', (select jsonb_build_object('key', pm.m_key, 'from', pm.m_from, 'to', pm.m_to, 'done', exists (select 1 from public.quiz_awards where period = pm.m_key))
               from public._quiz_month(mon.m_from - 1) pm),
    'awards', (select coalesce(jsonb_agg(to_jsonb(aw) order by aw.at desc), '[]'::jsonb) from public.quiz_awards aw));
end $$;

create or replace function public.quiz_q_save(p jsonb) returns bigint language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._quiz_me(); v_id bigint := nullif(p ->> 'id', '')::bigint;
begin
  if me.role is distinct from 'owner' then raise exception 'owner_only'; end if;
  if length(btrim(coalesce(p ->> 'q', ''))) < 8 or jsonb_typeof(p -> 'choices') <> 'array' or jsonb_array_length(p -> 'choices') <> 4
     or (p ->> 'answer')::int not between 0 and 3 then raise exception 'quiz_bad_question'; end if;
  if v_id is null then
    insert into public.quiz_questions (cat, level, q, choices, answer, explain, status, author_name)
    values (coalesce(nullif(p ->> 'cat', ''), 'متنوع'), coalesce((p ->> 'level')::int, 1), btrim(p ->> 'q'), p -> 'choices', (p ->> 'answer')::int,
            nullif(btrim(coalesce(p ->> 'explain', '')), ''), coalesce(nullif(p ->> 'status', ''), 'active'), me.name)
    returning id into v_id;
  else
    update public.quiz_questions set cat = coalesce(nullif(p ->> 'cat', ''), cat), level = coalesce((p ->> 'level')::int, level), q = btrim(p ->> 'q'),
           choices = p -> 'choices', answer = (p ->> 'answer')::int, explain = nullif(btrim(coalesce(p ->> 'explain', '')), '') where id = v_id;
  end if;
  return v_id;
end $$;

-- approve / turn off / reject; approving a suggested question gives its author +30 points
create or replace function public.quiz_q_status(p_ids bigint[], p_status text) returns int language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._quiz_me(); q public.quiz_questions; n int := 0;
begin
  if me.role is distinct from 'owner' then raise exception 'owner_only'; end if;
  if p_status not in ('active', 'off', 'draft', 'rejected') then raise exception 'bad_status'; end if;
  for q in select * from public.quiz_questions where id = any(p_ids) loop
    update public.quiz_questions set status = p_status where id = q.id; n := n + 1;
    if q.status = 'suggested' and p_status = 'active' and q.author_emp is not null then
      insert into public.quiz_ledger (emp_id, emp_name, kind, points, note, ref)
      values (q.author_emp, q.author_name, 'suggest', 30, '💡 سؤالك اعتُمد', 'suggest:' || q.id) on conflict do nothing;
      perform public._notify_emp(q.author_emp, null, 'quiz', '💡 سؤالك اعتُمد! +30 نقطة', left(q.q, 120), '?p=quiz', 'quizsugok:' || q.id);
    end if;
  end loop;
  return n;
end $$;

create or replace function public.quiz_q_delete(p_id bigint) returns void language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._quiz_me();
begin
  if me.role is distinct from 'owner' then raise exception 'owner_only'; end if;
  if exists (select 1 from public.quiz_answers where question_id = p_id) or exists (select 1 from public.quiz_days where question_id = p_id) then
    update public.quiz_questions set status = 'off' where id = p_id;   -- used before: keep it for the history
  else delete from public.quiz_questions where id = p_id; end if;
end $$;

create or replace function public.quiz_item_save(p jsonb) returns void language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._quiz_me(); v_id bigint := nullif(p ->> 'id', '')::bigint;
begin
  if me.role is distinct from 'owner' then raise exception 'owner_only'; end if;
  if length(btrim(coalesce(p ->> 'name', ''))) < 2 or coalesce((p ->> 'cost')::int, 0) <= 0 then raise exception 'quiz_bad_item'; end if;
  if v_id is null then
    insert into public.quiz_shop_items (name, icon, cost, kind, active, sort)
    values (btrim(p ->> 'name'), coalesce(nullif(p ->> 'icon', ''), '🎁'), (p ->> 'cost')::int, coalesce(nullif(p ->> 'kind', ''), 'prize'), coalesce((p ->> 'active')::boolean, true),
            coalesce((p ->> 'sort')::int, 9));
  else
    update public.quiz_shop_items set name = btrim(p ->> 'name'), icon = coalesce(nullif(p ->> 'icon', ''), icon), cost = (p ->> 'cost')::int,
           kind = coalesce(nullif(p ->> 'kind', ''), kind), active = coalesce((p ->> 'active')::boolean, active) where id = v_id;
  end if;
end $$;

create or replace function public.quiz_shop_decide(p_id bigint, p_status text, p_note text default null) returns void language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._quiz_me(); r public.quiz_shop_requests;
begin
  if me.role is distinct from 'owner' then raise exception 'owner_only'; end if;
  select * into r from public.quiz_shop_requests where id = p_id for update;
  if r.id is null then raise exception 'quiz_none'; end if;
  if r.status <> 'pending' then raise exception 'already_decided'; end if;
  if p_status not in ('approved', 'rejected') then raise exception 'bad_status'; end if;
  if p_status = 'rejected' and length(btrim(coalesce(p_note, ''))) < 2 then raise exception 'note_required'; end if;
  update public.quiz_shop_requests set status = p_status, note = nullif(btrim(coalesce(p_note, '')), ''), decided_at = now(), decided_by = me.name where id = p_id;
  if p_status = 'rejected' then
    insert into public.quiz_ledger (emp_id, emp_name, branch, kind, points, note, ref)
    values (r.emp_id, r.emp_name, r.branch, 'refund', r.cost, 'رفض: ' || r.item_name, 'refund:' || p_id) on conflict do nothing;
  elsif r.kind in ('ball_B', 'ball_Y') then
    insert into public.ball_events (emp_id, kind, color, note, by_name)
    values (r.emp_id, 'grant', right(r.kind, 1), '🛒 من متجر نقاط سؤال اليوم', me.name);
  end if;
  perform public._notify_emp(r.emp_id, r.branch, 'quiz',
    case when p_status = 'approved' then '🎉 تمت الموافقة على طلبك من المتجر' else '❌ تم رفض طلبك من المتجر' end,
    r.icon || ' ' || r.item_name || case when p_status = 'rejected' then ' — السبب: ' || btrim(p_note) || ' — رجعت لك ' || r.cost || ' نقطة' else '' end,
    '?p=quiz', 'quizshopdec:' || p_id);
end $$;

-- monthly prizes for a finished pay month: 1st place = gold ball, 80%+ correct (10+ answers) = blue ball
create or replace function public.quiz_month_awards(p_key text, p_from date, p_to date, p_label text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles := public._quiz_me(); b jsonb := public._quiz_board(p_from, p_to); top int; x jsonb; winners jsonb := '[]'::jsonb; blues jsonb := '[]'::jsonb;
begin
  if me.role is distinct from 'owner' then raise exception 'owner_only'; end if;
  if p_to >= public._quiz_today() then raise exception 'quiz_month_open'; end if;
  if exists (select 1 from public.quiz_awards where period = p_key) then raise exception 'already_decided'; end if;
  top := coalesce((b -> 0 ->> 'pts')::int, 0);
  for x in select * from jsonb_array_elements(b) loop
    if top > 0 and (x ->> 'pts')::int = top then
      winners := winners || jsonb_build_array(x);
      insert into public.ball_events (emp_id, kind, color, note, by_name) values (x ->> 'emp', 'grant', 'Y', '🧠 عبقري الشهر — الأول في سؤال اليوم (' || p_label || ')', me.name);
      perform public._notify_emp(x ->> 'emp', x ->> 'branch', 'quiz', '👑 أنت عبقري الشهر!', 'الأول في سؤال اليوم — ' || p_label || ' — كسبت الكرة الذهبية 🟡', '?p=quiz', 'quizwin:' || p_key);
    elsif (x ->> 'answered')::int >= 10 and (x ->> 'right')::numeric / greatest((x ->> 'answered')::int, 1) >= 0.8 then
      blues := blues || jsonb_build_array(x);
      insert into public.ball_events (emp_id, kind, color, note, by_name) values (x ->> 'emp', 'grant', 'B', '🧠 80% إجابات صحيحة في سؤال اليوم (' || p_label || ')', me.name);
      perform public._notify_emp(x ->> 'emp', x ->> 'branch', 'quiz', '🔵 كسبت الكرة الزرقاء!', 'إجاباتك الصحيحة 80% أو أكثر في سؤال اليوم — ' || p_label, '?p=quiz', 'quizblue:' || p_key);
    end if;
  end loop;
  insert into public.quiz_awards (period, label, data, by_name) values (p_key, p_label, jsonb_build_object('winners', winners, 'blues', blues), me.name);
  return jsonb_build_object('winners', winners, 'blues', blues);
end $$;

-- ───────────────────────────────────────────── permissions + schedule
do $$ declare fn text; begin
  for fn in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('_quiz_me', '_quiz_pick', '_quiz_streak', '_quiz_board', '_quiz_public', '_quiz_balance', '_quiz_earned', 'quiz_daily_tick') loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
  end loop;
  for fn in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('quiz_home', 'quiz_open', 'quiz_answer', 'quiz_suggest', 'quiz_shop_buy', 'quiz_shop_cancel', 'quiz_admin',
                  'quiz_q_save', 'quiz_q_status', 'quiz_q_delete', 'quiz_item_save', 'quiz_shop_decide', 'quiz_month_awards') loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end $$;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'elkareem-quiz';
    perform cron.schedule('elkareem-quiz', '*/5 * * * *', 'select public.quiz_daily_tick()');
  end if;
end $$;

-- ───────────────────────────────────────────── starting question bank (120 questions, all drafts until an owner approves them)
insert into public.quiz_questions (seed_key, cat, level, q, choices, answer, explain) values
  ('seed-001', 'تداخلات دوائية', 2, 'مريض بياخد وارفارين وطلب مسكن للصداع. إيه الأنسب؟', '["باراسيتامول بالجرعة العادية", "إيبوبروفين بأقل جرعة ولمدة قصيرة", "أسبرين 81 مجم لأنه جرعة صغيرة", "نابروكسين لأن مفعوله أطول ومرة واحدة"]'::jsonb, 0, 'المسكنات المضادة للالتهاب والأسبرين مع الوارفارين بتزود خطر النزيف — الباراسيتامول هو الاختيار الآمن مع متابعة الـ INR لو هياخده كتير.'),
  ('seed-002', 'تداخلات دوائية', 2, 'عميل بياخد سيبروفلوكساسين وعايز مضاد حموضة فيه كالسيوم أو ماغنسيوم. ننصحه بإيه؟', '["ياخد مضاد الحموضة قبله بساعتين وخلاص", "ياخد المضاد الحيوي قبلها بساعتين أو بعدها بست ساعات", "يفصل بينهم نص ساعة بس", "ياخدهم مع بعض بعد الأكل عشان يقل التداخل"]'::jsonb, 1, 'الكالسيوم والماغنسيوم والحديد بيرتبطوا بالسيبروفلوكساسين ويقللوا امتصاصه جداً.'),
  ('seed-003', 'تداخلات دوائية', 1, 'الدوكسيسيكلين والتتراسيكلين يتاخدوا إزاي بالنسبة للبن ومنتجاته؟', '["مع كوباية لبن عشان يقلل تهيج المعدة", "مع الزبادي بس لأنه مش بيأثر زي اللبن", "بعيد عن اللبن ومنتجاته بساعتين على الأقل", "بعد اللبن بنص ساعة كفاية"]'::jsonb, 2, 'الكالسيوم بيكوّن مركب مع التتراسيكلينات ويقلل امتصاصها.'),
  ('seed-004', 'تداخلات دوائية', 3, 'مريض بياخد نترات للقلب (نيتروجلسرين أو إيزوسوربيد) وطلب سيلدينافيل. إيه الصح؟', '["مسموح لو بينهم 12 ساعة", "مسموح بجرعة 25 مجم بس", "مسموح بتادالافيل بدل السيلدينافيل", "ممنوع تماماً — هبوط حاد وخطير في الضغط"]'::jsonb, 3, 'النترات مع مثبطات PDE5 بتسبب هبوط ضغط خطير ممكن يكون مميت.'),
  ('seed-005', 'تداخلات دوائية', 3, 'سيمفاستاتين مع كلاريثرومايسين ممكن يسبب إيه؟', '["آلام وتكسير في العضلات بسبب ارتفاع مستوى الستاتين", "قلة مفعول الستاتين وارتفاع الكوليسترول", "قلة مفعول الكلاريثرومايسين", "ارتفاع السكر في الدم"]'::jsonb, 0, 'الكلاريثرومايسين بيثبط CYP3A4 فيرفع مستوى السيمفاستاتين وخطر تكسير العضلات.'),
  ('seed-006', 'تداخلات دوائية', 1, 'مريض بياخد ميترونيدازول (فلاجيل). ننبهه على إيه؟', '["ممنوع منتجات الألبان أثناء العلاج", "ممنوع الكحول أثناء العلاج وبعده بيومين", "لازم ياخده على معدة فاضية", "ممنوع التعرض للشمس أثناء العلاج"]'::jsonb, 1, 'الميترونيدازول مع الكحول بيعمل غثيان وقيء وخفقان شديد.'),
  ('seed-007', 'تداخلات دوائية', 2, 'مريض ضغط بياخد ليزينوبريل وعايز مكمل بوتاسيوم. المشكلة المحتملة؟', '["نقص البوتاسيوم في الدم", "زيادة الكحة الجافة", "ارتفاع البوتاسيوم في الدم", "ارتفاع الكالسيوم في الدم"]'::jsonb, 2, 'مثبطات ACE بتحتفظ بالبوتاسيوم، والإضافة ممكن ترفعه لدرجة خطيرة على القلب.'),
  ('seed-008', 'تداخلات دوائية', 2, 'الليفوثيروكسين (هرمون الغدة) يتاخد إزاي مع الكالسيوم أو الحديد؟', '["على الريق وبينه وبينهم نص ساعة", "معاهم بعد الفطار عشان المعدة", "بعد الأكل وبينه وبينهم ساعة", "على الريق وبينه وبينهم 4 ساعات"]'::jsonb, 3, 'الكالسيوم والحديد بيقللوا امتصاص الليفوثيروكسين.'),
  ('seed-009', 'تداخلات دوائية', 3, 'مريض بياخد مضاد اكتئاب SSRI زي سيرترالين وطلب ترامادول. إيه الخطر؟', '["متلازمة السيروتونين وتشنجات", "هبوط في الضغط بس", "زيادة أعراض الاكتئاب", "قلة مفعول الترامادول"]'::jsonb, 0, 'الاتنين بيرفعوا السيروتونين، والترامادول كمان بيقلل عتبة التشنجات.'),
  ('seed-010', 'تداخلات دوائية', 3, 'مريض بياخد كلوبيدوجريل ومحتاج مثبط مضخة بروتون. إيه الأفضل؟', '["أوميبرازول", "بانتوبرازول", "إيزوميبرازول", "كلهم زي بعض بنفس التأثير"]'::jsonb, 1, 'الأوميبرازول والإيزوميبرازول بيقللوا تفعيل الكلوبيدوجريل، والبانتوبرازول تأثيره أقل.'),
  ('seed-011', 'تداخلات دوائية', 2, 'سيدة بتاخد حبوب منع حمل وبدأت علاج فيه ريفامبيسين. ننصحها بإيه؟', '["تاخد الحبوب بعد المضاد بساعتين وخلاص", "مفيش مشكلة لأن التداخل ده مع المضادات الواسعة بس", "تستخدم وسيلة إضافية لأن فاعلية الحبوب بتقل", "توقف الحبوب طول فترة العلاج من غير بديل"]'::jsonb, 2, 'الريفامبيسين بيسرّع تكسير الهرمونات فتقل فاعلية الحبوب.'),
  ('seed-012', 'تداخلات دوائية', 1, 'عصير الجريب فروت مع أدوية زي سيمفاستاتين أو أتورفاستاتين بيعمل إيه؟', '["يقلل امتصاص الدواء من الأمعاء", "يسرّع تكسير الدواء في الكبد", "مالوش تأثير مع الستاتينات", "يرفع مستوى الدواء في الدم"]'::jsonb, 3, 'الجريب فروت بيثبط إنزيم CYP3A4 في الأمعاء.'),
  ('seed-013', 'تداخلات دوائية', 3, 'مريض بياخد ميثوتريكسات للروماتويد وعايز مسكن قوي باستمرار. نحذره من إيه؟', '["المسكنات المضادة للالتهاب ممكن ترفع سمية الميثوتريكسات", "الباراسيتامول هو اللي ممنوع معاه", "المسكنات بتقلل مفعول الميثوتريكسات", "المسكنات الموضعية بس هي اللي ممنوعة"]'::jsonb, 0, 'الـ NSAIDs بتقلل إخراج الميثوتريكسات من الكلى فتزيد سميته.'),
  ('seed-014', 'تداخلات دوائية', 3, 'إيه اللي بيحصل لو مريض بياخد ديجوكسين وبدأ أميودارون؟', '["مستوى الديجوكسين يقل", "مستوى الديجوكسين يرتفع وممكن تحصل سمية", "مستوى الأميودارون يرتفع", "البوتاسيوم يرتفع"]'::jsonb, 1, 'الأميودارون بيرفع مستوى الديجوكسين وغالباً بتتقلل جرعته.'),
  ('seed-015', 'تداخلات دوائية', 3, 'مريض بياخد ليثيوم وطلب إيبوبروفين بانتظام. إيه المشكلة؟', '["انخفاض مستوى الليثيوم", "نزيف المعدة بس من غير تأثير على الليثيوم", "ارتفاع مستوى الليثيوم وسميته", "قلة مفعول الإيبوبروفين"]'::jsonb, 2, 'الـ NSAIDs بتقلل إخراج الليثيوم من الكلى.'),
  ('seed-016', 'تداخلات دوائية', 1, 'أقصى جرعة باراسيتامول في اليوم للبالغ السليم؟', '["2 جرام", "5 جرام", "6 جرام", "4 جرام"]'::jsonb, 3, 'أكتر من 4 جرام ممكن يأذي الكبد، وأقل من كده مع شرب الكحول أو أمراض الكبد.'),
  ('seed-017', 'تداخلات دوائية', 1, 'مضادات الحساسية القديمة زي الكلورفينيرامين مع المهدئات أو الكحول؟', '["تزود النعاس جداً — خطر مع السواقة", "تعمل أرق وعصبية", "ترفع الضغط", "تقلل مفعول مضاد الحساسية"]'::jsonb, 0, 'تأثير مهدئ مضاعف على الجهاز العصبي.'),
  ('seed-018', 'تداخلات دوائية', 1, 'الحديد يتاخد إزاي عشان يتمص كويس؟', '["مع اللبن عشان يقلل تهيج المعدة", "مع فيتامين سي أو عصير برتقال وبعيد عن الشاي والقهوة", "مع الشاي بعد الأكل", "مع الكالسيوم عشان يتمصوا مع بعض"]'::jsonb, 1, 'فيتامين سي بيزود الامتصاص، والشاي والقهوة والكالسيوم بيقللوه.'),
  ('seed-019', 'تداخلات دوائية', 2, 'مريض سكر بياخد إنسولين وبدأ بروبرانولول. ننبهه على إيه؟', '["السكر هيرتفع بشكل كبير", "جرعة الإنسولين لازم تتضاعف", "أعراض هبوط السكر زي الرعشة وسرعة القلب ممكن تختفي", "الضغط هيرتفع"]'::jsonb, 2, 'حاصرات بيتا بتخفي علامات الهبوط فيتأخر اكتشافه.'),
  ('seed-020', 'تداخلات دوائية', 2, 'مريض بياخد وارفارين وكتب له الدكتور فلوكونازول. إيه المتوقع؟', '["الـ INR يقل وخطر الجلطة يزيد", "مفعول الفلوكونازول يقل", "مفيش تداخل لو الفلوكونازول جرعة واحدة", "الـ INR يرتفع وخطر النزيف يزيد"]'::jsonb, 3, 'الفلوكونازول بيثبط تكسير الوارفارين — محتاج متابعة INR.'),
  ('seed-021', 'تداخلات دوائية', 2, 'مريض ضغط عالي طلب دواء برد فيه سودوإيفيدرين. إيه الأنسب؟', '["نتجنبه ونقترح محلول ملحي للأنف أو بديل من غير مزيل احتقان بالفم", "نديله نص الجرعة", "نديله عادي لو الضغط مظبوط بالدواء", "نقترح فينيليفرين بالفم بدله"]'::jsonb, 0, 'مزيلات الاحتقان بالفم بترفع الضغط وسرعة القلب.'),
  ('seed-022', 'تداخلات دوائية', 3, 'مريض بياخد سبيرونولاكتون وطلب أملاح بديلة للملح (فيها بوتاسيوم). الصح؟', '["ننصحه بيها لأنها بتقلل الصوديوم", "نحذره — خطر ارتفاع البوتاسيوم", "نحذره — خطر نقص البوتاسيوم", "نحذره — خطر نقص الصوديوم"]'::jsonb, 1, 'السبيرونولاكتون مدر حافظ للبوتاسيوم.'),
  ('seed-023', 'تداخلات دوائية', 2, 'الألندرونات (لهشاشة العظام) يتاخد إزاي؟', '["على الريق بكوباية لبن ويفضل واقف نص ساعة", "بعد الفطار بكوباية مية ويفضل واقف نص ساعة", "على الريق بكوباية مية ويفضل واقف أو قاعد نص ساعة", "على الريق بكوباية مية وينام بعدها"]'::jsonb, 2, 'عشان يتمص كويس وميعملش التهاب في المريء.'),
  ('seed-024', 'تداخلات دوائية', 1, 'البروبيوتيك مع المضاد الحيوي يتاخد إزاي؟', '["مع المضاد الحيوي في نفس الوقت", "بعد ما يخلص المضاد الحيوي بس", "قبل المضاد الحيوي بربع ساعة", "بعيد عن جرعة المضاد الحيوي بساعتين تقريباً"]'::jsonb, 3, 'التباعد بيحافظ على البكتيريا النافعة من المضاد الحيوي.'),
  ('seed-025', 'البيع الإضافي', 1, 'يعني إيه البيع الإضافي (Upselling)؟', '["ترشيح نسخة أنسب أو حجم أوفر لنفس احتياج العميل", "ترشيح منتج تاني يكمل المنتج الأساسي", "ترشيح بديل أرخص عشان العميل يرجع", "عرض خصم على الفاتورة كلها"]'::jsonb, 0, 'الهدف خدمة العميل أحسن مش بس زيادة الفاتورة.'),
  ('seed-026', 'البيع الإضافي', 1, 'عميلة بتشتري فيتامين كل شهر بانتظام. إيه أحسن اقتراح؟', '["نوع تاني أغلى بنفس المكونات", "العبوة الكبيرة أو عرض 3 شهور لو أوفر لها", "مكمل تاني ياخده معاه", "تغيّر لنوع جديد كل شهر"]'::jsonb, 1, 'للاستخدام المنتظم العبوة الأكبر بتوفر فلوس ومشاوير.'),
  ('seed-027', 'البيع الإضافي', 1, 'إمتى أنسب وقت تقترح منتج أفضل؟', '["أول ما العميل يطلب قبل ما تسأله", "بعد الحساب وهو ماشي", "بعد ما تفهم احتياج العميل وقبل الحساب", "لما العميل يسأل عن البدائل بس"]'::jsonb, 2, 'الاقتراح لازم يكون مبني على اللي فهمته منه.'),
  ('seed-028', 'البيع الإضافي', 1, 'العميل رفض اقتراحك بأدب. تعمل إيه؟', '["تعيد الاقتراح بطريقة تانية", "تعرض عليه خصم عشان يقتنع", "تشرحله إن اختياره مش الأفضل", "تحترم رأيه وتكمل الخدمة بابتسامة"]'::jsonb, 3, 'الضغط بيخسرك العميل، والاحترام بيرجعه تاني.'),
  ('seed-029', 'البيع الإضافي', 2, 'عميل رايح البحر وطالب واقي شمس SPF 15. أحسن ترشيح؟', '["SPF 50 مقاوم للمية مع التنبيه على إعادة الدهان", "SPF 50 عادي يتحط مرة الصبح", "SPF 15 بس يجدده كل ساعة", "SPF 30 مرطب من غير مقاومة للمية"]'::jsonb, 0, 'الشمس على البحر أقوى والمية بتشيل الواقي.'),
  ('seed-030', 'البيع الإضافي', 1, 'إيه أحسن جملة تبدأ بيها الترشيح؟', '["ده الأكثر مبيعاً عندنا", "ده هيريحك أكتر لأن…", "ده أغلى بس جودته أعلى", "أنا شخصياً بستخدم ده"]'::jsonb, 1, 'اتكلم عن الفايدة للعميل قبل السعر.'),
  ('seed-031', 'البيع الإضافي', 2, 'عميل طلب شراب كحة من غير ما يحدد. أول خطوة؟', '["تسأله: عايز شراب ولا أقراص؟", "تسأله عن الميزانية", "تسأله: الكحة ناشفة ولا ببلغم؟", "ترشحله أشهر شراب كحة"]'::jsonb, 2, 'نوع الكحة بيحدد العلاج المناسب — الاستشارة الصح هي أساس البيع الصح.'),
  ('seed-032', 'البيع الإضافي', 2, 'عميل عنده ألم مفاصل مزمن وطالب مسكن موضعي صغير. اقتراح مفيد؟', '["مسكن قوي بالفم بدل الموضعي", "نفس الحجم الصغير ويرجع كل ما يخلص", "لزقة سخنة بدل الجل", "الحجم الأكبر الأوفر + مكمل مفاصل لو مناسب له"]'::jsonb, 3, 'الألم المزمن محتاج استخدام منتظم فالحجم الأكبر أوفر.'),
  ('seed-033', 'البيع الإضافي', 1, 'إيه أهم حاجة لازم تعرفها عن المنتج قبل ما ترشحه؟', '["فايدته وطريقة استخدامه ولمين يناسب", "سعره وهامش ربحه", "اسم الشركة وبلد المنشأ", "العروض اللي عليه"]'::jsonb, 0, 'المعرفة بتخلي العميل يثق فيك.'),
  ('seed-034', 'البيع الإضافي', 2, 'عميلة بتشتري كريم مرطب عادي وبتشتكي من جفاف شديد. ترشح إيه؟', '["مرطب جل خفيف خالي من الزيوت", "مرطب فيه سيراميد أو يوريا مناسب للجفاف الشديد", "مقشر لطيف يشيل الجلد الميت كل يوم", "مرطب فيه كحول عشان يتمص بسرعة"]'::jsonb, 1, 'السيراميد واليوريا بيصلحوا حاجز البشرة.'),
  ('seed-035', 'البيع الإضافي', 1, 'ليه البيع الإضافي الصح بيفيد العميل؟', '["بيزود قيمة الفاتورة", "بيصرف المخزون الراكد", "بياخد منتج أنسب لمشكلته أو أوفر له", "بيتعرف على منتجات جديدة"]'::jsonb, 2, 'لما العميل يحس إنك بتفيده بيرجعلك.'),
  ('seed-036', 'البيع الإضافي', 2, 'عميل اشترى جهاز ضغط رخيص بيشتكي إن قرايته مش مظبوطة. ترشح إيه؟', '["جهاز رسغ بنفس السعر", "جهاز صابع لأنه أدق", "نفس الجهاز مع بطاريات جديدة", "جهاز دراعي معتمد ونعلمه طريقة القياس الصح"]'::jsonb, 3, 'أجهزة الدراع أدق، والقياس الصح بيفرق.'),
  ('seed-037', 'البيع الإضافي', 1, 'إزاي تعرض عرض (Offer) على العميل؟', '["تقوله الفايدة والتوفير بوضوح وتسيبله القرار", "تقوله إن العرض آخر يوم عشان يقرر بسرعة", "تحط العرض في الكيس من غير ما تسأله", "تقوله السعر بس من غير التفاصيل"]'::jsonb, 0, 'الصراحة أساس الثقة.'),
  ('seed-038', 'البيع المكمّل', 1, 'عميل واخد مضاد حيوي. أنسب منتج مكمل؟', '["فيتامين سي فوار", "بروبيوتيك للمحافظة على المعدة", "مضاد للحموضة", "ملتي فيتامين"]'::jsonb, 1, 'المضاد الحيوي ممكن يسبب إسهال، والبروبيوتيك بيقلله.'),
  ('seed-039', 'البيع المكمّل', 1, 'أم طفلها عنده إسهال. أهم حاجة نضيفها؟', '["لوبيراميد شراب", "بروبيوتيك لوحده", "محلول معالجة الجفاف (أملاح)", "عصير تفاح مخفف"]'::jsonb, 2, 'أخطر حاجة في الإسهال عند الأطفال هي الجفاف.'),
  ('seed-040', 'البيع المكمّل', 1, 'عميل عنده برد. إيه اللي يكمل علاجه؟', '["مضاد حيوي احتياطي", "بخاخ كورتيزون للأنف", "مضاد فيروسات", "محلول ملحي للأنف وفيتامين سي وزنك"]'::jsonb, 3, 'البرد فيروسي — بنريح الأعراض وندعم المناعة.'),
  ('seed-041', 'البيع المكمّل', 2, 'مريض بيبدأ علاج حب الشباب بالإيزوتريتينوين. نكمل بإيه؟', '["مرطب قوي وواقي شمس ومرطب شفايف", "غسول فيه بنزويل بيروكسيد", "مقشر AHA", "كريم ريتينول"]'::jsonb, 0, 'الإيزوتريتينوين بيعمل جفاف شديد وحساسية للشمس.'),
  ('seed-042', 'البيع المكمّل', 1, 'أم اشترت حفاضات لطفلها. اقتراح مفيد؟', '["بودرة تلك", "كريم واقي للتسلخات", "كريم كورتيزون خفيف يومي", "مناديل مبللة معطرة"]'::jsonb, 1, 'الكريمات الواقية (زي أكسيد الزنك) بتمنع التسلخ.'),
  ('seed-043', 'البيع المكمّل', 1, 'عميل اشترى جهاز سكر جديد. إيه اللي لازم ميتنساش؟', '["محلول تعقيم كحولي بس", "جهاز ضغط", "شرايط القياس والإبر (اللانسيت)", "أقراص جلوكوز"]'::jsonb, 2, 'الجهاز من غير شرايط مالوش لازمة.'),
  ('seed-044', 'البيع المكمّل', 2, 'مريض سكر بياخد ميتفورمين من سنين. مكمل مفيد يتسأل عليه؟', '["فيتامين د", "حمض الفوليك", "كروم", "فيتامين ب12 بعد استشارة الطبيب"]'::jsonb, 3, 'الاستخدام الطويل للميتفورمين ممكن يقلل ب12.'),
  ('seed-045', 'البيع المكمّل', 1, 'عميلة بتشتري حديد للأنيميا. نكمل بإيه؟', '["فيتامين سي يساعد الامتصاص", "كالسيوم", "زنك", "فيتامين د"]'::jsonb, 0, 'فيتامين سي بيزود امتصاص الحديد.'),
  ('seed-046', 'البيع المكمّل', 2, 'عميل بيشتري دواء تخسيس أورليستات. نكمل بإيه؟', '["ملتي فيتامين مع الوجبة", "ملتي فيتامين يتاخد قبل النوم", "أوميجا 3 مع الأكل", "مكمل ألياف"]'::jsonb, 1, 'الأورليستات بيقلل امتصاص الفيتامينات الذائبة في الدهون (أ، د، هـ، ك).'),
  ('seed-047', 'البيع المكمّل', 1, 'سيدة اشترت اختبار حمل وطلع إيجابي. أهم اقتراح؟', '["فيتامين أ", "حديد بجرعة عالية من أول يوم", "حمض الفوليك ومتابعة مع الطبيب", "كالسيوم لوحده"]'::jsonb, 2, 'حمض الفوليك بيقلل عيوب الأنبوب العصبي للجنين.'),
  ('seed-048', 'البيع المكمّل', 1, 'سيدة كبيرة في السن عندها هشاشة عظام. مكمل مناسب؟', '["كالسيوم لوحده", "فيتامين د لوحده", "ماغنسيوم وزنك", "كالسيوم مع فيتامين د"]'::jsonb, 3, 'فيتامين د ضروري لامتصاص الكالسيوم.'),
  ('seed-049', 'البيع المكمّل', 1, 'عميل بيشتري شامبو تساقط الشعر. اقتراح مكمل؟', '["مكمل للشعر فيه بيوتين وزنك أو سيروم للشعر", "بلسم مرطب", "زيت شعر", "شامبو تاني للقشرة"]'::jsonb, 0, 'التساقط غالباً محتاج علاج من جوه ومن بره.'),
  ('seed-050', 'البيع المكمّل', 1, 'عميل بيشتري عدسات لاصقة. لازم ميتنساش؟', '["قطرة مرطبة للعين بس", "محلول العدسات وعلبة حفظها", "محلول ملحي عادي", "مية مقطرة"]'::jsonb, 1, 'المحلول الصح بيحمي من التهابات القرنية.'),
  ('seed-051', 'البيع المكمّل', 2, 'عميل عنده فطريات بين صوابع رجله واشترى كريم. نكمل بإيه؟', '["كريم مرطب للقدم", "بودرة تلك عادية", "بودرة مضادة للفطريات للجزمة والشراب", "كريم كورتيزون خفيف"]'::jsonb, 2, 'الفطريات بترجع من الجزمة لو متعالجتش.'),
  ('seed-052', 'البيع المكمّل', 1, 'عميل جاي من البحر وجلده محروق من الشمس. نرشح؟', '["فازلين على الحرق", "كريم مضاد حيوي", "مقشر خفيف", "جل ألوفيرا ومرطب مهدئ وواقي شمس بعد كده"]'::jsonb, 3, 'الألوفيرا بتهدّي الحرقان.'),
  ('seed-053', 'البيع المكمّل', 1, 'عميل مسافر سفرية طويلة. شنطة الصيدلية تشمل؟', '["أقراص دوار الحركة وأملاح الجفاف وواقي شمس ومسكن", "مضاد حيوي ومنوم ومسكن", "فيتامينات ومكملات", "كورتيزون ومضاد حساسية بس"]'::jsonb, 0, 'شنطة السفر الأساسية بتغطي المشاكل الشائعة.'),
  ('seed-054', 'البيع المكمّل', 2, 'مريض اتصرف له جهاز بخاخة ربو. إيه المكمل المفيد؟', '["جهاز نيبولايزر بدل البخاخة", "فاصل البخاخة (Spacer) وشرح الطريقة", "شراب موسع للشعب", "بخاخة تانية احتياطي"]'::jsonb, 1, 'الفاصل بيوصل الدواء للرئة أحسن خصوصاً للأطفال والكبار.'),
  ('seed-055', 'البيع المكمّل', 1, 'مريض بيشتري دواء ضغط أول مرة. اقتراح مفيد؟', '["مدر بول خفيف", "مكمل أوميجا 3", "جهاز ضغط للمتابعة في البيت", "ملح قليل الصوديوم"]'::jsonb, 2, 'المتابعة في البيت بتساعد الدكتور يظبط الجرعة.'),
  ('seed-056', 'منتجات بدون روشتة', 1, 'ليه الأسبرين مينفعش للأطفال تحت 16 سنة في البرد والحرارة؟', '["خطر نزيف المعدة", "خطر حساسية الصدر", "خطر هبوط السكر", "خطر متلازمة راي على الكبد والمخ"]'::jsonb, 3, 'نستخدم الباراسيتامول أو الإيبوبروفين للأطفال حسب الوزن.'),
  ('seed-057', 'منتجات بدون روشتة', 1, 'بخاخات مزيل احتقان الأنف (زي أوكسي ميتازولين) أقصى مدة استخدام؟', '["3 إلى 5 أيام", "7 إلى 10 أيام", "أسبوعين", "يوم واحد بس"]'::jsonb, 0, 'الاستخدام الأطول بيعمل احتقان مرتد.'),
  ('seed-058', 'منتجات بدون روشتة', 2, 'جرعة الباراسيتامول للأطفال تقريباً؟', '["10–15 مجم لكل كيلو كل ساعتين", "10–15 مجم لكل كيلو كل 4–6 ساعات", "20–25 مجم لكل كيلو كل 4–6 ساعات", "5 مجم لكل كيلو كل 12 ساعة"]'::jsonb, 1, 'الجرعة حسب الوزن مش حسب السن.'),
  ('seed-059', 'منتجات بدون روشتة', 2, 'اللوبيراميد (مضاد الإسهال) ممنوع في إيه؟', '["إسهال السفر عند الكبار", "الإسهال المصاحب للقولون العصبي", "إسهال فيه دم أو حرارة عالية وللأطفال الصغيرين", "الإسهال الخفيف من غير حرارة"]'::jsonb, 2, 'في الإسهال الالتهابي بيحبس الميكروب جوه.'),
  ('seed-060', 'منتجات بدون روشتة', 2, 'الإيبوبروفين في الحمل؟', '["يتجنب في الثلث الأول بس", "آمن طول الحمل بجرعة صغيرة", "هو المسكن المفضل للحامل", "يتجنب خصوصاً في الثلث الأخير"]'::jsonb, 3, 'ممكن يأثر على قلب الجنين والكلى — الباراسيتامول هو المفضل.'),
  ('seed-061', 'منتجات بدون روشتة', 1, 'مضادات الحساسية الحديثة زي السيتريزين واللوراتادين ميزتها؟', '["نعاس أقل ومرة واحدة في اليوم", "نعاس أقل بس 3 مرات في اليوم", "أقوى في علاج الكحة", "آمنة تماماً مع الكحول"]'::jsonb, 0, 'الجيل التاني أقل تهدئة.'),
  ('seed-062', 'منتجات بدون روشتة', 1, 'إزاي ننصح بعلاج القمل بالبيرميثرين؟', '["نكرر بعد يومين ونغسل المفارش بمية سخنة", "نكرر بعد 7 لـ 10 أيام ونغسل المفارش بمية سخنة", "مرة واحدة كفاية لو اتغسلت المفارش", "نستخدمه يومياً لمدة أسبوع"]'::jsonb, 1, 'التكرار بيقضي على اللي فقس من البيض.'),
  ('seed-063', 'منتجات بدون روشتة', 2, 'حبوب منع الحمل للطوارئ (ليفونورجستريل) تتاخد إمتى؟', '["خلال 7 أيام بنفس الفاعلية", "بعد 24 ساعة بالظبط", "بأسرع وقت وخلال 72 ساعة", "خلال 5 أيام بنفس فاعلية أول يوم"]'::jsonb, 2, 'كل ما اتاخدت أبدر كل ما فاعليتها أعلى.'),
  ('seed-064', 'منتجات بدون روشتة', 1, 'كريم الهيدروكورتيزون 1% للأكزيما الخفيفة. ننبه على إيه؟', '["طبقة سميكة مرة في اليوم لمدة شهر", "على الوش يومياً لأنه تركيز خفيف", "مع رباط محكم عشان يتمص أكتر", "استخدام قصير وطبقة خفيفة ونبعد عن الوش للمدة الطويلة"]'::jsonb, 3, 'الكورتيزون الموضعي الطويل بيرقق الجلد.'),
  ('seed-065', 'منتجات بدون روشتة', 1, 'السيميثيكون بيستخدم في إيه؟', '["الغازات والانتفاخ ومغص الرضع", "الحموضة والارتجاع", "الإسهال", "الإمساك"]'::jsonb, 0, 'بيجمع فقاعات الغاز ومش بيتمص.'),
  ('seed-066', 'منتجات بدون روشتة', 1, 'اللاكتيولوز للإمساك بيشتغل إمتى؟', '["خلال 6 لـ 8 ساعات", "خلال يوم لـ 3 أيام", "خلال ساعة", "بعد أسبوع"]'::jsonb, 1, 'بيسحب مية للأمعاء تدريجياً.'),
  ('seed-067', 'منتجات بدون روشتة', 1, 'البنزويل بيروكسيد لحب الشباب ننبه على إيه؟', '["لازم يتحط على البشرة وهي مبلولة", "ممنوع يتحط معاه مرطب", "ممكن يبهت لون الفوط والهدوم", "بيزود حب الشباب أول شهر ولازم يتوقف"]'::jsonb, 2, 'معلومة صغيرة بتفرق مع العميل وبتبين إنك فاهم.'),
  ('seed-068', 'منتجات بدون روشتة', 1, 'محلول معالجة الجفاف (ORS) يتحضر إزاي؟', '["الكيس في نص الكمية عشان يبقى أقوى", "الكيس في عصير عشان الطعم", "الكيس في ضعف الكمية عشان يتشرب أسهل", "الكيس في كمية المية المكتوبة بالظبط"]'::jsonb, 3, 'التركيز الغلط ممكن يزود الإسهال.'),
  ('seed-069', 'منتجات بدون روشتة', 2, 'نقط الأنف الملحية للرضيع مفيدة في إيه؟', '["تسليك الأنف قبل الرضاعة والنوم", "تقليل الحرارة", "علاج التهاب الأذن", "منع عدوى البرد"]'::jsonb, 0, 'آمنة وبتريح الطفل من غير أدوية.'),
  ('seed-070', 'منتجات بدون روشتة', 2, 'كلوتريمازول كريم مناسب لإيه؟', '["حب الشباب", "الفطريات الجلدية زي قدم الرياضي", "الأكزيما", "الصدفية"]'::jsonb, 1, 'مضاد فطريات موضعي.'),
  ('seed-071', 'منتجات بدون روشتة', 1, 'مريض عنده حموضة. إمتى يتاخد مضاد الحموضة الشراب؟', '["قبل الأكل بنص ساعة", "مع الأكل", "بعد الأكل بساعة أو وقت الأعراض", "على الريق الصبح"]'::jsonb, 2, 'بيعادل الحمض وقت ما يزيد بعد الأكل.'),
  ('seed-072', 'مكملات غذائية', 1, 'فيتامين د يتاخد إزاي؟', '["على الريق بمية", "مع كوباية عصير", "قبل النوم من غير أكل", "مع وجبة فيها دهون"]'::jsonb, 3, 'فيتامين د بيذوب في الدهون.'),
  ('seed-073', 'مكملات غذائية', 1, 'إمتى أحسن وقت تبدأ الست حمض الفوليك؟', '["قبل الحمل بشهر على الأقل", "من أول الشهر التالت", "أول ما تتأكد من الحمل بس", "في الثلث الأخير"]'::jsonb, 0, 'الأنبوب العصبي بيتكون في أول أسابيع الحمل.'),
  ('seed-074', 'مكملات غذائية', 1, 'عميل بياخد حديد ولاحظ إن البراز لونه غامق. نقوله إيه؟', '["يوقف الحديد فوراً", "ده طبيعي مع الحديد", "علامة نزيف ولازم طوارئ", "يقلل الجرعة للنص"]'::jsonb, 1, 'اللون الغامق متوقع، أما الأسود اللزج مع ألم أو دوخة فلازم دكتور.'),
  ('seed-075', 'مكملات غذائية', 2, 'كربونات الكالسيوم تتاخد إزاي؟', '["على الريق", "قبل النوم من غير أكل", "مع الأكل", "مع الحديد"]'::jsonb, 2, 'محتاجة حمض المعدة عشان تتمص، أما السيترات فينفع من غير أكل.'),
  ('seed-076', 'مكملات غذائية', 2, 'البيوتين بجرعات عالية ممكن يأثر على إيه؟', '["مستوى السكر", "ضغط الدم", "وظايف الكلى", "نتايج بعض التحاليل زي الغدة والقلب"]'::jsonb, 3, 'لازم يتوقف قبل التحليل بيومين وننبه المعمل.'),
  ('seed-077', 'مكملات غذائية', 1, 'مين أكتر ناس معرضين لنقص فيتامين ب12؟', '["النباتيين وكبار السن ومستخدمي الميتفورمين", "الرياضيين ومستخدمي البروتين", "مرضى الضغط", "الأطفال اللي بيشربوا لبن كتير"]'::jsonb, 0, 'ب12 موجود في المنتجات الحيوانية.'),
  ('seed-078', 'مكملات غذائية', 2, 'فيتامين أ بجرعات عالية في الحمل؟', '["مفيد لنظر الجنين", "خطر على الجنين ويتجنب", "آمن بأي جرعة", "مطلوب بجرعة عالية"]'::jsonb, 1, 'الجرعات العالية من فيتامين أ ممكن تسبب تشوهات.'),
  ('seed-079', 'مكملات غذائية', 1, 'أوميجا 3 مفيد في إيه بشكل أساسي؟', '["تقليل الكوليسترول الضار بشكل كبير", "تقليل السكر", "تقليل الدهون الثلاثية ودعم القلب", "رفع مستوى الحديد"]'::jsonb, 2, 'الأوميجا 3 بتخفض الدهون الثلاثية.'),
  ('seed-080', 'مكملات غذائية', 1, 'الزنك ممكن يفيد في إيه؟', '["خفض الضغط", "منع الأنيميا", "تحسين النوم", "دعم المناعة وتقليل مدة البرد"]'::jsonb, 3, 'خصوصاً لو بدأ بدري في البرد.'),
  ('seed-081', 'مكملات غذائية', 2, 'سترات الماغنسيوم بجرعات عالية ممكن تعمل إيه؟', '["إسهال", "إمساك", "نعاس", "حموضة"]'::jsonb, 0, 'الماغنسيوم بيسحب مية للأمعاء.'),
  ('seed-082', 'مكملات غذائية', 1, 'الفيتامينات الذائبة في الدهون هي؟', '["أ، ب، سي، د", "أ، د، هـ، ك", "ب، سي، هـ، ك", "د، سي، ب12، ك"]'::jsonb, 1, 'دي اللي بتتخزن في الجسم وممكن تعمل تسمم لو زادت.'),
  ('seed-083', 'مكملات غذائية', 2, 'عميل عايز مكمل للمفاصل. أشهر مكونات بتتطلب؟', '["ميلاتونين وماغنسيوم", "بيوتين وزنك", "جلوكوزامين وكوندرويتين", "حديد وفيتامين سي"]'::jsonb, 2, 'وكمان كولاجين وأوميجا 3 حسب الحالة.'),
  ('seed-084', 'مكملات غذائية', 1, 'الميلاتونين بيستخدم في إيه؟', '["تقليل القلق", "زيادة التركيز", "تقوية المناعة", "تنظيم النوم واضطراب السفر"]'::jsonb, 3, 'بيتاخد قبل النوم بنص ساعة.'),
  ('seed-085', 'العناية بالبشرة', 1, 'واقي الشمس يتجدد كل قد إيه؟', '["كل ساعتين وبعد العوم أو العرق", "كل 4 ساعات", "كل 6 ساعات", "مرة الصبح كفاية لو SPF 50"]'::jsonb, 0, 'الواقي بيتكسر بالشمس والعرق.'),
  ('seed-086', 'العناية بالبشرة', 1, 'الريتينول يتحط إمتى؟', '["الصبح تحت واقي الشمس", "بالليل مع واقي شمس الصبح", "بالليل مع مقشر AHA", "الصبح وبالليل"]'::jsonb, 1, 'الريتينول بيزود حساسية الجلد للشمس — ويتجنب في الحمل.'),
  ('seed-087', 'العناية بالبشرة', 1, 'بشرة دهنية. أنسب مرطب؟', '["كريم غني بزبدة الشيا", "زيت وش طبيعي", "جل خفيف خالي من الزيوت (Non-comedogenic)", "مش محتاجة ترطيب"]'::jsonb, 2, 'البشرة الدهنية برضه محتاجة ترطيب خفيف.'),
  ('seed-088', 'العناية بالبشرة', 2, 'حمض الساليسيليك (BHA) أنسب لإيه؟', '["الجفاف", "التصبغات", "الهالات السودا", "الرؤوس السودا والمسام المسدودة"]'::jsonb, 3, 'بيدوب في الدهون وبينضف المسام.'),
  ('seed-089', 'العناية بالبشرة', 1, 'الهيالورونيك أسيد بيعمل إيه؟', '["بيرطب ويشد المية للجلد", "بيقشر الجلد الميت", "بيفتح التصبغات", "بيقلل الدهون"]'::jsonb, 0, 'مرطب مناسب لكل أنواع البشرة.'),
  ('seed-090', 'العناية بالبشرة', 2, 'النياسيناميد مفيد في إيه؟', '["تقشير عميق", "تقليل الدهون والمسام وتوحيد اللون", "علاج الفطريات", "حماية من الشمس"]'::jsonb, 1, 'من أكتر المكونات المتحملة.'),
  ('seed-091', 'العناية بالبشرة', 1, 'يعني إيه واقي شمس Broad Spectrum؟', '["بيحمي من UVB بس", "بيحمي من UVA بس", "بيحمي من UVA و UVB", "مقاوم للمية والعرق"]'::jsonb, 2, 'UVA بيعمل تجاعيد وتصبغات، و UVB بيعمل حروق.'),
  ('seed-092', 'العناية بالبشرة', 1, 'إيه أهم نصيحة لعميلة عندها كلف؟', '["كريم تفتيح يومي", "تقشير أسبوعي", "كريم كورتيزون", "واقي شمس يومي حتى في البيت"]'::jsonb, 3, 'الشمس أكبر سبب لزيادة الكلف.'),
  ('seed-093', 'العناية بالبشرة', 2, 'المينوكسيديل للشعر بيبان مفعوله إمتى؟', '["بعد 3–4 شهور، وممكن تساقط زيادة في الأول", "بعد أسبوعين", "بعد شهر", "بعد سنة"]'::jsonb, 0, 'التساقط الأولي طبيعي ومعناه إن الدواء شغال.'),
  ('seed-094', 'العناية بالبشرة', 1, 'قبل استخدام منتج جديد للبشرة الحساسة؟', '["تحطه على الوش كله بكمية صغيرة", "اختبار على جزء صغير من الجلد (Patch test)", "تجربه مخلوط مع منتجها القديم", "تحطه على الإيد دقيقة وتشيله"]'::jsonb, 1, 'بيكشف الحساسية قبل ما تحصل مشكلة كبيرة.'),
  ('seed-095', 'العناية بالبشرة', 2, 'بشرة جافة جداً ومتهيجة. مكون مهم؟', '["حمض الساليسيليك", "فيتامين سي بتركيز عالي", "سيراميد", "حمض الجلايكوليك"]'::jsonb, 2, 'السيراميد بيصلح حاجز البشرة.'),
  ('seed-096', 'العناية بالبشرة', 1, 'فيتامين سي سيروم يتحط إمتى غالباً؟', '["بالليل مع الريتينول", "الصبح من غير واقي", "فوق واقي الشمس", "الصبح تحت واقي الشمس"]'::jsonb, 3, 'مضاد أكسدة بيدعم الحماية من الشمس.'),
  ('seed-097', 'خدمة العملاء', 1, 'عميل داخل متعصب ومضايق. أول حاجة تعملها؟', '["تسمعه للآخر بهدوء من غير مقاطعة", "تعتذر بسرعة وتنهي الكلام", "تحوله للمشرف على طول", "تشرحله سياسة الصيدلية الأول"]'::jsonb, 0, 'الاستماع بيهدي 80% من المشكلة.'),
  ('seed-098', 'خدمة العملاء', 1, 'العميل يدخل الصيدلية. ترحب بيه إمتى؟', '["لما تخلص العميل اللي قدامك", "أول ما يدخل بابتسامة حتى لو مشغول", "لما يقرب من الكاونتر", "لما يبدأ يتكلم"]'::jsonb, 1, 'إحساس إنك شفته بيفرق جداً.'),
  ('seed-099', 'خدمة العملاء', 1, 'عميلة طالبة منتج حساس (زي فوط أو اختبار حمل). التصرف الصح؟', '["تقول اسم المنتج عشان تتأكد", "تخلصه بسرعة من غير كيس", "تخدمها بخصوصية وتغلفه بشكل مش ظاهر", "تسألها عن الاستخدام قدام الطابور"]'::jsonb, 2, 'الخصوصية جزء من الاحترام.'),
  ('seed-100', 'خدمة العملاء', 1, 'المنتج اللي العميل عايزه خلصان. تعمل إيه؟', '["تقوله يرجع بكرة", "توجهه لصيدلية تانية", "تبيعله أقرب منتج من غير ما تشرح", "تقترح بديل مناسب أو تطلبه وتكلمه لما يوصل"]'::jsonb, 3, 'متخليش العميل يمشي من غير حل.'),
  ('seed-101', 'خدمة العملاء', 1, 'إزاي تتأكد إن العميل فهم طريقة استخدام الدواء؟', '["تخليه يعيدها وتكتبها على العلبة", "تقوله يقرا النشرة", "تشرحها مرتين", "تكتبها على الفاتورة"]'::jsonb, 0, 'الكتابة على العلبة بتمنع أخطاء كتير.'),
  ('seed-102', 'خدمة العملاء', 2, 'عميل بيسأل سؤال طبي أكبر من الصيدلية (ألم صدر مثلاً). الصح؟', '["مسكن ومتابعة", "تنصحه بالطوارئ أو الطبيب فوراً", "مضاد حموضة لأنه غالباً من المعدة", "يكشف عند الدكتور الأسبوع ده"]'::jsonb, 1, 'بعض الأعراض محتاجة تدخل عاجل.'),
  ('seed-103', 'خدمة العملاء', 1, 'طلب توصيل اتأخر. تعمل إيه؟', '["تستنى ولو اتصل تشرحله", "تبعتله رسالة بعد ما الطلب يوصل", "تكلم العميل قبل ما يكلمك وتبلغه بالمعاد الجديد", "تخلي الطيار يعتذر لما يوصل"]'::jsonb, 2, 'المبادرة بتحول الزعل لثقة.'),
  ('seed-104', 'خدمة العملاء', 1, 'طلب على الواتساب. أهم حاجة قبل التوصيل؟', '["تأكيد السعر بس", "تأكيد العنوان بس", "تبعت فوراً وتأكد بعدين", "تأكيد الأصناف والعنوان ورقم التليفون"]'::jsonb, 3, 'التأكيد بيمنع المرتجعات والزعل.'),
  ('seed-105', 'خدمة العملاء', 1, 'كبير في السن واخد أدوية كتير. إزاي تساعده؟', '["تكتب المواعيد بخط واضح وتشرح ببساطة", "تشرحله بالتفصيل العلمي", "تديله النشرات يراجعها", "تقوله يسأل الدكتور"]'::jsonb, 0, 'الوضوح بيمنع أخطاء الجرعات.'),
  ('seed-106', 'خدمة العملاء', 2, 'عميل اتخانق معاك وأنت متأكد إنك صح. التصرف الأحسن؟', '["تتنازل وتعمله اللي عايزه", "تشرح بهدوء ولو احتاج الأمر تستعين بالمشرف", "تثبتله بالدليل إنه غلطان", "ترفض تكمل النقاش"]'::jsonb, 1, 'الهدف نخسر الخناقة ونكسب العميل.'),
  ('seed-107', 'خدمة العملاء', 1, 'نداء العميل باسمه بيعمل إيه؟', '["بيخليه يشتري أكتر", "بيسرّع الخدمة", "بيحسسه بالاهتمام وبيبني علاقة", "مالوش أهمية"]'::jsonb, 2, 'العميل اللي بيتعرف بيرجع.'),
  ('seed-108', 'خدمة العملاء', 1, 'الطابور طويل والعميل مستني. تعمل إيه؟', '["تكمل من غير ما تبص له", "تسيب العميل الحالي وتخدمه", "تشاورله بإيدك يستنى", "تبص له وتقوله «ثواني وأكون معاك»"]'::jsonb, 3, 'الاعتراف بوجوده بيقلل إحساس الانتظار.'),
  ('seed-109', 'قواعد الصيدلية', 1, 'الإنسولين المقفول يتخزن إزاي؟', '["في التلاجة من 2 لـ 8 درجات من غير تجميد", "في الفريزر", "في درجة حرارة الغرفة لحد 25 درجة", "في التلاجة من 0 لـ 2 درجة عشان يفضل بارد"]'::jsonb, 0, 'التجميد بيبوظ الإنسولين.'),
  ('seed-110', 'قواعد الصيدلية', 1, 'قلم الإنسولين بعد فتحه يتخزن إزاي غالباً؟', '["في التلاجة لحد 3 شهور", "في درجة حرارة الغرفة لحد 4 أسابيع تقريباً", "في درجة حرارة الغرفة لحد أسبوع", "في التلاجة لحد ما يخلص من غير حد"]'::jsonb, 1, 'حسب النشرة — غالباً 28 يوم بعيد عن الحرارة.'),
  ('seed-111', 'قواعد الصيدلية', 1, 'يعني إيه FEFO في ترتيب الأدوية؟', '["اللي وصل الأول يتباع الأول", "اللي على الرف الأول يتباع الأول", "اللي ينتهي الأول يتباع الأول", "الأرخص يتباع الأول"]'::jsonb, 2, 'بيقلل الأدوية المنتهية.'),
  ('seed-112', 'قواعد الصيدلية', 1, 'قبل ما تسلم أي دواء لازم تتأكد من؟', '["تاريخ الصلاحية والسعر", "الصنف واسم الشركة", "السعر والكمية", "تاريخ الصلاحية والصنف والتركيز"]'::jsonb, 3, 'أخطاء التركيز من أخطر الأخطاء.'),
  ('seed-113', 'قواعد الصيدلية', 1, 'التطعيمات والأدوية المبردة وصلت. أول حاجة؟', '["تدخل التلاجة فوراً وتتسجل الحرارة", "تدخل التلاجة بعد الجرد", "تتحط على الرف لحد ما تتعد", "تتحط في الفريزر"]'::jsonb, 0, 'سلسلة التبريد لو اتكسرت الدواء ممكن يبوظ.'),
  ('seed-114', 'قواعد الصيدلية', 2, 'الأدوية المخدرة والجدول (زي الترامادول) تتصرف إزاي؟', '["بروشتة عادية", "بروشتة رسمية حسب القانون وتتسجل", "لو العميل معروف للصيدلية", "من غير تسجيل لو الكمية صغيرة"]'::jsonb, 1, 'مخالفتها مسؤولية قانونية كبيرة.'),
  ('seed-115', 'قواعد الصيدلية', 1, 'درجة حرارة تخزين أغلب الأدوية؟', '["أقل من 40 درجة", "أي درجة بس بعيد عن الشمس", "أقل من 25–30 درجة بعيد عن الشمس والرطوبة", "في التلاجة"]'::jsonb, 2, 'الحرارة والرطوبة بيقللوا فاعلية الدواء.'),
  ('seed-116', 'قواعد الصيدلية', 1, 'لقيت دواء قرب ينتهي على الرف. تعمل إيه؟', '["تبيعه بخصم من غير ما تقول", "تسيبه مكانه", "ترجعه المخزن", "تبلغ المشرف وتحطه في المقدمة أو قائمة المرتجع حسب النظام"]'::jsonb, 3, 'المتابعة بتوفر خسارة على الصيدلية.'),
  ('seed-117', 'قواعد الصيدلية', 2, 'عميل عايز مضاد حيوي من غير روشتة لكحة بسيطة. الصح؟', '["نشرح إن أغلب الكحة فيروسية ونقترح علاج للأعراض أو كشف", "نديله أموكسيسيلين 5 أيام", "نديله أزيثرومايسين 3 أيام", "نديله نص علبة"]'::jsonb, 0, 'الاستخدام الغلط بيعمل مقاومة للمضادات الحيوية.'),
  ('seed-118', 'قواعد الصيدلية', 1, 'روشتة خطها مش واضح ومش متأكد من الصنف. تعمل إيه؟', '["تصرف أقرب اسم", "تسأل الصيدلي المسؤول أو تتصل بالدكتور", "تسأل العميل يفتكر اسمه", "ترجع الروشتة من غير شرح"]'::jsonb, 1, 'التخمين في الأدوية ممنوع.'),
  ('seed-119', 'قواعد الصيدلية', 1, 'إيه أهم حاجة في نظافة الصيدلية؟', '["التنظيف آخر الوردية", "التنظيف الصبح بس", "الأرفف والكاونتر نظاف ومنظمين طول اليوم", "التنظيف آخر الأسبوع"]'::jsonb, 2, 'المكان النظيف بيبني ثقة العميل.'),
  ('seed-120', 'قواعد الصيدلية', 1, 'دواء رجع من عميل (اتصرف قبل كده). تعمل إيه؟', '["ترجع الرف لو العلبة مقفولة", "ترجع الرف لو الصلاحية بعيدة", "تتباع بخصم", "تتبع سياسة الصيدلية والمشرف — ومتتخلطش بالمخزون من غير مراجعة"]'::jsonb, 3, 'متعرفش اتخزن إزاي عند العميل.')
on conflict (seed_key) do nothing;

select 'تم ✓ — سؤال اليوم جاهز. راجع الأسئلة ووافق عليها من «بنك الأسئلة»' as result;
