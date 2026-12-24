// ═════════════════════════════════════════════════════════════════
//  صيدليات الكريم — 🤖 المساعد الذكي (supabase-ai.sql + Edge Function «ai-assist»)
//  • «اسأل عن أرقامك» — OWNERS ONLY. The owner's app gathers the numbers it already shows (sales, profit,
//    salaries, KPI, attendance, tasks) for the chosen months and sends them with the question. Supervisors and
//    employees never see this page and the function refuses anyone who is not an owner.
//  • rxRead(orderId) — used by «طلبات العملاء» to read a prescription photo (staff who may see that order).
//  Spending: every call is logged; the function stops at the monthly cap the owner sets here (default $10).
//  Uses the app's globals: sb, state, render, showToast, esc, fmtNum, isOwner, branches, branchData, withBranch,
//  getMonthData, payrollRows, getKPI, autoAtt, taskCounts, countedEmps, prevMonthKeys, monthKey, mkLabel, FIN
// ═════════════════════════════════════════════════════════════════
const AI = (() => {
  const S = {msgs: [], busy: false, months: 3, info: null, infoErr: null, infoLoading: false};
  const ERR = {
    ai_cap: 'وصلنا للحد الشهري للمساعد الذكي. تقدر ترفع الحد من «الإعدادات» تحت.',
    ai_off: 'المساعد الذكي متوقف من الإعدادات.',
    owner_only: 'للمالك فقط.',
    not_signed_in: 'سجّل الدخول من جديد.',
    not_allowed: 'مش مسموح لك بالطلب ده.',
    no_image: 'الطلب ده مفيهوش صورة.',
    ai_not_installed: 'المساعد الذكي لسه متركّبش (شغّل supabase-ai.sql).',
    ai_key: 'مفتاح Claude مش متسجل أو غلط (ANTHROPIC_API_KEY في Supabase Secrets).',
    ai_busy: 'الخدمة مشغولة دلوقتي، جرّب كمان دقيقة.',
    ai_refused: 'المساعد اعتذر عن قراءة الصورة دي.',
    ai_failed: 'المساعد مقدرش يرد، جرّب تاني.',
    cust_limit: 'خلصت أسئلة النهارده، جرّب بكرة.',
  };
  const errText = (c) => ERR[c] || 'حصل خطأ، جرّب تاني.';
  const canUse = () => isOwner() && !state.viewAs;

  // the Edge Function; returns the JSON or throws Error(code)
  async function call(body) {
    const {data, error} = await sb.functions.invoke('ai-assist', {body});
    if (error) {
      let code = 'server';
      try { const j = await error.context.json(); code = j.error || code; } catch {}
      if (!error.context) code = 'not_deployed';
      throw new Error(code);
    }
    return data;
  }

  // ---------------------------------------------------------------- owner: the app's numbers for the AI
  const r0 = (x) => Math.round(+x || 0);
  function context(n) {
    const mk = monthKey(), mks = prevMonthKeys(mk, n), ids = Object.keys(branchData || {});
    const out = {
      اليوم: new Date().toLocaleDateString('ar-EG'), الشهر_المفتوح: mkLabel(mk),
      ملاحظة: 'شهر الرواتب من 26 للشهر السابق إلى 25. hrs=ساعات، sal=المرتب الأساسي، comm=العمولة، bonus=مكافآت، pen=خصومات، wd=سحب، net=الصافي، kpi من 100، late=مرات التأخير، bigLate=تأخير كبير، forgot=نسيان انصراف، days=أيام الحضور، tasks=المهام (done/total/late).',
      الفروع: [],
    };
    for (const b of ids) {
      out.الفروع.push(withBranch(b, () => ({
        id: b, name: branchName(b),
        months: mks.map((k) => {
          const md = getMonthData(k), fig = FIN?.figures?.(b, k, false), pr = payrollRows(k), t = {};
          taskCounts(k, countedEmps(k)).forEach((c) => { t[c.id] = c; });
          return {
            month: mkLabel(k), sales: r0(md.sales), gross_profit: md.gp == null ? null : r0(md.gp), net_profit: md.np == null ? null : r0(md.np),
            finance_net_sales: fig?.sales != null ? r0(fig.sales) : undefined,
            commission_pool: r0(pr.commData?.pool),
            employees: pr.rows.map(({e, hrs, sal, comm, bt, pt, wd, net}) => {
              const a = autoAtt(e.id, k), tc = t[e.id];
              return {id: e.id, name: e.name, hrs: Math.round((+hrs || 0) * 10) / 10, sal: r0(sal), comm: r0(comm), bonus: r0(bt), pen: r0(pt), wd: r0(wd), net: r0(net),
                sales: r0(md.empSales?.[e.id]), kpi: (() => { try { return Math.round(getKPI(e.id, k)); } catch { return null; } })(),
                days: a?.days, late: a?.late, bigLate: a?.big, forgot: a ? a.forgot + a.fixed : undefined,
                tasks: tc && tc.total ? `${tc.done}/${tc.total}${tc.late ? ` (${tc.late} متأخرة)` : ''}` : undefined};
            }),
          };
        }),
      })));
    }
    return JSON.stringify(out);
  }

  async function ask(q) {
    q = String(q || '').trim(); if (!q || S.busy) return;
    S.msgs.push({role: 'user', content: q}); S.busy = true; render();
    try {
      const d = await call({mode: 'owner', context: context(S.months), messages: S.msgs.filter((m) => !m.err).map(({role, content}) => ({role, content}))});
      S.msgs.push({role: 'assistant', content: d.answer + (d.truncated ? '\n\n(الرد اتقطع — اسأل سؤال أصغر)' : '')});
    } catch (e) {
      S.msgs[S.msgs.length - 1].err = true; // the failed question is not sent again with the next one
      S.msgs.push({role: 'assistant', content: e.message === 'not_deployed' ? 'الدالة «ai-assist» لسه متنشرتش على Supabase.' : errText(e.message), err: true});
    }
    S.busy = false; S.info = null; render();
    setTimeout(() => { const el = document.getElementById('ai-log'); if (el) el.scrollTop = el.scrollHeight; }, 30);
  }

  // safe little markdown: escape first, then **bold**, lists, tables, line breaks
  function md(s) {
    const lines = esc(s).split('\n'), out = []; let tbl = null, list = null;
    const flush = () => {
      if (tbl) { const rows = tbl.filter((r) => !/^\|?\s*:?-{2,}/.test(r)); out.push(`<div class="table-wrap"><table>${rows.map((r, i) => `<tr>${r.replace(/^\||\|$/g, '').split('|').map((c) => i ? `<td>${c.trim()}</td>` : `<th>${c.trim()}</th>`).join('')}</tr>`).join('')}</table></div>`); tbl = null; }
      if (list) { out.push(`<ul style="margin:4px 0;padding-inline-start:20px">${list.map((x) => `<li>${x}</li>`).join('')}</ul>`); list = null; }
    };
    for (const l of lines) {
      if (/^\s*\|.*\|\s*$/.test(l)) { if (list) flush(); (tbl = tbl || []).push(l.trim()); continue; }
      const li = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(l);
      if (li) { if (tbl) flush(); (list = list || []).push(li[1]); continue; }
      flush();
      const h = /^#{1,4}\s+(.*)$/.exec(l);
      out.push(h ? `<div style="font-weight:800;margin-top:6px">${h[1]}</div>` : l.trim() ? `<div>${l}</div>` : '<div style="height:6px"></div>');
    }
    flush();
    return out.join('').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  }

  async function loadInfo() {
    if (S.infoLoading) return; S.infoLoading = true;
    const {data, error} = await sb.rpc('owner_ai_info');
    S.infoLoading = false; S.info = error ? null : data; S.infoErr = error ? (/owner_ai_info|function/.test(error.message) ? 'missing' : error.message) : null;
    if (state.page === 'ai') render();
  }

  const SUGGEST = ['قارن مبيعات الفروع آخر 3 شهور', 'مين أكتر موظف اتأخر الشهر ده؟', 'نسبة المرتبات من المبيعات كام في كل فرع؟', 'مين أعلى KPI وليه؟', 'إيه أكتر حاجة محتاجة انتباه الشهر ده؟'];

  function page() {
    if (!canUse()) return `<div class="card" style="text-align:center;color:var(--text2);padding:36px">🔒 هذه الصفحة للمالك فقط</div>`;
    if (!S.info && !S.infoErr) loadInfo();
    const i = S.info, st = i?.settings || {}, cap = +st.monthly_cap_usd || 0, used = +i?.month_cost || 0, pct = cap ? Math.min(100, used / cap * 100) : 0;
    const usd = (x) => '$' + (+x || 0).toFixed(2);
    const feat = {owner: 'أسئلة المالك', rx: 'قراءة الروشتات', cust: 'مساعد العملاء'};
    return `
<div class="card" style="margin-bottom:16px;background:var(--bg3)"><div style="font-size:13px;color:var(--text2);line-height:1.9">
  🤖 اسأل بالعربي عن أرقام الصيدليات: المبيعات، الأرباح، المرتبات، الحضور والتأخير، KPI، المهام. المساعد بيقرأ نفس الأرقام اللي في التطبيق ومبيغيّرش أي حاجة.
  <br>🔒 الصفحة دي للمالك فقط. بيانات العملاء الصحية مش بتتبعت هنا.</div></div>
<div class="card" style="margin-bottom:16px">
  <div class="section-header" style="flex-wrap:wrap;gap:8px"><h3>💬 اسأل عن أرقامك</h3>
    <div style="display:flex;gap:8px;align-items:center;font-size:13px">البيانات:
      <select id="ai-months" class="form-control" style="width:auto">${[1, 3, 6, 12].map((n) => `<option value="${n}"${S.months === n ? ' selected' : ''}>${n === 1 ? 'الشهر ده' : `آخر ${n} شهور`}</option>`).join('')}</select>
      ${S.msgs.length ? '<button class="btn btn-outline btn-sm" id="ai-clear">🧹 محادثة جديدة</button>' : ''}</div></div>
  <div id="ai-log" style="max-height:55vh;overflow:auto;display:flex;flex-direction:column;gap:10px;padding:4px">
    ${S.msgs.length ? S.msgs.map((m) => m.role === 'user'
      ? `<div style="align-self:flex-start;max-width:85%;background:var(--accent);color:#fff;padding:10px 14px;border-radius:14px 14px 14px 4px;white-space:pre-wrap">${esc(m.content)}</div>`
      : `<div class="ai-ans" style="align-self:flex-end;max-width:92%;background:var(--bg3);padding:10px 14px;border-radius:14px 14px 4px 14px;line-height:1.8;${m.err ? 'color:var(--danger)' : ''}">${md(m.content)}</div>`).join('')
      : `<div style="color:var(--text2);font-size:13px">جرّب:</div><div style="display:flex;flex-wrap:wrap;gap:8px">${SUGGEST.map((s) => `<button class="btn btn-outline btn-sm" data-ai-q="${esc(s)}">${esc(s)}</button>`).join('')}</div>`}
    ${S.busy ? '<div style="align-self:flex-end;color:var(--text2)">🤖 بيفكّر…</div>' : ''}
  </div>
  <div style="display:flex;gap:8px;margin-top:12px">
    <textarea id="ai-q" class="form-control" rows="2" placeholder="اكتب سؤالك… (Enter للإرسال)" style="flex:1;resize:vertical"${S.busy ? ' disabled' : ''}></textarea>
    <button class="btn btn-primary" id="ai-send"${S.busy ? ' disabled' : ''}>إرسال</button></div>
</div>
<div class="card">
  <div class="section-header"><h3>⚙️ الإعدادات والتكلفة</h3></div>
  ${S.infoErr === 'missing' ? '<div style="color:var(--text2)">شغّل ملف supabase-ai.sql الأول.</div>' : !i ? loadingHTML : `
  <div style="font-size:14px;margin-bottom:6px">المستخدم الشهر ده: <b>${usd(used)}</b> من <b>${usd(cap)}</b></div>
  <div style="height:10px;background:var(--bg3);border-radius:6px;overflow:hidden;margin-bottom:10px"><div style="height:100%;width:${pct}%;background:${pct >= 90 ? 'var(--danger)' : pct >= 70 ? 'var(--warning,#f59e0b)' : 'var(--success)'}"></div></div>
  <div style="font-size:13px;color:var(--text2);margin-bottom:14px">${Object.entries(i.by_feature || {}).map(([k, v]) => `${feat[k] || k}: ${v.n} مرة · ${usd(v.cost)}`).join(' — ') || 'مفيش استخدام الشهر ده'}</div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;align-items:center">
    <label><input type="checkbox" id="ai-s-enabled"${st.enabled ? ' checked' : ''}> تشغيل المساعد الذكي</label>
    <label><input type="checkbox" id="ai-s-owner"${st.owner_chat ? ' checked' : ''}> أسئلة المالك</label>
    <label><input type="checkbox" id="ai-s-rx"${st.rx_reader ? ' checked' : ''}> قراءة صور الروشتات</label>
    <label><input type="checkbox" id="ai-s-cust"${st.cust_helper ? ' checked' : ''}> مساعد تطبيق العملاء</label>
    <label>الحد الشهري ($) <input type="number" min="0" step="1" id="ai-s-cap" class="form-control" value="${cap}" style="width:100px;display:inline-block"></label>
    <label>أسئلة العميل في اليوم <input type="number" min="0" max="200" id="ai-s-cl" class="form-control" value="${+st.cust_daily_limit || 0}" style="width:80px;display:inline-block"></label>
  </div>
  <div style="margin-top:12px"><button class="btn btn-primary btn-sm" id="ai-s-save">💾 حفظ</button></div>
  <div style="font-size:12px;color:var(--text2);margin-top:10px;line-height:1.8">لما الاستخدام يوصل للحد، المساعد بيقف لحد أول الشهر الجاي. التكلفة تقريبية ومحسوبة من عدد الكلمات (التوكنز).</div>`}
</div>`;
  }

  function nav(groups) {
    if (!canUse()) return groups;
    const at = groups.findIndex((g) => g.group === 'حسابي');
    groups.splice(at < 0 ? groups.length : at, 0, {group: '🤖 المساعد الذكي', items: [{id: 'ai', icon: '🤖', label: 'اسأل عن أرقامك'}]});
    return groups;
  }
  const label = (p) => p === 'ai' ? '🤖 المساعد الذكي' : '';
  const renderPage = (p) => p === 'ai' ? page() : '';

  function bind() {
    if (state.page !== 'ai') return;
    const q = document.getElementById('ai-q');
    document.getElementById('ai-send')?.addEventListener('click', () => ask(q.value));
    q?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(q.value); } });
    document.querySelectorAll('[data-ai-q]').forEach((b) => b.addEventListener('click', () => ask(b.dataset.aiQ)));
    document.getElementById('ai-months')?.addEventListener('change', (e) => { S.months = +e.target.value; });
    document.getElementById('ai-clear')?.addEventListener('click', () => { S.msgs = []; render(); });
    document.getElementById('ai-s-save')?.addEventListener('click', async (e) => {
      const v = (id) => document.getElementById(id);
      e.target.disabled = true;
      const {data, error} = await sb.rpc('owner_ai_settings', {p: {enabled: v('ai-s-enabled').checked, owner_chat: v('ai-s-owner').checked, rx_reader: v('ai-s-rx').checked,
        cust_helper: v('ai-s-cust').checked, monthly_cap_usd: +v('ai-s-cap').value || 0, cust_daily_limit: +v('ai-s-cl').value || 0}});
      if (error) { showToast('❌ ' + error.message); e.target.disabled = false; return; }
      S.info = data; showToast('✅ اتحفظ'); render();
    });
    const log = document.getElementById('ai-log'); if (log) log.scrollTop = log.scrollHeight;
  }

  // ---------------------------------------------------------------- prescription photo reader (custstaff.js)
  async function rxRead(orderId, again) { return await call({mode: 'rx', order_id: orderId, again: !!again}); }
  function rxHTML(r) {
    if (!r) return '';
    if (!r.readable) return `<div style="color:var(--text2)">🤖 الصورة مش واضحة أو مش روشتة — راجعها بنفسك.</div>`;
    const conf = {high: '', medium: ' <span class="badge" style="background:#fef3c7;color:#92400e">متوسط</span>', low: ' <span class="badge" style="background:#fee2e2;color:#991b1b">غير واضح</span>'};
    return `<div class="table-wrap"><table style="font-size:13px"><thead><tr><th>الدواء</th><th>التركيز</th><th>الشكل</th><th>الجرعة</th><th>كام مرة</th><th>المدة</th></tr></thead><tbody>
      ${(r.items || []).map((x) => `<tr><td style="font-weight:700;direction:ltr;text-align:right">${esc(x.name)}${conf[x.confidence] || ''}</td><td dir="ltr" style="text-align:right">${esc(x.strength || '—')}</td><td>${esc(x.form || '—')}</td><td>${esc(x.dose || '—')}</td><td>${esc(x.frequency || '—')}</td><td>${esc(x.duration || '—')}</td></tr>`).join('')}</tbody></table></div>
      ${r.notes ? `<div style="font-size:13px;margin-top:6px">📝 ${esc(r.notes)}</div>` : ''}
      ${(r.warnings || []).map((w) => `<div style="font-size:13px;color:var(--danger);margin-top:4px">⚠️ ${esc(w)}</div>`).join('')}
      <div style="font-size:11px;color:var(--text2);margin-top:6px">🤖 قراءة آلية للمساعدة فقط — الصيدلي لازم يراجع الروشتة الأصلية قبل الصرف.</div>`;
  }

  return {nav, label, renderPage, bind, rxRead, rxHTML, errText, reset: () => { S.msgs = []; S.info = null; S.infoErr = null; }};
})();
