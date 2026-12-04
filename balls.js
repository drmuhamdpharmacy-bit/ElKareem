// ═════════════════════════════════════════════════════════════════
//  صيدليات الكريم — كرات الكريم 🎱 (supabase-balls.sql)
//  🟢 6 working days in a row without lateness over the grace → cancels one 11–30 min lateness day
//  🔵 3 tasks in a row scored 85+ → 50 EGP bonus
//  🟡 1st in the branch KPI when the pay month ends (or from an owner) → 200 EGP or cancels up to 3 lateness days
//  Max 2 of a colour per pay month (hand-given balls do not count), each ball lasts 60 days, owners approve every use.
//  The owner's app works out who has which ball and saves it (ball_state); employees only request using one.
//  Uses the app's globals: sb, state, render, showToast, esc, errMsg, branchData, attDays, withBranch, autoAtt ...
// ═════════════════════════════════════════════════════════════════
const BALLS = (() => {
  const FROM = '2026-12-05', CAP = 2, LIFE = 60, STREAK = 6, BLUE_RUN = 3, BLUE_MIN = 85;
  const COL = {
    G: {icon: '🟢', name: 'الكرة الخضراء', short: 'خضراء', c: '#15803d', bg: '#dcfce7', bd: '#86efac'},
    B: {icon: '🔵', name: 'الكرة الزرقاء', short: 'زرقاء', c: '#1d4ed8', bg: '#dbeafe', bd: '#93c5fd'},
    Y: {icon: '🟡', name: 'الكرة الذهبية', short: 'ذهبية', c: '#a16207', bg: '#fef9c3', bd: '#fde047'},
  };
  const S = {req: [], events: [], states: {}, loaded: false, loadedAt: 0, my: null, myLoading: false, myErr: null, timer: null, computing: false, busy: false};
  const add = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const today = () => S.today || todayCairo(); // S.today: tests only
  const cDate = (ts) => (ts ? cairo(ts).date : '');
  const dm = (d) => { const [, m, x] = String(d).split('-'); return `${+x}/${+m}`; };
  const money = (n) => fmtNum(Math.round((+n || 0) * 100) / 100, 2);

  // ---------------------------------------------------------------- data (owners + supervisors)
  async function loadStaff() {
    if (!isStaff()) return;
    const {data, error} = await sb.rpc('ball_requests_list');
    if (error) { console.warn('balls', error.message); return; }
    S.req = data.requests || []; S.events = data.events || []; S.states = data.states || {}; S.loaded = true; S.loadedAt = Date.now();
  }
  const approved = (empId) => S.req.filter((r) => r.status === 'approved' && r.emp_id === empId);

  // effects on the payslip: approved lateness waivers (by day) and approved bonuses (in the pay month of the approval)
  function lateDays(empId, mk) {
    if (!S.loaded) return [];
    return approved(empId).filter((r) => r.use === 'late').flatMap((r) => (r.days || []).filter((d) => payMonthKeyOf(d) === mk).map((d) => ({date: d, ball: r.color})));
  }
  function bonusList(empId, mk) {
    if (!S.loaded) return [];
    return approved(empId).filter((r) => r.use === 'bonus' && r.branch === state.branch && payMonthKeyOf(cDate(r.decided_at)) === mk)
      .map((r) => ({name: `${COL[r.color].icon} ${COL[r.color].name}`, amount: +r.amount, visible: true, ball: true}));
  }

  // ---------------------------------------------------------------- who has which ball (owner's app)
  const live = (b, k, cur) => (b === state.branch ? cur : (branchData[b] || {})[k]);
  const empsOf = (b) => live(b, 'employees', employeesAll) || [];
  const empRecIn = (b, id) => empsOf(b).find((e) => e.id === id);
  function people() {
    const out = {};
    Object.keys(branchData).forEach((b) => empsOf(b).forEach((e) => {
      if (e.home || e.leftMk) return;
      out[e.id] = {id: e.id, name: e.name, branch: b};
    }));
    return out;
  }
  function capOk(balls, color, day) {
    const mk = payMonthKeyOf(day);
    return balls.filter((x) => x.color === color && !x.manual && payMonthKeyOf(x.at) === mk).length < CAP;
  }
  function greenFor(id, t) {
    const days = {};
    Object.keys(branchData).forEach((b) => {
      const e = empRecIn(b, id); if (!e) return;
      const cfg = branchCfg(b);
      Object.keys(attDays).filter((k) => k.startsWith(b + '|')).forEach((k) => (attDays[k] || []).forEach((r) => {
        if (r.emp_id !== id || r.day < FROM || r.day > t) return;
        if (r.day === t && r.open) return; // still at work today
        const mk = payMonthKeyOf(r.day), x = lateMinutesFor(r.first_in, e.scheduledTime, cfg.grace);
        let st = 'good';
        if (r.forgot || r.fixed) st = 'break';
        else if (x > 0) {
          if (lateFreeOf(mk, b).some((z) => z.date === r.day)) st = 'good';
          else if (excusesOf(id, mk, b).some((z) => z.date === r.day)) st = 'pause';
          else st = 'break';
        }
        const rank = {good: 0, pause: 1, break: 2};
        if (!days[r.day] || rank[st] > rank[days[r.day]]) days[r.day] = st;
      }));
    });
    const balls = []; let streak = 0;
    Object.keys(days).sort().forEach((d) => {
      const st = days[d];
      if (st === 'break') { streak = 0; return; }
      if (st === 'pause') return;
      streak++;
      if (streak >= STREAK) {
        if (capOk(balls, 'G', d)) balls.push({id: `G:${id}:${d}`, color: 'G', at: d, why: `${STREAK} أيام حضور منتظم متتالية (حتى ${dm(d)})`});
        streak = 0;
      }
    });
    return {balls, streak};
  }
  function blueFor(id) {
    const list = [];
    Object.keys(branchData).forEach((b) => Object.values(live(b, 'missions', missions) || {}).forEach((arr) => (arr || []).forEach((m) => {
      if (m.empId !== id || typeof m.score !== 'number') return;
      const d = (m.scoredAt ? cDate(m.scoredAt) : (m.due || m.start || '')).slice(0, 10);
      if (d >= FROM) list.push({d, id: m.id, score: m.score, title: m.title});
    })));
    list.sort((a, b) => (a.d === b.d ? (a.id < b.id ? -1 : 1) : a.d < b.d ? -1 : 1));
    const balls = []; let run = 0;
    list.forEach((m) => {
      if (m.score < BLUE_MIN) { run = 0; return; }
      if (++run >= BLUE_RUN) {
        if (capOk(balls, 'B', m.d)) balls.push({id: `B:${id}:${m.id}`, color: 'B', at: m.d, why: `${BLUE_RUN} مهام متتالية بتقييم ${BLUE_MIN}+ (آخرها «${String(m.title || '').slice(0, 40)}»)`});
        run = 0;
      }
    });
    return balls;
  }
  function goldAll(t) {
    const out = {}, last = payMonthOf(t);
    Object.keys(branchData).forEach((b) => {
      let [y, m] = payMonthKeyOf(FROM).split('-').map(Number);
      while (y * 12 + m < last.y * 12 + last.m) {
        const mk = `${y}-${m}`, end = payPeriod(y, m).to;
        if (add(end, LIFE) >= add(t, -30)) withBranch(b, () => {
          const ord = mkOrd(mk), list = (employeesAll || []).filter((e) => !e.leftMk || mkOrd(e.leftMk) >= ord);
          let best = 0, top = [];
          list.forEach((e) => { const k = getKPI(e.id, mk); if (k > best) { best = k; top = [e]; } else if (k === best && k > 0) top.push(e); });
          if (best > 0) top.forEach((e) => (out[e.id] = out[e.id] || []).push({id: `Y:${e.id}:${b}:${mk}`, color: 'Y', at: end, why: `الأول في KPI ${branchName(b)} — ${mkLabel(mk)} (${best})`}));
        });
        if (++m > 11) { m = 0; y++; }
      }
    });
    return out;
  }
  function eligibleFor(id, t) {
    const mk = payMonthKeyOf(t), out = [];
    Object.keys(branchData).forEach((b) => withBranch(b, () => {
      const e = (employeesAll || []).find((x) => x.id === id); if (!e) return;
      const a = autoAtt(id, mk, b, e); if (!a) return;
      const cfg = branchCfg(b), per = Math.round(((+e.hourRate || 0) / 26) * cfg.shift * 100) / 100;
      a.lateList.filter((x) => x.cls === 'mid' || x.cls === 'big').forEach((x) => out.push({
        date: x.day, min: x.min, cls: x.cls, branch: b,
        save: Math.round((x.cls === 'big' ? per * cfg.late_big_pen : a.mid > cfg.late_free ? per * cfg.late_mid_pen : 0) * 100) / 100,
      }));
    }));
    return out.sort((a, b) => (a.date < b.date ? -1 : 1));
  }
  async function ensureYears(t) {
    const ys = [...new Set([payMonthOf(t).y, payMonthOf(add(t, -75)).y])];
    await Promise.all(Object.keys(branchData).flatMap((b) => ys.filter((y) => !attDays[`${b}|${y}`]).map((y) => loadAttDays(b, y).catch((e) => console.warn('balls att', e)))));
  }
  async function compute(force) {
    if (!isOwner() || !S.loaded || S.computing) return;
    S.computing = true;
    try {
      const t = today(); if (t < FROM && !force) return;
      await ensureYears(t);
      const ppl = people(), gold = goldAll(t), revoked = new Set(S.events.filter((e) => e.kind === 'revoke').map((e) => e.ball_id)), next = {};
      Object.values(ppl).forEach((p) => {
        const g = greenFor(p.id, t);
        const manual = S.events.filter((e) => e.kind === 'grant' && e.emp_id === p.id)
          .map((e) => ({id: `M:${e.id}`, color: e.color, at: cDate(e.at), why: `🎁 من ${e.by_name || 'المالك'}: ${e.note || ''}`, manual: true}));
        const yb = []; (gold[p.id] || []).sort((a, b) => (a.at < b.at ? -1 : 1)).forEach((x) => { if (capOk(yb, 'Y', x.at)) yb.push(x); });
        const balls = [...g.balls, ...blueFor(p.id), ...yb, ...manual]
          .filter((x) => !revoked.has(x.id) && x.at >= add(t, -150))
          .map((x) => ({...x, expires: add(x.at, LIFE)}))
          .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
        next[p.id] = {name: p.name, branch: p.branch, streak: g.streak, balls, eligible: eligibleFor(p.id, t)};
      });
      if (stableStr(next) !== stableStr(S.states)) {
        const {error} = await sb.rpc('ball_state_save', {p_state: next});
        if (error) throw error;
        S.states = next;
        if (state.page === 'balls') render();
      }
    } catch (e) { console.warn('balls compute', e); } finally { S.computing = false; }
  }
  function afterSave() { if (!isOwner()) return; clearTimeout(S.timer); S.timer = setTimeout(() => compute(), 4000); }
  async function onLogin() { if (isOwner()) setTimeout(() => compute(), 1500); }

  // ---------------------------------------------------------------- ball status
  function status(ball, reqs, t) {
    const r = reqs.find((x) => x.ball_id === ball.id && (x.status === 'pending' || x.status === 'approved'));
    if (r) return {k: r.status === 'approved' ? 'used' : 'pending', r};
    if (ball.expires < t) return {k: 'expired'};
    return {k: 'ok'};
  }
  const ST = {ok: ['✨ متاحة', '#15803d'], pending: ['⏳ بانتظار موافقة المالك', '#b45309'], used: ['✅ استُخدمت', '#64748b'], expired: ['⌛ انتهت', '#94a3b8']};
  const useText = (r) => (r.use === 'bonus' ? `مكافأة ${money(r.amount)} ج.م` : `إلغاء خصم تأخير ${(r.days || []).map(dm).join('، ')}`);
  function chip(ball, st, extra) {
    const c = COL[ball.color] || COL.G, s = ST[st.k];
    return `<div style="border:1px solid ${c.bd};background:${st.k === 'ok' ? c.bg : 'var(--bg3)'};border-radius:12px;padding:10px 12px;min-width:200px;flex:1;opacity:${st.k === 'expired' ? .6 : 1}">
      <div style="display:flex;align-items:center;gap:8px"><span style="font-size:22px">${c.icon}</span><div style="flex:1"><div style="font-weight:800;color:${c.c}">${c.name}</div>
      <div style="font-size:11px;color:var(--text3)">من ${dm(ball.at)} · تنتهي ${dm(ball.expires)}</div></div></div>
      <div style="font-size:12px;color:var(--text2);margin:6px 0">${esc(ball.why || '')}</div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap"><span style="font-size:12px;font-weight:700;color:${s[1]}">${s[0]}${st.r ? ' — ' + esc(useText(st.r)) : ''}</span>${extra || ''}</div></div>`;
  }
  const rulesHTML = () => `<details style="margin-top:10px"><summary style="cursor:pointer;font-size:13px;color:var(--accent3);font-weight:700">ما هي الكرات وكيف أحصل عليها؟</summary>
    <div style="font-size:13px;line-height:1.9;color:var(--text2);margin-top:8px">
    🟢 <b>الخضراء</b>: ${STREAK} أيام عمل متتالية بدون تأخير أكثر من ${branchCfg().grace} دقائق وبدون نسيان تسجيل الانصراف (إذن التأخير المقبول يوقف العدّ ولا يكسره) — تلغي خصم يوم تأخير واحد (من ${branchCfg().grace + 1} إلى ${branchCfg().late_mid_max} دقيقة).<br>
    🔵 <b>الزرقاء</b>: ${BLUE_RUN} مهام متتالية بتقييم ${BLUE_MIN} أو أكثر — مكافأة 50 ج.م.<br>
    🟡 <b>الذهبية</b>: الأول في KPI الفرع عند نهاية الشهر — مكافأة 200 ج.م أو إلغاء خصم حتى 3 أيام تأخير.<br>
    • بحد أقصى ${CAP} كرة من كل لون في الشهر · كل كرة صالحة ${LIFE} يوماً · إلغاء التأخير لأيام الشهر الحالي فقط · المالك يوافق على كل استخدام.</div></details>`;

  // ---------------------------------------------------------------- employee card («أدائي الشهري»)
  async function loadMine() {
    if (S.myLoading) return; S.myLoading = true;
    try { const {data, error} = await sb.rpc('my_balls'); if (error) throw error; S.my = data || {state: null, requests: []}; S.myErr = null; }
    catch (e) { S.myErr = errMsg(e); S.my = S.my || {state: null, requests: []}; } finally { S.myLoading = false; render(); }
  }
  function myCard(empId) {
    if (!state.user || empId !== state.user.empId) return '';
    if (!S.my) { if (!S.myLoading && !S.myErr) setTimeout(loadMine, 0); return `<div class="card" style="margin-top:16px"><h3>🎱 كراتي</h3><div style="color:var(--text3);font-size:13px;margin-top:8px">⏳ جاري التحميل…</div></div>`; }
    const t = today(), st = S.my.state, reqs = S.my.requests || [];
    const head = `<div class="section-header"><h3>🎱 كراتي</h3><button class="btn btn-ghost btn-sm" id="ball-my-refresh">🔄</button></div>`;
    if (!st) return `<div class="card" style="margin-top:16px">${head}<div style="color:var(--text2);font-size:13px">${t < FROM ? `🚀 نظام الكرات يبدأ يوم ${dm(FROM)} — حافظ على حضورك ومهامك من الآن!` : 'لا توجد كرات بعد — سيتم احتسابها تلقائياً.'}</div>${rulesHTML()}</div>`;
    const dots = Array.from({length: STREAK}, (_, i) => `<span style="width:26px;height:26px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:13px;background:${i < st.streak ? '#22c55e' : 'var(--bg3)'};border:1px solid ${i < st.streak ? '#16a34a' : 'var(--border)'};color:#fff">${i < st.streak ? '✓' : ''}</span>`).join('');
    const balls = (st.balls || []).slice().reverse(), shown = balls.filter((b) => status(b, reqs, t).k !== 'expired' || b.expires >= add(t, -30));
    const decided = reqs.filter((r) => r.status !== 'pending').slice(0, 5);
    return `<div class="card" style="margin-top:16px">${head}
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px"><span style="font-weight:800">🔥 ${st.streak} من ${STREAK}</span><div style="display:flex;gap:4px">${dots}</div><span style="font-size:12px;color:var(--text3)">أيام حضور منتظم متتالية للكرة الخضراء</span></div>
      ${shown.length ? `<div style="display:flex;gap:10px;flex-wrap:wrap">${shown.map((b) => {
        const s = status(b, reqs, t);
        const btn = s.k === 'ok' ? `<button class="btn btn-primary btn-sm" data-ball-use="${esc(b.id)}">استخدم</button>` : s.k === 'pending' ? `<button class="btn btn-ghost btn-sm" data-ball-cancel="${s.r.id}">إلغاء الطلب</button>` : '';
        return chip(b, s, btn);
      }).join('')}</div>` : `<div style="color:var(--text3);font-size:13px">لا توجد كرات حالياً — استمر وستحصل على أول كرة 💪</div>`}
      ${decided.length ? `<div style="margin-top:12px;font-size:12px;color:var(--text2)">${decided.map((r) => `<div style="padding:4px 0;border-top:1px dashed var(--border)">${COL[r.color].icon} ${esc(useText(r))} — ${r.status === 'approved' ? '<b style="color:#15803d">تمت الموافقة</b>' : `<b style="color:#dc2626">مرفوض</b>${r.note ? ': ' + esc(r.note) : ''}`}</div>`).join('')}</div>` : ''}
      ${S.myErr ? `<div style="color:#dc2626;font-size:12px;margin-top:8px">${esc(S.myErr)}</div>` : ''}
      ${rulesHTML()}</div>`;
  }

  // ---------------------------------------------------------------- modals
  function modal(m) {
    if (m.type === 'ball-use') {
      const st = (S.my || {}).state || {}, b = (st.balls || []).find((x) => x.id === m.ball); if (!b) return '';
      const c = COL[b.color], el = (st.eligible || []).filter((d) => b.color === 'Y' || d.cls === 'mid');
      const taken = new Set(((S.my || {}).requests || []).filter((r) => r.status !== 'rejected').flatMap((r) => r.days || []));
      const days = el.filter((d) => !taken.has(d.date));
      const dayRows = (type) => days.length ? days.map((d) => `<label style="display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;margin-bottom:6px;cursor:pointer">
          <input type="${type}" name="ball-day" value="${d.date}"><div style="flex:1"><div><b>${dm(d.date)}</b> — تأخير ${d.min} دقيقة ${d.cls === 'big' ? '<span class="badge badge-red">أكثر من ' + branchCfg().late_mid_max + ' د</span>' : ''}</div>
          <div style="font-size:12px;color:var(--text2);margin-top:2px">${d.save > 0 ? 'يوفّر ' + money(d.save) + ' ج.م' : 'لم يُخصم بعد (ضمن المسموح) — يحميك لو زاد التأخير'}</div></div></label>`).join('')
        : `<div style="color:var(--text3);font-size:13px;padding:8px">لا توجد أيام تأخير مناسبة في هذا الشهر.</div>`;
      let body = '';
      if (b.color === 'G') body = `<div style="font-size:13px;color:var(--text2);margin-bottom:8px">اختر يوم تأخير واحد (${branchCfg().grace + 1}–${branchCfg().late_mid_max} دقيقة) من هذا الشهر لإلغاء خصمه:</div>${dayRows('radio')}`;
      else if (b.color === 'B') body = `<div style="font-size:15px;padding:12px;background:${c.bg};border-radius:10px;text-align:center">مكافأة <b>50 ج.م</b> تُضاف لكشف راتب هذا الشهر بعد موافقة المالك</div>`;
      else body = `<label style="display:flex;gap:8px;align-items:center;padding:10px;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;cursor:pointer"><input type="radio" name="ball-y" value="bonus" checked> 💰 مكافأة <b>200 ج.م</b></label>
          <label style="display:flex;gap:8px;align-items:center;padding:10px;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;cursor:pointer"><input type="radio" name="ball-y" value="late"> ⏰ إلغاء خصم حتى 3 أيام تأخير</label>
          <div id="ball-y-days" style="display:none">${dayRows('checkbox')}</div>`;
      return `<div class="modal-header"><h3>${c.icon} استخدام ${c.name}</h3><button class="modal-close" id="modal-cancel">✕</button></div>${body}
        <div style="font-size:12px;color:var(--text3);margin-top:8px">سيصل الطلب للمالك للموافقة — ولو رُفض ترجع لك الكرة.</div>
        <div class="modal-footer"><button class="btn btn-ghost" id="modal-cancel-2">إلغاء</button><button class="btn btn-primary" id="ball-use-send">إرسال الطلب</button></div>`;
    }
    if (m.type === 'ball-grant') {
      const ppl = Object.values(people()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
      return `<div class="modal-header"><h3>🎁 إعطاء كرة</h3><button class="modal-close" id="modal-cancel">✕</button></div>
        <div class="form-group"><label>الموظف</label><select id="ball-g-emp">${ppl.map((p) => `<option value="${esc(p.id)}"${p.id === m.emp ? ' selected' : ''}>${esc(p.name)} — ${esc(branchName(p.branch))}</option>`).join('')}</select></div>
        <div class="form-group"><label>اللون</label><select id="ball-g-color">${Object.entries(COL).map(([k, c]) => `<option value="${k}">${c.icon} ${c.name}</option>`).join('')}</select></div>
        <div class="form-group"><label>السبب (يظهر للموظف)</label><input id="ball-g-note" type="text" placeholder="مثال: مجهود ممتاز في الجرد"></div>
        <div style="font-size:12px;color:var(--text3)">الكرة اليدوية لا تُحسب ضمن حد الـ ${CAP} كرات في الشهر وصالحة ${LIFE} يوماً.</div>
        <div class="modal-footer"><button class="btn btn-ghost" id="modal-cancel-2">إلغاء</button><button class="btn btn-primary" id="ball-g-save">إعطاء الكرة</button></div>`;
    }
    return '';
  }

  // ---------------------------------------------------------------- owner page «🎱 الكرات»
  function renderPage(p) {
    if (p !== 'balls') return '';
    if (!isOwner()) return `<div class="card">هذه الصفحة للمالك فقط</div>`;
    if (!S.loaded) return `<div class="card" style="text-align:center;color:var(--text3);padding:30px">⏳ جاري التحميل… (لو استمرت الرسالة: شغّل ملف supabase-balls.sql في Supabase)</div>`;
    const t = today(), mk = monthKey(), name = (id) => (S.states[id] || {}).name || id;
    const pend = S.req.filter((r) => r.status === 'pending');
    const appr = S.req.filter((r) => r.status === 'approved' && payMonthKeyOf(cDate(r.decided_at)) === mk);
    const cost = appr.filter((r) => r.use === 'bonus').reduce((s, r) => s + (+r.amount || 0), 0), lateN = appr.filter((r) => r.use === 'late').reduce((s, r) => s + (r.days || []).length, 0);
    const reqRow = (r) => {
      const el = ((S.states[r.emp_id] || {}).eligible || []);
      const det = r.use === 'late' ? (r.days || []).map((d) => { const x = el.find((z) => z.date === d); return `${dm(d)}${x ? ` (${x.min} د${x.save ? ' · ' + money(x.save) + ' ج.م' : ''})` : ''}`; }).join('، ') : `${money(r.amount)} ج.م`;
      return `<tr><td><b>${esc(r.emp_name || name(r.emp_id))}</b><div style="font-size:11px;color:var(--text3)">${esc(branchName(r.branch))}</div></td><td>${COL[r.color].icon} ${COL[r.color].short}</td>
        <td>${r.use === 'bonus' ? '💰 مكافأة' : '⏰ إلغاء تأخير'}<div style="font-size:12px;color:var(--text2)">${esc(det)}</div></td><td style="font-size:12px">${dm(cDate(r.created_at))}</td>
        <td style="white-space:nowrap"><button class="btn btn-primary btn-sm" data-ball-ok="${r.id}">✅ موافقة</button> <button class="btn btn-ghost btn-sm" data-ball-no="${r.id}">❌ رفض</button></td></tr>`;
    };
    const ppl = Object.entries(S.states).sort((a, b) => String(a[1].name).localeCompare(String(b[1].name), 'ar'));
    const empRow = ([id, st]) => {
      const live = (st.balls || []).map((b) => ({b, s: status(b, S.req.filter((r) => r.emp_id === id), t)})).filter((x) => x.s.k === 'ok' || x.s.k === 'pending');
      return `<tr><td><b>${esc(st.name)}</b><div style="font-size:11px;color:var(--text3)">${esc(branchName(st.branch))}</div></td>
        <td>🔥 ${st.streak || 0}/${STREAK}</td>
        <td>${live.length ? live.map((x) => `<span style="display:inline-flex;align-items:center;gap:4px;border:1px solid ${COL[x.b.color].bd};background:${COL[x.b.color].bg};border-radius:20px;padding:2px 8px;margin:2px;font-size:12px" title="${esc(x.b.why)} — تنتهي ${dm(x.b.expires)}">${COL[x.b.color].icon} ${dm(x.b.at)}${x.s.k === 'pending' ? ' ⏳' : ` <button data-ball-revoke="${esc(x.b.id)}" style="border:0;background:none;cursor:pointer;color:#dc2626;font-size:12px" title="سحب الكرة">✕</button>`}</span>`).join('') : '<span style="color:var(--text3);font-size:12px">—</span>'}</td>
        <td><button class="btn btn-ghost btn-sm" data-ball-give="${esc(id)}">🎁 كرة</button></td></tr>`;
    };
    const hist = [...S.req.filter((r) => r.status !== 'pending').map((r) => ({at: r.decided_at, txt: `${COL[r.color].icon} ${esc(r.emp_name || name(r.emp_id))} — ${esc(useText(r))} — ${r.status === 'approved' ? '✅ موافقة' : '❌ رفض' + (r.note ? ': ' + esc(r.note) : '')} (${esc(r.decided_by || '')})`})),
      ...S.events.map((e) => ({at: e.at, txt: e.kind === 'grant' ? `🎁 ${esc(name(e.emp_id))} — ${COL[e.color]?.icon || ''} ${COL[e.color]?.name || ''} — ${esc(e.note || '')} (${esc(e.by_name || '')})` : `↩️ سحب كرة من ${esc(name(e.emp_id))} — ${esc(e.note || '')} (${esc(e.by_name || '')})`}))]
      .sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 30);
    return `<div style="display:flex;gap:8px;justify-content:flex-end;margin-bottom:12px;flex-wrap:wrap"><button class="btn btn-ghost btn-sm" id="ball-recalc">🔄 تحديث وإعادة الحساب</button><button class="btn btn-primary btn-sm" data-ball-give="">🎁 إعطاء كرة</button></div>
      ${t < FROM ? `<div class="card" style="margin-bottom:16px;background:#eff6ff;border:1px solid #bfdbfe">🚀 نظام الكرات يبدأ يوم ${dm(FROM)} — الأيام والمهام قبل هذا التاريخ لا تُحسب.</div>` : ''}
      <div class="grid-3" style="margin-bottom:16px">
        <div class="stat-card"><div class="sc-label">طلبات بانتظارك</div><div class="sc-val" style="color:#b45309">${pend.length}</div></div>
        <div class="stat-card"><div class="sc-label">مكافآت الكرات — ${mkLabel(mk)}</div><div class="sc-val" style="color:var(--success)">${money(cost)}<span style="font-size:11px"> ج.م</span></div></div>
        <div class="stat-card"><div class="sc-label">أيام تأخير أُلغي خصمها — ${mkLabel(mk)}</div><div class="sc-val">${lateN}</div></div></div>
      <div class="card" style="margin-bottom:16px"><h3 style="margin-bottom:12px">⏳ طلبات استخدام الكرات</h3>${pend.length ? `<div class="table-wrap"><table><thead><tr><th>الموظف</th><th>الكرة</th><th>الاستخدام</th><th>التاريخ</th><th></th></tr></thead><tbody>${pend.map(reqRow).join('')}</tbody></table></div>` : '<div style="color:var(--text3);font-size:13px">لا توجد طلبات حالياً ✓</div>'}</div>
      <div class="card" style="margin-bottom:16px"><h3 style="margin-bottom:12px">👥 كرات الموظفين</h3>${ppl.length ? `<div class="table-wrap"><table><thead><tr><th>الموظف</th><th>سلسلة الحضور</th><th>الكرات المتاحة</th><th></th></tr></thead><tbody>${ppl.map(empRow).join('')}</tbody></table></div>` : '<div style="color:var(--text3);font-size:13px">لم يتم الحساب بعد — اضغط «تحديث وإعادة الحساب».</div>'}</div>
      <div class="card" style="margin-bottom:16px"><h3 style="margin-bottom:12px">📜 السجل</h3>${hist.length ? hist.map((h) => `<div style="font-size:13px;padding:6px 0;border-bottom:1px dashed var(--border)"><span style="color:var(--text3);font-size:11px">${dm(cDate(h.at))}</span> ${h.txt}</div>`).join('') : '<div style="color:var(--text3);font-size:13px">لا يوجد شيء بعد</div>'}</div>
      <div class="card">${rulesHTML().replace('<details', '<details open')}</div>`;
  }
  const label = (p) => (p === 'balls' ? '🎱 الكرات' : '');
  function nav(groups) {
    if (!isOwner()) return groups;
    const n = S.req.filter((r) => r.status === 'pending').length;
    const item = {id: 'balls', icon: '🎱', label: 'الكرات', badge: n || ''};
    const g = groups.find((x) => x.group === 'تحليلات');
    if (g) g.items.push(item); else groups.push({group: 'تحليلات', items: [item]});
    return groups;
  }

  // ---------------------------------------------------------------- actions
  async function run(fn, ok) {
    if (S.busy) return; S.busy = true;
    try { await fn(); if (ok) showToast(ok); } catch (e) { showToast(errMsg(e), 'error'); } finally { S.busy = false; }
  }
  async function ownerRefresh(recalc) {
    await loadStaff(); render();
    if (recalc) { await compute(true); render(); }
  }
  function bind() {
    const $ = (id) => document.getElementById(id);
    $('ball-my-refresh')?.addEventListener('click', () => { S.my = null; S.myErr = null; loadMine(); });
    document.querySelectorAll('[data-ball-use]').forEach((b) => b.onclick = () => { state.modal = {type: 'ball-use', ball: b.dataset.ballUse}; render(); });
    document.querySelectorAll('[data-ball-cancel]').forEach((b) => b.onclick = () => { if (confirm('إلغاء الطلب؟ الكرة ترجع متاحة.')) run(async () => { const {error} = await sb.rpc('ball_cancel_request', {p_id: +b.dataset.ballCancel}); if (error) throw error; await loadMine(); }, 'تم إلغاء الطلب'); });
    const mm = state.modal;
    if (mm && mm.type === 'ball-use') {
      document.querySelectorAll('input[name="ball-y"]').forEach((r) => r.onchange = () => { $('ball-y-days').style.display = document.querySelector('input[name="ball-y"]:checked').value === 'late' ? '' : 'none'; });
      document.querySelectorAll('input[name="ball-day"][type="checkbox"]').forEach((c) => c.onchange = () => { if (document.querySelectorAll('input[name="ball-day"]:checked').length > 3) { c.checked = false; showToast('بحد أقصى 3 أيام', 'error'); } });
      $('ball-use-send')?.addEventListener('click', () => {
        const b = ((S.my || {}).state.balls || []).find((x) => x.id === mm.ball); if (!b) return;
        let use = 'bonus', days = [];
        if (b.color === 'G' || (b.color === 'Y' && document.querySelector('input[name="ball-y"]:checked')?.value === 'late')) {
          use = 'late'; days = [...document.querySelectorAll('input[name="ball-day"]:checked')].map((x) => x.value);
          if (!days.length) { showToast('اختر يوم التأخير', 'error'); return; }
        }
        run(async () => {
          const {error} = await sb.rpc('ball_request', {p_ball: b.id, p_use: use, p_days: days}); if (error) throw error;
          state.modal = null; await loadMine();
        }, 'تم إرسال الطلب للمالك ✓');
      });
    }
    if (mm && mm.type === 'ball-grant') $('ball-g-save')?.addEventListener('click', () => {
      const note = $('ball-g-note').value.trim(); if (note.length < 2) { showToast('اكتب السبب', 'error'); return; }
      run(async () => {
        const {error} = await sb.rpc('ball_grant', {p_emp: $('ball-g-emp').value, p_color: $('ball-g-color').value, p_note: note}); if (error) throw error;
        state.modal = null; await ownerRefresh(true);
      }, 'تم إعطاء الكرة ✓ — سيصل إشعار للموظف');
    });
    const prev = S.lastPage; S.lastPage = state.page;
    if (state.page !== 'balls' || !isOwner()) return;
    if (prev !== 'balls' || !S.loaded || Date.now() - S.loadedAt > 60000) { S.loadedAt = Date.now(); loadStaff().then(render); } // fresh requests every time the page opens
    $('ball-recalc')?.addEventListener('click', () => run(() => ownerRefresh(true), 'تم التحديث ✓'));
    document.querySelectorAll('[data-ball-give]').forEach((b) => b.onclick = () => { state.modal = {type: 'ball-grant', emp: b.dataset.ballGive}; render(); });
    const decide = (id, st, note) => run(async () => {
      const {error} = await sb.rpc('ball_decide', {p_id: +id, p_status: st, p_note: note || null}); if (error) throw error;
      await loadStaff(); render(); saveAll(); // payslips pick up the bonus / cancelled lateness
    }, st === 'approved' ? 'تمت الموافقة ✓ — تم تحديث كشف الراتب' : 'تم الرفض وإبلاغ الموظف');
    document.querySelectorAll('[data-ball-ok]').forEach((b) => b.onclick = () => decide(b.dataset.ballOk, 'approved'));
    document.querySelectorAll('[data-ball-no]').forEach((b) => b.onclick = () => { const n = prompt('سبب الرفض (يظهر للموظف):'); if (n === null) return; if (n.trim().length < 2) { showToast('سبب الرفض مطلوب', 'error'); return; } decide(b.dataset.ballNo, 'rejected', n.trim()); });
    document.querySelectorAll('[data-ball-revoke]').forEach((b) => b.onclick = () => { const n = prompt('سبب سحب الكرة:'); if (n === null) return; if (n.trim().length < 2) { showToast('السبب مطلوب', 'error'); return; }
      run(async () => { const {error} = await sb.rpc('ball_revoke', {p_ball: b.dataset.ballRevoke, p_note: n.trim()}); if (error) throw error; await ownerRefresh(true); }, 'تم سحب الكرة'); });
  }

  return {loadStaff, lateDays, bonusList, compute, afterSave, onLogin, myCard, modal, renderPage, label, nav, bind, S};
})();
