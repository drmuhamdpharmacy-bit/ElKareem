// ════════════════════════════════════════════════════════════════════
//  صيدليات الكريم — استيراد التقرير الشهري من Dawatech (للمالك فقط)
//  One Excel file (26 → 25) brings:
//    • sheet «المبيعات اليومية»: a row per day (column «التاريخ») and a column per Dawatech branch
//      → written into each branch's daily sales of the pay month (the month total follows the days).
//    • sheet «العملاء»: «الاسم» + «رقم الهاتف» (+ كود Dawatech, النقاط, إجمالي المشتريات, …)
//      → crm_dawatech_sync (supabase-dawatech-monthly.sql): points and spend, new customers added.
//  Employee sales (empSales) are NEVER touched: they stay manual.
//  Loaded BEFORE the main script; uses its globals (state, sb, branches, branchData, monthlyData, …) when it runs.
// ════════════════════════════════════════════════════════════════════
const DWT = (() => {
  let S = null;                       // {file, days:{branchCol:{iso:value}}, cols:[…], customers:[…], map:{col:branchId}, busy, result, error}
  const MAP_KEY = 'dwt_branch_map';

  // ---------------------------------------------------------------- reading the file
  const clean = s => String(s ?? '').replace(/[‎‏‪-‮]/g, '').trim();
  const toEn = s => clean(s).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٫]/g, '.').replace(/[٬،,]/g, '');
  const pad = n => String(n).padStart(2, '0');
  function toIso(v) {
    if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
    if (typeof v === 'number' && v > 20000 && v < 80000) {           // Excel serial date
      const d = XLSX.SSF.parse_date_code(v); return d ? `${d.y}-${pad(d.m)}-${pad(d.d)}` : null;
    }
    const s = toEn(v).split(/[ T]/)[0];
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);           // 26/11/2026 (day first, as in Egypt)
    if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
    return null;
  }
  function toNum(v) {
    if (typeof v === 'number') return v;
    const s = toEn(v).replace(/[^\d.\-]/g, '');
    return s === '' || isNaN(+s) ? null : +s;
  }
  function findHeader(grid, test) { return grid.slice(0, 10).findIndex(r => test(r.map(clean))); }

  function parseDaily(grid) {
    const hi = findHeader(grid, r => r.some(c => c === 'التاريخ' || c === 'اليوم'));
    if (hi < 0) return null;
    const h = grid[hi].map(clean), dc = h.includes('التاريخ') ? h.indexOf('التاريخ') : h.indexOf('اليوم');
    const cols = h.map((c, i) => ({c, i})).filter(x => x.i !== dc && x.c && !/إجمال|الاجمال|المجموع|يوم الأسبوع|^اليوم$/.test(x.c));
    const days = {}; cols.forEach(x => { days[x.c] = {}; });
    grid.slice(hi + 1).forEach(r => {
      const iso = toIso(r[dc]); if (!iso) return;
      cols.forEach(x => { const n = toNum(r[x.i]); if (n !== null && n >= 0) days[x.c][iso] = Math.round(n * 100) / 100; });
    });
    const used = cols.map(x => x.c).filter(c => Object.keys(days[c]).length);
    return used.length ? {cols: used, days} : null;
  }

  function parseCustomers(grid) {
    const hi = findHeader(grid, r => r.some(c => c === 'الاسم') && r.some(c => /الهاتف|التليفون|الموبايل/.test(c)));
    if (hi < 0) return null;
    const h = grid[hi].map(clean), col = (...re) => h.findIndex(x => re.some(r => r.test(x)));
    const ix = {dawatech_id: col(/dawatech/i, /^كود/, /^رقم العميل/), name: h.indexOf('الاسم'), phone: col(/الهاتف|التليفون|الموبايل/),
      area: col(/^المنطقة/), notes: col(/^ملاحظات/), points: col(/النقاط/), spend: col(/إجمالي المشتريات|اجمالي المشتريات/),
      invoices: col(/عدد الفواتير/), last_purchase: col(/آخر شراء|اخر شراء/), branch: col(/^الفرع/)};
    return grid.slice(hi + 1).map(r => {
      const g = k => ix[k] >= 0 ? r[ix[k]] : '';
      return {dawatech_id: toEn(g('dawatech_id')), name: clean(g('name')), phone: toEn(g('phone')).replace(/\s/g, ''),
        area: clean(g('area')), notes: clean(g('notes')), points: toNum(g('points')), spend: toNum(g('spend')),
        invoices: toNum(g('invoices')), last_purchase: toIso(g('last_purchase')), branchCol: clean(g('branch'))};
    }).filter(o => o.name.length >= 2);
  }

  async function readFile(file) {
    await loadScript(XLSX_LIB);
    const wb = XLSX.read(await file.arrayBuffer(), {type: 'array', cellDates: true});
    let daily = null, customers = null;
    for (const name of wb.SheetNames) {
      const grid = XLSX.utils.sheet_to_json(wb.Sheets[name], {header: 1, raw: true, defval: ''});
      if (!daily) daily = parseDaily(grid);
      if (!customers) customers = parseCustomers(grid);
    }
    return {daily, customers};
  }

  // ---------------------------------------------------------------- branch mapping (Dawatech name → app branch)
  const appBranches = () => Object.keys(branchData).map(id => ({id, name: branchName(id)}));
  const norm = s => clean(s).toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[^\p{L}\p{N}]/gu, '');
  function guess(col, saved) {
    if (saved[col] && branchData[saved[col]]) return saved[col];
    const n = norm(col), list = appBranches();
    const hit = list.find(b => norm(b.name) === n || norm(b.id) === n) || list.find(b => n && (norm(b.name).includes(n) || n.includes(norm(b.name))));
    if (hit) return hit.id;
    const num = (col.match(/\d+/) || [])[0];                            // "EL KAREEM 2" ↔ a branch named with 2
    const byNum = num && list.filter(b => (b.name.match(/\d+|[٠-٩]+/g) || []).map(toEn).includes(num));
    return byNum && byNum.length === 1 ? byNum[0].id : '';
  }

  // ---------------------------------------------------------------- what the import will change
  const mdFor = b => b === state.branch ? monthlyData : (branchData[b].monthly_data || (branchData[b].monthly_data = {}));
  function existingDaily(md, mk) {
    const out = {};
    Object.entries((md[mk] || {}).daily || {}).forEach(([k, v]) => { const iso = dailyIso(mk, k); if (iso) out[iso] = +v || 0; });
    return out;
  }
  function plan() {
    const per = {};                     // branchId → {days, total, changed, months:Set}
    (S.daily?.cols || []).forEach(col => {
      const b = S.map[col]; if (!b) return;
      const p = per[b] || (per[b] = {days: 0, total: 0, changed: 0, months: new Set(), cols: []}); p.cols.push(col);
      Object.entries(S.daily.days[col]).forEach(([iso, v]) => {
        const mk = payMonthKeyOf(iso), old = existingDaily(mdFor(b), mk)[iso];
        p.days++; p.total += v; p.months.add(mk); if (old !== undefined && old !== v) p.changed++;
      });
    });
    return per;
  }
  function period() {                   // pay month most of the days belong to → 'YYYY-MM'
    const count = {};
    (S.daily?.cols || []).forEach(col => Object.keys(S.daily.days[col]).forEach(iso => { const k = payMonthKeyOf(iso); count[k] = (count[k] || 0) + 1; }));
    const mk = Object.keys(count).sort((a, b) => count[b] - count[a])[0] || monthKey();
    const [y, m] = mk.split('-').map(Number);
    return {mk, label: `${MONTHS_AR[m]} ${y}`, text: `${y}-${pad(m + 1)}`};
  }

  // ---------------------------------------------------------------- applying
  function applyDaily() {
    const touched = new Set();
    (S.daily?.cols || []).forEach(col => {
      const b = S.map[col]; if (!b) return;
      const md = mdFor(b);
      Object.entries(S.daily.days[col]).forEach(([iso, v]) => {
        const mk = payMonthKeyOf(iso);
        const d = md[mk] || (md[mk] = {sales: 0, gp: 0, np: 0, hours: {}, empSales: {}});
        if (!touched.has(b + '|' + mk)) { d.daily = existingDaily(md, mk); touched.add(b + '|' + mk); }   // old day-number keys → dates
        d.daily[iso] = v;
      });
    });
    touched.forEach(t => {
      const [b, mk] = t.split('|'), d = mdFor(b)[mk];
      d.sales = Math.round(Object.values(d.daily).reduce((s, v) => s + v, 0) * 100) / 100;   // same rule as «حفظ المبيعات اليومية»
    });
    return touched.size;
  }
  async function applyCustomers(per) {
    const rows = (S.customers || []).map(c => ({dawatech_id: c.dawatech_id, name: c.name, phone: c.phone, area: c.area, notes: c.notes,
      points: c.points, spend: c.spend, invoices: c.invoices, last_purchase: c.last_purchase, branch: S.map[c.branchCol] || null}));
    const tot = {added: 0, updated: 0, conflicts: 0, skipped: 0};
    for (let i = 0; i < rows.length; i += 250) {
      S.progress = `العملاء ${Math.min(i + 250, rows.length)} / ${rows.length}`; draw();
      const {data, error} = await sb.rpc('crm_dawatech_sync', {p_rows: rows.slice(i, i + 250), p_period: per.text});
      if (error) throw error;
      Object.keys(tot).forEach(k => { tot[k] += data[k] || 0; });
    }
    Object.keys(cache).forEach(k => { if (k.startsWith('crm_')) delete cache[k]; });
    return tot;
  }
  async function run() {
    const per = period(), p = plan(), changed = Object.values(p).reduce((s, x) => s + x.changed, 0);
    const msg = `استيراد تقرير ${per.label}؟\n• المبيعات اليومية لـ ${Object.keys(p).length} فرع` +
      (changed ? `\n• سيتم استبدال ${changed} يوم مسجّل بقيمة مختلفة` : '') +
      (S.customers?.length ? `\n• ${S.customers.length} عميل (النقاط والمشتريات)` : '') + '\nمبيعات الموظفين لن تتغير.';
    if (!confirm(msg)) return;
    S.busy = true; S.error = ''; draw();
    const res = {};
    try {
      if (S.daily) { res.months = applyDaily(); S.progress = 'حفظ المبيعات اليومية…'; draw(); await saveAll(); res.dailyOk = state.syncStatus !== 'error'; }
      if (S.customers?.length) res.cust = await applyCustomers(per);
      S.result = res;
    } catch (e) {
      console.error(e);
      S.error = /crm_dawatech_sync/.test(e.message || '') || e.code === 'PGRST202'
        ? 'قاعدة البيانات لم تُجهّز بعد: شغّل ملف supabase-dawatech-monthly.sql في Supabase ثم أعد استيراد شيت العملاء.'
        : 'تعذّر الاستيراد: ' + (e.message || e);
      S.result = res;
    }
    S.busy = false; S.progress = ''; draw(); render();
  }

  // ---------------------------------------------------------------- dialog (its own overlay: the app's modal is untouched)
  function el() { return document.getElementById('dwt-overlay'); }
  function open() { S = {}; if (!el()) document.body.insertAdjacentHTML('beforeend', '<div class="modal-overlay" id="dwt-overlay"></div>'); draw(); }
  function close() { S = null; el()?.remove(); }
  function draw() {
    const o = el(); if (!o || !S) return;
    let body = `<div class="form-group"><label>ملف التقرير الشهري (Excel)</label><input type="file" id="dwt-file" accept=".xlsx,.xls,.csv"${S.busy ? ' disabled' : ''}>${S.file ? `<div style="font-size:12px;color:var(--text2);margin-top:4px">📄 ${esc(S.file)}</div>` : ''}</div>
      <p style="color:var(--text2);font-size:12px;line-height:1.8">يقرأ شيت «المبيعات اليومية» (عمود «التاريخ» وعمود لكل فرع) وشيت «العملاء» («الاسم» و«رقم الهاتف» و«النقاط»…). <b>مبيعات الموظفين لا تتغير</b> — تبقى يدوية.</p>`;
    if (S.error) body += `<div style="color:var(--danger);font-size:13px;margin:10px 0">⚠️ ${esc(S.error)}</div>`;
    if (S.result) {
      const r = S.result, c = r.cust;
      body += `<div class="card-sm" style="margin-top:10px;line-height:2;font-size:13px">
        ${r.months !== undefined ? `${r.dailyOk ? '✅' : '⚠️'} المبيعات اليومية: ${r.dailyOk ? 'تم الحفظ' : 'لم تُحفظ في السحابة — تحقق من الإنترنت'} (${r.months} شهر/فرع)<br>` : ''}
        ${c ? `✅ العملاء: ${c.added} جديد، ${c.updated} تم تحديث نقاطهم${c.conflicts ? `، ${c.conflicts} لهم كود Dawatech مختلف (راجعهم)` : ''}${c.skipped ? `، ${c.skipped} بدون اسم` : ''}` : ''}</div>`;
    } else if (S.daily || S.customers) {
      const per = period(), p = plan(), list = appBranches();
      if (S.daily) body += `<h4 style="margin:14px 0 8px">🏢 فروع Dawatech ← فروع التطبيق</h4>
        ${S.daily.cols.map(col => `<div style="display:flex;gap:8px;align-items:center;margin-bottom:6px"><span style="flex:1;font-weight:700" dir="auto">${esc(col)}</span>
          <select data-dwt-map="${esc(col)}" style="flex:1"><option value="">— تجاهل —</option>${list.map(b => `<option value="${esc(b.id)}"${S.map[col] === b.id ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>`).join('')}
        <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>الفرع</th><th>الأيام</th><th>الإجمالي</th><th>أيام ستتغير</th></tr></thead><tbody>
        ${Object.entries(p).map(([b, x]) => `<tr><td style="font-weight:700">${esc(branchName(b))}${x.cols.length > 1 ? ' <span class="badge badge-red">أكثر من عمود!</span>' : ''}</td><td>${x.days}</td><td>${fmtNum(x.total)} ج.م</td><td>${x.changed ? `<span class="badge badge-gold">${x.changed}</span>` : '—'}</td></tr>`).join('') || '<tr><td colspan="4" style="color:var(--text3)">اختر فرعاً لكل عمود</td></tr>'}
        </tbody></table></div>`;
      body += `<div style="margin-top:12px;font-size:13px;line-height:1.9">📅 الشهر: <b>${esc(per.label)}</b> (${esc(payRangeLabel(...per.mk.split('-').map(Number)))})<br>
        🧑‍⚕️ العملاء في الملف: <b>${S.customers?.length || 0}</b>${S.customers?.length ? ` — بدون هاتف: ${S.customers.filter(c => !c.phone).length}` : ' (لا يوجد شيت عملاء)'}</div>`;
    }
    const can = !S.busy && !S.result && (S.daily || S.customers?.length) && !Object.values(plan()).some(x => x.cols.length > 1);
    o.innerHTML = `<div class="modal" style="max-width:640px"><div class="modal-header"><h3>📥 استيراد التقرير الشهري من Dawatech</h3><button class="modal-close" id="dwt-close">✕</button></div>
      ${body}${S.progress ? `<div style="margin-top:10px;color:var(--text2)">⏳ ${esc(S.progress)}</div>` : ''}
      <div class="modal-footer"><button class="btn btn-ghost" id="dwt-cancel">${S.result ? 'إغلاق' : 'إلغاء'}</button>${S.result ? '' : `<button class="btn btn-primary" id="dwt-go"${can ? '' : ' disabled'}>استيراد</button>`}</div></div>`;
  }
  async function onFile(file) {
    if (!file) return;
    try {
      const {daily, customers} = await readFile(file);
      if (!daily && !customers) { S = {error: 'لم أجد شيت «المبيعات اليومية» (عمود التاريخ) ولا شيت «العملاء» (الاسم + رقم الهاتف) في الملف.'}; draw(); return; }
      const saved = ls(MAP_KEY) || {}, map = {};
      [...(daily?.cols || []), ...new Set((customers || []).map(c => c.branchCol).filter(Boolean))].forEach(c => { map[c] = guess(c, saved); });
      S = {file: file.name, daily, customers, map}; draw();
    } catch (e) { console.error(e); S = {error: 'تعذّر قراءة الملف: ' + e.message}; draw(); }
  }

  document.addEventListener('click', e => {
    if (e.target.closest('#dwt-import-btn')) { if (isOwner()) open(); return; }
    if (!S) return;
    if (e.target.id === 'dwt-overlay' || e.target.closest('#dwt-close') || e.target.closest('#dwt-cancel')) { if (!S.busy) close(); return; }
    if (e.target.closest('#dwt-go')) run();
  });
  document.addEventListener('change', e => {
    if (!S) return;
    if (e.target.id === 'dwt-file') onFile(e.target.files[0]);
    const col = e.target.dataset?.dwtMap;
    if (col !== undefined) { S.map[col] = e.target.value; const saved = ls(MAP_KEY) || {}; saved[col] = e.target.value; lss(MAP_KEY, saved); draw(); }
  });

  return {
    button: () => isOwner() ? `<button class="btn btn-ghost btn-sm" id="dwt-import-btn" title="المبيعات اليومية لكل الفروع + نقاط العملاء — مبيعات الموظفين لا تتغير">📥 استيراد تقرير Dawatech</button>` : '',
    _test: {toIso, toNum, parseDaily, parseCustomers},
  };
})();
