// ════════════════════════════════════════════════════════════════════
//  صيدليات الكريم — «طلبات العملاء» (staff side of the customer app, customer.html)
//  Orders from customers → everyone checked in at the branch («أنا هتابعه»), account check at the
//  counter («تأكيد الحساب»), the 5% coupon, new password, and (owner) the customer page settings.
//  Server: supabase-customers.sql (staff_cust_* functions). Uses the app's globals.
// ════════════════════════════════════════════════════════════════════
const CUST = (() => {
  const S = {orders: {}, loading: {}, missing: false, found: undefined, coupon: null, timer: null, newCount: 0, zoom: null, img: {}, rx: {}, findPhone: '', couponCode: '', dirty: false,
    rc: {}, rcMissing: false, rcPhone: '', rcFound: null, rimg: {}, reward: null, rewardCode: '', health: null, ph: null, phLoading: false, phMissing: false, dl: null, dlFrom: '', dlTo: ''};
  const isStaffRole = () => state.user && (['owner', 'senior', 'employee'].includes(state.user.role) || (typeof kioskActing === 'function' && kioskActing()));   // + «شاشة الحضور» with a picked employee
  const KIND = {refill: '🛍️ علاج شهري', prescription: '📄 روشتة', consult: '💬 استشارة', other: '🛍️ طلب'};
  const STATUS = {new: ['جديد — لم يستلمه أحد', 'badge-red'], taken: ['قيد التنفيذ', 'badge-gold'], done: ['تم', 'badge-green'], cancelled: ['ملغي', 'badge-gray']};
  const SERVICES = ['قياس ضغط', 'قياس سكر', 'قياس سكر و ضغط', 'قياس ضغط منزلي', 'قياس سكر منزلي', 'حقن', 'حقن منزلية', 'جلسات نيبولايزر', 'تركيب كانيولا / محاليل',
    'قياس الوزن والطول', 'قياس نسبة الأكسجين', 'قياس درجة الحرارة', 'غيار على الجروح', 'استشارة صيدلي', 'استشارة عناية بالبشرة والشعر', 'استشارة تغذية',
    'متابعة الأدوية الشهرية', 'توصيل للمنازل', 'تحاليل سريعة', 'مستلزمات طبية', 'مستلزمات الأم والطفل'];
  const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const waNum = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.startsWith('0') ? '2' + d : d; };
  // 🤖 AI reading of a prescription photo (ai.js): a button, then the medicines table for the pharmacist to check
  const rxBox = (id) => { const x = S.rx[id];
    if (!x) return `<div><button class="btn btn-ghost btn-sm" style="margin-top:6px" data-cust-rx="${id}">🤖 اقرأ الروشتة</button></div>`;
    if (x.loading) return '<div style="margin-top:6px;color:var(--text2);font-size:13px">🤖 بيقرأ الروشتة…</div>';
    if (x.err) return `<div style="margin-top:6px;font-size:13px;color:var(--danger)">${esc(x.err)} <button class="btn btn-ghost btn-xs" data-cust-rx="${id}">جرّب تاني</button></div>`;
    return `<div style="margin-top:8px;border:1px solid var(--border);border-radius:10px;padding:8px 10px;background:var(--bg2,transparent)">${AI.rxHTML(x.r)}
      <button class="btn btn-ghost btn-xs" style="margin-top:4px" data-cust-rx="${id}" data-again="1">🔄 اقرأها تاني</button></div>`; };
  const ago = (t) => { const m = Math.round((Date.now() - new Date(t)) / 60000); return m < 1 ? 'الآن' : m < 60 ? `منذ ${m} د` : m < 1440 ? `منذ ${Math.round(m / 60)} س` : new Date(t).toLocaleDateString('ar-EG', {day: 'numeric', month: 'short'}); };
  const errText = (e) => {
    const m = String((e && e.message) || e);
    if (/not_allowed/.test(m)) return 'غير مسموح لك بهذا الإجراء';
    if (/not_found/.test(m)) return 'غير موجود';
    if (/weak_password/.test(m)) return 'كلمة المرور 6 أحرف أو أرقام على الأقل';
    if (/function .* does not exist|schema cache/i.test(m)) return 'شغّل ملف supabase-customers.sql في Supabase أولاً';
    return m;
  };

  // ---------------------------------------------------------------- data
  // the 30-second refresh must not redraw the page while an input is in use (it wiped what was typed)
  const busyTyping = () => { const a = document.activeElement; return S.dirty || !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && document.getElementById('app')?.contains(a) && !a.closest('.modal')); };
  async function load(branch, force, quiet) {
    if (!branch || (!force && (S.orders[branch] || S.loading[branch]))) return;
    S.loading[branch] = true;
    const {data, error} = await sb.rpc('staff_cust_orders', {p_branch: branch});
    S.loading[branch] = false;
    if (error) { if (/does not exist|schema cache/i.test(error.message)) S.missing = true; S.orders[branch] = []; }
    else { S.missing = false; S.orders[branch] = data || []; }
    const rc = await sb.rpc('staff_cust_receipts', {p_branch: branch});
    if (rc.error) { S.rcMissing = true; S.rc[branch] = []; } else { S.rcMissing = false; S.rc[branch] = rc.data || []; }
    S.newCount = (S.orders[state.branch] || []).filter((o) => o.status === 'new').length + (S.rc[state.branch] || []).filter((x) => x.status === 'pending').length;
    if (!state.modal && !(quiet && busyTyping())) render();
  }
  function onLogin() {
    S.orders = {}; S.rc = {}; S.found = undefined; S.coupon = null; S.reward = null; S.rcFound = null;
    if (!isStaffRole()) return;
    load(state.branch, true);
    clearInterval(S.timer);
    S.timer = setInterval(() => { if (state.user && (state.page === 'cust_orders' || !S.orders[state.branch])) load(state.branch, true, true); }, 30000);
  }
  function reset() { clearInterval(S.timer); S.timer = null; S.orders = {}; S.found = undefined; S.coupon = null; S.findPhone = S.couponCode = ''; S.dirty = false; }

  // ---------------------------------------------------------------- menu
  function nav(groups) {
    if (!isStaffRole()) return groups;
    const item = {id: 'cust_orders', icon: '🛍️', label: 'طلبات العملاء', badge: S.newCount || ''};
    const g = groups.find((x) => x.group === 'متابعة العملاء');
    if (g) g.items.unshift(item); else groups.unshift({group: 'العملاء', items: [item]});
    return groups;
  }
  const label = (p) => (p === 'cust_orders' ? '🛍️ طلبات العملاء' : '');

  // ---------------------------------------------------------------- page
  function orderCard(o) {
    const c = o.customer || {}, st = STATUS[o.status] || [o.status, 'badge-gray'];
    const wa = `https://wa.me/${waNum(c.phone)}?text=${encodeURIComponent(`أهلاً ${c.name}، معك صيدليات الكريم بخصوص طلبك: ${o.details || ''}`)}`;
    return `<div class="card-sm" style="margin-bottom:12px;${o.status === 'new' ? 'border-color:var(--danger);box-shadow:0 0 0 2px rgba(220,38,38,.12)' : ''}">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:flex-start">
        <div style="flex:1;min-width:220px">
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"><strong style="font-size:15px">${esc(c.name || '')}</strong>
            ${c.verified ? '<span class="badge badge-green">✅ حساب مؤكَّد</span>' : '<span class="badge badge-gray">لم يُؤكَّد بعد</span>'}
            <span class="badge ${st[1]}">${st[0]}</span><span class="badge badge-blue">${KIND[o.kind] || o.kind}</span></div>
          <div style="font-size:12px;color:var(--text2);margin-top:4px" dir="ltr" class="ltr-left">${esc(c.phone || '')}</div>
          <div style="font-size:12px;color:var(--text2);margin-top:2px">${[c.age ? c.age + ' سنة' : '', c.gender || ''].filter(Boolean).join(' · ')} · ${ago(o.created_at)}</div>
          ${c.allergies ? `<div style="font-size:12px;color:var(--danger);font-weight:800;margin-top:6px">⚠️ حساسية: ${esc(c.allergies)}</div>` : ''}
          ${c.conditions ? `<div style="font-size:12px;margin-top:4px"><strong>الحالات:</strong> ${esc(c.conditions)}</div>` : ''}
          ${c.medications ? `<div style="font-size:12px;margin-top:2px"><strong>الأدوية:</strong> ${esc(c.medications)}</div>` : ''}
          ${o.details ? `<div style="background:var(--bg3);border-radius:8px;padding:8px 10px;margin-top:8px;font-size:13px;white-space:pre-wrap">${esc(o.details)}</div>` : ''}
          ${o.has_image || o.image ? (S.img[o.id] ? `<img src="${safeImg(S.img[o.id])}" data-cust-zoom="${o.id}" style="max-width:220px;max-height:160px;border-radius:8px;margin-top:8px;cursor:zoom-in;border:1px solid var(--border)" alt="روشتة">`
            : `<div><button class="btn btn-ghost btn-sm" style="margin-top:8px" data-cust-img="${o.id}">📄 عرض صورة الروشتة</button></div>`) : ''}
          ${(o.has_image || o.image) && typeof AI !== 'undefined' && !state.viewAs ? rxBox(o.id) : ''}
          ${o.taken_by ? `<div style="font-size:11px;color:var(--text3);margin-top:6px">استلمه: ${esc(o.taken_by)}${o.taken_at ? ' · ' + ago(o.taken_at) : ''}</div>` : ''}
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;align-items:stretch;min-width:150px">
          ${o.status === 'new' ? `<button class="btn btn-primary btn-sm" data-cust-take="${o.id}">🙋 أنا هتابعه</button>` : ''}
          ${o.status === 'taken' ? `<button class="btn btn-success btn-sm" data-cust-done="${o.id}">✅ تم</button>` : ''}
          <button class="btn btn-ghost btn-sm" data-cust-health="${c.id}">🩺 الملف الصحي للعيلة</button>
          <a class="btn btn-ghost btn-sm" href="${wa}" target="_blank" rel="noopener">💬 واتساب</a>
          <a class="btn btn-ghost btn-sm" href="tel:${esc(c.phone || '')}">📞 اتصال</a>
          ${o.status === 'new' || o.status === 'taken' ? `<button class="btn btn-ghost btn-xs" style="color:var(--danger)" data-cust-cancel="${o.id}">إلغاء الطلب</button>` : ''}
        </div>
      </div></div>`;
  }

  function toolsCard() {
    const f = S.found, canReset = ['owner', 'senior'].includes(state.user.role);
    const found = f === undefined ? '' : f === null ? '<p style="color:var(--text3);font-size:13px;margin-top:8px">لا يوجد حساب بهذا الرقم في تطبيق العملاء</p>'
      : `<div class="card-sm" style="margin-top:10px">
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"><strong>${esc(f.name)}</strong>${f.verified ? `<span class="badge badge-green">✅ مؤكَّد — ${esc(f.verified_by || '')}</span>` : '<span class="badge badge-gold">لم يُؤكَّد</span>'}</div>
          <div style="font-size:12px;color:var(--text2);margin-top:4px">${esc(f.phone)} · ${[f.age ? f.age + ' سنة' : '', f.gender || ''].filter(Boolean).join(' · ')}${f.crm_match ? ` · ملف متابعة: ${esc(f.crm_match.name)}` : ' · لا يوجد ملف متابعة بهذا الرقم — سيُنشأ عند التأكيد'}</div>
          <div style="font-size:12px;margin-top:4px">الكوبون: <strong dir="ltr">${esc(f.coupon?.code || '')}</strong> ${f.coupon?.used ? '<span class="badge badge-gray">مستخدم</span>' : '<span class="badge badge-green">متاح</span>'}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">
            ${f.verified ? '' : `<button class="btn btn-success btn-sm" data-cust-verify="${f.id}">✅ تأكيد الحساب</button>`}
            ${canReset ? `<button class="btn btn-ghost btn-sm" data-cust-reset="${f.id}">🔑 كلمة مرور جديدة</button>` : ''}
            <button class="btn btn-ghost btn-sm" data-cust-health="${f.id}">🩺 الملف الصحي للعيلة</button>
          </div>
          ${f.verified ? '' : '<p style="font-size:11px;color:var(--text3);margin-top:6px">قبل التأكيد: تأكد أن العميل الواقف أمامك هو صاحب الاسم والرقم (اسأله عن الاسم الكامل، أو اطلب البطاقة). بعد التأكيد يرى ملف المتابعة الخاص به.</p>'}
        </div>`;
    const cp = S.coupon;
    const coupon = !cp ? '' : cp.error ? `<p style="color:var(--danger);font-size:13px;margin-top:6px">${esc(cp.error)}</p>`
      : cp.ok === false ? `<p style="color:var(--danger);font-size:13px;margin-top:6px">❌ هذا الكوبون استُخدم بالفعل${cp.used_by ? ' — بواسطة ' + esc(cp.used_by) : ''}${cp.used_at ? ' يوم ' + new Date(cp.used_at).toLocaleDateString('ar-EG') : ''}</p>`
      : cp.used ? `<p style="color:var(--success);font-size:13px;margin-top:6px;font-weight:700">✅ تم تسجيل استخدام كوبون ${esc(cp.name)}</p>`
      : `<div style="margin-top:8px;font-size:13px">✅ كوبون صالح — <strong>${esc(cp.name)}</strong>. طبّق خصم <strong>5% بحد أقصى 50 ج.م</strong> في البرنامج، ثم: <button class="btn btn-primary btn-sm" id="cust-coupon-use">تم استخدام الكوبون</button></div>`;
    return `<div class="card" style="margin-bottom:16px"><h3 style="margin-bottom:10px">🔍 عميل التطبيق — تأكيد الحساب والكوبون</h3>
      <div class="form-row"><div class="form-group"><label>رقم موبايل العميل</label><div style="display:flex;gap:6px"><input id="cust-find-phone" type="tel" dir="ltr" placeholder="01xxxxxxxxx" value="${esc(S.findPhone)}" autocomplete="off"><button class="btn btn-ghost btn-sm" id="cust-find-btn">بحث</button></div></div>
      <div class="form-group"><label>كود الكوبون</label><div style="display:flex;gap:6px"><input id="cust-coupon-code" dir="ltr" placeholder="EK……" style="text-transform:uppercase" value="${esc(S.couponCode)}" autocomplete="off"><button class="btn btn-ghost btn-sm" id="cust-coupon-btn">تحقق</button></div></div></div>
      ${found}${coupon}</div>`;
  }

  // ---------------------------------------------------------------- 🎯 stamp card receipts (supabase-cust-stamps.sql)
  const RST = {pending: ['⏳ مستنية المراجعة', 'badge-gold'], approved: ['✅ اتختمت', 'badge-green'], rejected: ['❌ مرفوضة', 'badge-red'], removed: ['➖ الختم اتشال', 'badge-gray']};
  function receiptRow(x) {
    const c = x.customer || {}, st = RST[x.status] || [x.status, 'badge-gray'], bonus = /^BONUS-/.test(x.receipt_no);
    return `<div class="card-sm" style="margin-bottom:10px;${x.status === 'pending' ? 'border-color:var(--gold);box-shadow:0 0 0 2px rgba(234,179,8,.15)' : ''}">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:flex-start"><div style="flex:1;min-width:220px">
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"><strong>${esc(c.name || '')}</strong><span class="badge ${st[1]}">${st[0]}</span><span class="badge badge-blue">🎯 ${c.stamps || 0}/5</span></div>
        <div style="font-size:12px;color:var(--text2);margin-top:3px"><span dir="ltr">${esc(c.phone || '')}</span> · ${ago(x.created_at)}${x.branch !== state.branch ? ' · ' + esc(branchName(x.branch)) : ''}</div>
        ${bonus ? '<div style="font-size:14px;margin-top:6px">🎁 <strong>ختم هدية</strong> — من شارات الملف الصحي في التطبيق</div>'
          : `<div style="font-size:14px;margin-top:6px">🧾 فاتورة <strong dir="ltr">${esc(x.receipt_no)}</strong> — <strong>${fmtNum(+x.amount, 2)} ج.م</strong> — ${new Date(x.receipt_date).toLocaleDateString('ar-EG', {weekday: 'short', day: 'numeric', month: 'short'})}</div>`}
        ${x.note ? `<div style="font-size:12px;color:var(--text2);margin-top:3px">${esc(x.note)}</div>` : ''}
        ${x.decided_by ? `<div style="font-size:11px;color:var(--text3);margin-top:3px">${x.status === 'removed' ? 'شالها: ' + esc(x.removed_by || '') : 'راجعها: ' + esc(x.decided_by)}</div>` : ''}
        ${x.mine && !bonus ? (S.rimg[x.id] ? `<img src="${safeImg(S.rimg[x.id])}" data-cust-rzoom="${x.id}" style="max-width:220px;max-height:160px;border-radius:8px;margin-top:8px;cursor:zoom-in;border:1px solid var(--border)" alt="فاتورة">`
          : `<div><button class="btn btn-ghost btn-sm" style="margin-top:8px" data-cust-rimg="${x.id}">📄 صورة الفاتورة</button></div>`) : ''}
      </div>
      ${x.mine ? `<div style="display:flex;flex-direction:column;gap:6px;min-width:150px">
        ${x.status === 'pending' ? `<button class="btn btn-success btn-sm" data-cust-rok="${x.id}">✅ موافقة (اتأكدت من البرنامج)</button><button class="btn btn-ghost btn-sm" style="color:var(--danger)" data-cust-rno="${x.id}">❌ رفض</button>` : ''}
        ${x.status === 'approved' ? `<button class="btn btn-ghost btn-sm" style="color:var(--danger)" data-cust-rrm="${x.id}" data-used="${x.reward_used ? 1 : 0}">➖ شيل الختم (مرتجع)</button>` : ''}
      </div>` : ''}</div></div>`;
  }
  function receiptsCard() {
    if (S.rcMissing) return '';
    const list = S.rc[state.branch] || [], pend = list.filter((x) => x.status === 'pending'), rest = list.filter((x) => x.status !== 'pending');
    const rw = S.reward, rewardRes = !rw ? '' : rw.error ? `<p style="color:var(--danger);font-size:13px;margin-top:6px">${esc(rw.error)}</p>`
      : rw.ok === false ? `<p style="color:var(--danger);font-size:13px;margin-top:6px">❌ الكود ده ${rw.status === 'used' ? `اتستخدم قبل كده (${rw.used_as === 'gift' ? 'هدية' : 'خصم 10%'})${rw.used_by ? ' — ' + esc(rw.used_by) : ''}${rw.used_at ? ' يوم ' + new Date(rw.used_at).toLocaleDateString('ar-EG') : ''}` : 'اتلغى بسبب مرتجع'}</p>`
      : rw.used ? `<p style="color:var(--success);font-size:13px;margin-top:6px;font-weight:700">✅ اتسجلت جايزة ${esc(rw.name)} — ${rw.used_as === 'gift' ? '🎁 هدية' : '💸 خصم 10%'}</p>`
      : `<div style="margin-top:8px;font-size:13px">✅ كود صالح — <strong>${esc(rw.name)}</strong>. العميل يختار: <button class="btn btn-primary btn-sm" data-cust-ruse="discount">💸 تم: خصم 10% على الفاتورة</button> <button class="btn btn-primary btn-sm" data-cust-ruse="gift">🎁 تم: هدية</button></div>`;
    return `<div class="card" style="margin-bottom:16px"><div class="section-header"><h3>🎯 بطاقة الأختام — فواتير العملاء${pend.length ? ` <span class="badge badge-red">${pend.length}</span>` : ''}</h3></div>
      <p style="font-size:12px;color:var(--text2);margin-bottom:10px">راجع الفاتورة على البرنامج (الرقم والمبلغ والتاريخ، 100 ج.م أو أكثر) وبعدها وافق. 5 أختام = كود خصم 10% على فاتورة واحدة أو هدية. لو الفاتورة اترجعت: «شيل الختم».</p>
      <div class="form-row"><div class="form-group"><label>كود جايزة البطاقة</label><div style="display:flex;gap:6px"><input id="cust-reward-code" dir="ltr" placeholder="ST……" style="text-transform:uppercase" value="${esc(S.rewardCode)}" autocomplete="off"><button class="btn btn-ghost btn-sm" id="cust-reward-btn">تحقق</button></div></div>
      <div class="form-group"><label>فواتير عميل (برقم الموبايل)</label><div style="display:flex;gap:6px"><input id="cust-rc-phone" type="tel" dir="ltr" placeholder="01xxxxxxxxx" value="${esc(S.rcPhone)}" autocomplete="off"><button class="btn btn-ghost btn-sm" id="cust-rc-btn">بحث</button></div></div></div>
      ${rewardRes}
      ${S.rcFound ? `<div style="margin:10px 0"><div style="display:flex;justify-content:space-between;align-items:center"><strong>فواتير ${esc(S.rcPhone)}</strong><button class="btn btn-ghost btn-xs" id="cust-rc-clear">✕</button></div>${S.rcFound.length ? S.rcFound.map(receiptRow).join('') : '<p style="color:var(--text3);font-size:13px">لا توجد فواتير لهذا الرقم</p>'}</div>` : ''}
      ${pend.length ? pend.map(receiptRow).join('') : '<p style="color:var(--text3);font-size:13px">مفيش فواتير مستنية المراجعة ✓</p>'}
      ${rest.length ? `<details style="margin-top:8px"><summary style="cursor:pointer;font-weight:700;font-size:13px">آخر 14 يوم (${rest.length})</summary><div style="margin-top:8px">${rest.map(receiptRow).join('')}</div></details>` : ''}
    </div>`;
  }

  // ---------------------------------------------------------------- 🩺 the family health file (supabase-cust-health.sql) — every view is logged
  const HK = {bp: ['🩸 ضغط', 'مم'], sugar: ['🍬 سكر', 'مجم/دسل'], weight: ['⚖️ وزن', 'كجم']}, HCTX = {fasting: 'صايم', after: 'بعد الأكل', random: 'عشوائي'};
  function hFlag(r) {
    const a = +r.v1, b = +r.v2;
    if (r.kind === 'bp') return a >= 180 || b >= 120 ? ['عالي جداً', 'badge-red'] : a >= 140 || b >= 90 ? ['عالي', 'badge-gold'] : a < 90 || b < 60 ? ['واطي', 'badge-gold'] : null;
    if (r.kind === 'sugar') return a < 70 ? ['واطي', 'badge-red'] : a >= 300 ? ['عالي جداً', 'badge-red'] : (r.ctx === 'fasting' && a >= 126) || (r.ctx === 'after' && a >= 180) || a >= 200 ? ['عالي', 'badge-gold'] : null;
    return null;
  }
  function healthOverlay() {
    const h = S.health;
    if (!h) return '';
    if (h.loading) return `<div id="cust-health-bg" style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:600;display:flex;align-items:center;justify-content:center"><div class="card">⏳</div></div>`;
    const me = h.self || {}, ppl = [{id: null, name: me.name + ' (صاحب الحساب)', relation: '', age: me.age, gender: me.gender, conditions: me.conditions, medications: me.medications, allergies: me.allergies}, ...(h.members || [])];
    const who = (id) => (ppl.find((p) => p.id === (id || null)) || {}).name || '';
    const person = (p) => {
      const rem = (h.reminders || []).filter((r) => (r.member_id || null) === p.id && !r.over), rd = (h.readings || []).filter((r) => (r.member_id || null) === p.id);
      const last = {}; rd.forEach((r) => { (last[r.kind] = last[r.kind] || []).push(r); });
      const vac = (h.vaccines || []).filter((v) => v.member_id === p.id), late = vac.filter((v) => v.late);
      return `<div class="card-sm" style="margin-bottom:10px">
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"><strong>${esc(p.name)}</strong>${p.relation ? `<span class="badge badge-blue">${esc(p.relation)}</span>` : ''}
          <span style="font-size:12px;color:var(--text2)">${[p.months != null && p.months < 24 ? p.months + ' شهر' : p.age != null ? p.age + ' سنة' : '', p.gender || ''].filter(Boolean).join(' · ')}</span></div>
        ${p.allergies ? (/^\s*(لا يوجد|لا|مفيش)\s*$/.test(p.allergies) ? '<div style="font-size:13px;margin-top:4px"><strong>الحساسية:</strong> لا يوجد</div>' : `<div style="font-size:13px;color:var(--danger);font-weight:800;margin-top:4px">⚠️ حساسية: ${esc(p.allergies)}</div>`) : ''}
        ${p.conditions ? `<div style="font-size:13px;margin-top:3px"><strong>الحالات:</strong> ${esc(p.conditions)}</div>` : ''}
        ${p.medications ? `<div style="font-size:13px;margin-top:2px"><strong>الأدوية (كتبها العميل):</strong> ${esc(p.medications)}</div>` : ''}
        ${rem.length ? `<div style="font-size:13px;margin-top:4px"><strong>⏰ تذكيرات الأدوية:</strong> ${rem.map((r) => `${esc(r.medicine)}${r.dose ? ' (' + esc(r.dose) + ')' : ''} — ${r.times.length === 1 ? 'مرة' : r.times.length === 2 ? 'مرتين' : r.times.length + ' مرات'} يومياً`).join(' · ')}</div>` : ''}
        ${Object.keys(last).map((k) => `<div style="font-size:13px;margin-top:4px"><strong>${HK[k][0]}:</strong> ${last[k].slice(0, 6).map((r) => { const f = hFlag(r); return `<span style="white-space:nowrap" dir="ltr">${r.kind === 'bp' ? +r.v1 + '/' + +r.v2 : +r.v1}</span>${r.ctx ? ' ' + HCTX[r.ctx] : ''} <span style="font-size:11px;color:var(--text3)">${new Date(r.at).toLocaleDateString('ar-EG', {day: 'numeric', month: 'short'})}</span>${f ? ` <span class="badge ${f[1]}">${f[0]}</span>` : ''}`; }).join(' · ')}</div>`).join('')}
        ${vac.length ? `<div style="font-size:13px;margin-top:4px"><strong>💉 التطعيمات:</strong> ${vac.filter((v) => v.done_date).length} من ${vac.length} اتعملت${late.length ? ` · <span style="color:var(--danger);font-weight:700">متأخر: ${late.map((v) => esc(v.name)).join('، ')}</span>` : ''}${(() => { const n = vac.find((v) => !v.done_date && !v.late); return n ? ` · الجاي: ${esc(n.name)} ${new Date(n.due_date).toLocaleDateString('ar-EG', {day: 'numeric', month: 'short'})}` : ''; })()}</div>` : ''}
      </div>`;
    };
    const badges = (h.badges || []).filter((b) => b.earned).map((b) => b.icon + ' ' + b.title).join(' · ');
    return `<div id="cust-health-bg" style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:600;display:flex;align-items:flex-start;justify-content:center;padding:30px 10px;overflow:auto">
      <div class="card" style="max-width:720px;width:100%"><div class="section-header"><h3>🩺 الملف الصحي — عيلة ${esc(me.name || '')}</h3><button class="btn btn-ghost btn-sm" id="cust-health-x">✕</button></div>
      <div style="font-size:12px;color:var(--text2);margin-bottom:10px"><span dir="ltr">${esc(me.phone || '')}</span>${me.verified ? ' · ✅ حساب مؤكَّد' : ' · لم يُؤكَّد بعد'}${badges ? ' · ' + badges : ''} · ما كتبه العميل بنفسه — راجعه معه قبل الصرف.</div>
      ${ppl.map(person).join('')}
      <p style="font-size:11px;color:var(--text3)">🔒 بيانات صحية حساسة: استخدمها لخدمة العميل فقط — فتحك للملف بيتسجل.</p></div></div>`;
  }

  function hoursBox(b) {
    const h = b.hours || {}, id = esc(b.id);
    return `<div style="background:var(--bg3);border-radius:8px;padding:10px 12px;margin-bottom:10px;font-size:13px"><strong>🕘 مواعيد العمل</strong>
      <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-top:8px">
        <label style="display:flex;gap:5px;align-items:center"><input type="checkbox" class="cust-h24" data-id="${id}" style="width:auto"${h.h24 ? ' checked' : ''}> 24 ساعة</label>
        <label style="display:flex;gap:5px;align-items:center">من <input type="time" class="cust-hfrom" data-id="${id}" value="${esc(h.from || '')}" style="width:120px"></label>
        <label style="display:flex;gap:5px;align-items:center">إلى <input type="time" class="cust-hto" data-id="${id}" value="${esc(h.to || '')}" style="width:120px"></label></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:8px"><span style="color:var(--text2)">إجازة الفرع:</span>${DAYS.map((d, i) => `<label style="display:flex;gap:4px;align-items:center"><input type="checkbox" class="cust-hoff" data-id="${id}" value="${i}" style="width:auto"${(h.off || []).includes(i) ? ' checked' : ''}> ${d}</label>`).join('')}</div>
      <div style="font-size:11px;color:var(--text3);margin-top:6px">مثال بعد منتصف الليل: من 09:00 إلى 02:00. بدون مواعيد: يظهر «مفتوح» فقط عند وجود موظف مسجّل حضور.</div></div>`;
  }

  // ---------------------------------------------------------------- 💾 photos + space (owner) — supabase-cust-photos.sql
  // Only the PHOTO is ever deleted (the customer, the order / receipt and the stamps stay), and by default only after
  // the owner downloaded it: a ZIP with every photo + an Excel sheet with the data of each one.
  const JSZIP_LIB = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
  const MB = (b) => fmtNum((+b || 0) / 1048576, 1) + ' MB';
  async function loadPhotos(force) {
    if (S.phLoading || (S.ph && !force) || state.user.role !== 'owner') return;
    S.phLoading = true;
    const {data, error} = await sb.rpc('owner_cust_photos_info');
    S.phLoading = false;
    if (error) { S.phMissing = /does not exist|schema cache/i.test(error.message); S.ph = {error: S.phMissing ? '' : errText(error)}; }
    else { S.phMissing = false; S.ph = data; }
    if (!state.modal && !busyTyping()) render();
  }
  function photosCard() {
    if (state.user.role !== 'owner') return '';
    loadPhotos(false);
    const h = S.ph, title = '<h3>💾 صور العملاء والمساحة</h3>';
    if (S.phMissing) return `<div class="card" style="margin-bottom:16px">${title}<p style="color:var(--danger);margin-top:8px">شغّل ملف <strong>supabase-cust-photos.sql</strong> في Supabase الأول.</p></div>`;
    if (!h) return `<div class="card" style="margin-bottom:16px">${title}${loadingHTML}</div>`;
    if (h.error) return `<div class="card" style="margin-bottom:16px">${title}<p style="color:var(--danger)">${esc(h.error)}</p></div>`;
    const pct = Math.min(100, Math.round((h.db_bytes / h.db_limit) * 100)), col = pct >= 90 ? 'var(--danger)' : pct >= 70 ? 'var(--warn)' : 'var(--success)';
    const perDay = (h.last_30_bytes || 0) / 30, steady = perDay * h.keep_days;
    const dl = S.dl;
    return `<div class="card" style="margin-bottom:16px"><div class="section-header">${title}<button class="btn btn-ghost btn-sm" id="ph-refresh">🔄</button></div>
      <div style="display:flex;justify-content:space-between;font-size:13px;margin:4px 0"><b>قاعدة البيانات: ${MB(h.db_bytes)} من ${MB(h.db_limit)} (الخطة المجانية)</b><b style="color:${col}">${pct}%</b></div>
      <div style="height:12px;background:var(--bg4);border-radius:8px;overflow:hidden"><div style="height:100%;width:${pct}%;background:${col}"></div></div>
      <div class="stats-row" style="margin-top:12px">
        <div class="stats-row-item"><div class="val">${fmtNum(h.photos)}</div><div class="lbl">صورة محفوظة (${MB(h.photo_bytes)})</div></div>
        <div class="stats-row-item"><div class="val" style="color:${h.not_exported ? 'var(--warn)' : 'var(--success)'}">${fmtNum(h.not_exported)}</div><div class="lbl">لسه متحمّلتش (${MB(h.not_exported_bytes)})</div></div>
        <div class="stats-row-item"><div class="val">${fmtNum(h.deleted)}</div><div class="lbl">صورة اتمسحت بعد ما خلصت مدتها</div></div></div>
      ${h.waiting ? `<div style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px 12px;margin:10px 0;font-size:13px">📥 <b>${fmtNum(h.waiting)}</b> صورة عدّت ${h.keep_days} يوم ومستنية تتحمّل قبل ما تتمسح.</div>` : ''}
      ${h.next_week ? `<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:10px 12px;margin:10px 0;font-size:13px">🗑️ <b>${fmtNum(h.next_week)}</b> صورة هتتمسح خلال الأسبوع الجاي.</div>` : ''}
      <div style="font-size:12px;color:var(--text2);margin:8px 0 12px">آخر 30 يوم: ${MB(h.last_30_bytes)} صور (حوالي ${MB(perDay)} في اليوم) — مع الحفظ ${h.keep_days} يوم المتوقع يفضل محفوظ حوالي <b>${MB(steady)}</b> صور.</div>
      <h4 style="margin:10px 0 6px">⏳ الحذف التلقائي</h4>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">
        <div class="form-group" style="margin:0"><label>احفظ الصورة بعد ما الطلب / الفاتورة تخلص</label><select id="ph-days">${[14, 30, 60, 90, 180, 365].map((d) => `<option value="${d}"${+h.keep_days === d ? ' selected' : ''}>${d} يوم</option>`).join('')}${[14, 30, 60, 90, 180, 365].includes(+h.keep_days) ? '' : `<option value="${h.keep_days}" selected>${h.keep_days} يوم</option>`}</select></div>
        <label style="display:flex;gap:6px;align-items:center;font-size:13px;font-weight:700;padding-bottom:10px"><input type="checkbox" id="ph-only" style="width:auto;margin:0"${h.only_exported ? ' checked' : ''}> متمسحش أي صورة غير لما أحمّلها الأول</label>
        <button class="btn btn-primary btn-sm" id="ph-save" style="margin-bottom:8px">💾 حفظ</button></div>
      <div style="font-size:12px;color:var(--text3);margin-top:4px">بيتمسح <b>الصورة بس</b> — العميل وطلبه وفاتورته وأختامه بيفضلوا زي ما هم. الطلبات المفتوحة والفواتير اللي لسه متراجعتش مبتتمسحش صورها أبداً.</div>
      <h4 style="margin:16px 0 6px">📥 تحميل الصور والبيانات (ملف ZIP)</h4>
      ${dl ? `<div style="background:var(--bg3);border-radius:8px;padding:10px 12px;font-size:13px">⏳ ${esc(dl.msg)}<div style="height:8px;background:var(--bg4);border-radius:6px;overflow:hidden;margin-top:6px"><div style="height:100%;width:${Math.round((dl.done / Math.max(1, dl.total)) * 100)}%;background:var(--brand)"></div></div></div>`
        : `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
        <button class="btn btn-gold" id="ph-dl-new"${h.not_exported ? '' : ' disabled'}>📥 حمّل الصور الجديدة (${fmtNum(h.not_exported)})</button>
        <span style="color:var(--text3);font-size:12px;padding-bottom:10px">أو كل الصور من</span>
        <div class="form-group" style="margin:0"><input type="date" id="ph-from" value="${esc(S.dlFrom)}"></div>
        <span style="color:var(--text3);font-size:12px;padding-bottom:10px">إلى</span>
        <div class="form-group" style="margin:0"><input type="date" id="ph-to" value="${esc(S.dlTo)}"></div>
        <button class="btn btn-ghost" id="ph-dl-range">📥 حمّل</button></div>
        <div style="font-size:12px;color:var(--text3);margin-top:6px">الملف فيه كل صورة باسم واضح (التاريخ، الفرع، العميل) + شيت Excel ببيانات كل صورة. احفظه على الكمبيوتر أو Google Drive. الملفات الكبيرة بتتقسم لأجزاء (كل جزء 300 صورة).</div>`}
    </div>`;
  }
  const safeName = (t) => String(t || '').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/-+/g, '-').slice(0, 40);
  async function downloadPhotos(newOnly, from, to) {
    if (S.dl) return;
    S.dl = {msg: 'بجهّز القائمة…', done: 0, total: 1}; render();
    try {
      await Promise.all([loadScript(JSZIP_LIB), loadScript(XLSX_LIB)]);
      const {data: list, error} = await sb.rpc('owner_cust_photos_list', {p_from: from || null, p_to: to || null, p_new_only: !!newOnly});
      if (error) throw error;
      if (!list || !list.length) { S.dl = null; render(); showToast('مفيش صور في الفترة دي', 'error'); return; }
      const PART = 300, parts = Math.ceil(list.length / PART), stamp = new Date().toISOString().slice(0, 10);
      S.dl = {msg: '', done: 0, total: list.length};
      for (let pi = 0; pi < parts; pi++) {
        const items = list.slice(pi * PART, (pi + 1) * PART), zip = new JSZip(), rows = [];
        for (const kind of ['order', 'receipt']) {
          const mine = items.filter((x) => x.kind === kind);
          for (let i = 0; i < mine.length; i += 20) {
            const chunk = mine.slice(i, i + 20);
            S.dl.msg = `بحمّل الصور… ${S.dl.done} من ${S.dl.total}${parts > 1 ? ` (جزء ${pi + 1} من ${parts})` : ''}`; render();
            const {data: imgs, error: e2} = await sb.rpc('owner_cust_photos_get', {p_kind: kind, p_ids: chunk.map((x) => x.id)});
            if (e2) throw e2;
            const by = {}; (imgs || []).forEach((g) => { by[g.id] = g.image; });
            chunk.forEach((x) => {
              const img = by[x.id], day = String(x.created_at).slice(0, 10), m = /^data:image\/(jpeg|png|webp);base64,(.*)$/.exec(img || '');
              const file = `${kind === 'order' ? 'روشتات-وطلبات' : 'فواتير-الأختام'}/${day}_${safeName(branchName(x.branch))}_${kind === 'order' ? 'طلب' : 'فاتورة'}-${x.id}_${safeName(x.name)}.${m && m[1] === 'png' ? 'png' : m && m[1] === 'webp' ? 'webp' : 'jpg'}`;
              if (m) zip.file(file, m[2], {base64: true});
              rows.push({'النوع': kind === 'order' ? 'طلب / روشتة' : 'فاتورة ختم', 'رقم': x.id, 'التاريخ': day, 'الفرع': branchName(x.branch), 'العميل': x.name || '', 'الموبايل': x.phone || '',
                'نوع الطلب': kind === 'order' ? (KIND[x.detail_kind] || x.detail_kind || '') : '', 'التفاصيل / ملاحظة': x.details || '', 'رقم الفاتورة': x.receipt_no || '', 'المبلغ': x.amount != null ? +x.amount : '',
                'الحالة': kind === 'order' ? ((STATUS[x.status] || [x.status])[0]) : ({pending: 'في انتظار المراجعة', approved: 'اتقبلت ✓', rejected: 'اترفضت', removed: 'اتشال الختم'}[x.status] || x.status), 'اسم الملف': m ? file : '(الصورة مش موجودة)'});
            });
            S.dl.done += chunk.length;
          }
        }
        const wb = XLSX.utils.book_new(); wb.Workbook = {Views: [{RTL: true}]};
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'الصور');
        zip.file('بيانات-الصور.xlsx', XLSX.write(wb, {type: 'array', bookType: 'xlsx'}));
        S.dl.msg = 'بجهّز ملف الـ ZIP…'; render();
        const blob = await zip.generateAsync({type: 'blob'});
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
        a.download = `elkareem-customer-photos-${stamp}${parts > 1 ? `-part${pi + 1}` : ''}.zip`; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        // these photos are now saved on this device: they may be deleted when their time comes
        for (const kind of ['order', 'receipt']) {
          const ids = items.filter((x) => x.kind === kind).map((x) => x.id);
          for (let i = 0; i < ids.length; i += 500) { const {error: e3} = await sb.rpc('owner_cust_photos_mark', {p_kind: kind, p_ids: ids.slice(i, i + 500)}); if (e3) throw e3; }
        }
      }
      S.dl = null; showToast(`تم تحميل ${fmtNum(list.length)} صورة ✓ — احفظ الملف في مكان آمن`); loadPhotos(true);
    } catch (e) { S.dl = null; render(); showToast(errText(e), 'error'); }
  }

  function settingsCard() {
    if (state.user.role !== 'owner') return '';
    const link = new URL('customer.html', location.href).href;
    return `<div class="card" style="margin-bottom:16px"><div class="section-header"><h3>⚙️ صفحة العملاء — الإعدادات</h3><button class="btn btn-primary btn-sm" id="cust-settings-save">💾 حفظ</button></div>
      <p style="font-size:13px;margin-bottom:6px">رابط تطبيق العملاء: <a href="${esc(link)}" target="_blank" rel="noopener" dir="ltr">${esc(link)}</a> <button class="btn btn-ghost btn-xs" id="cust-link-copy">نسخ</button></p>
      <div id="cust-qr" style="margin:8px 0"></div>
      <p style="color:var(--text2);font-size:12px;margin-bottom:10px">يرى العميل لكل فرع: مفتوح/مغلق (من مواعيد العمل)، العنوان والخريطة، الخدمات، ومن متاح الآن — من «🏷️ الوسوم» في بيانات كل موظف (مثل «دكتور صيدلي متاح»)، وتظهر فقط أثناء تسجيل حضوره، بدون أي أسماء.</p>
      ${branches.map((b) => `<div class="card-sm" style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;align-items:center"><strong>${esc(b.name)}</strong>
          <label style="font-size:12px;display:flex;gap:6px;align-items:center"><input type="checkbox" class="cust-pub" data-id="${esc(b.id)}" style="width:auto"${b.public === false ? '' : ' checked'}> يظهر للعملاء</label></div>
        <div class="form-row" style="margin-top:8px"><div class="form-group"><label>واتساب الفرع</label><input class="cust-wa" data-id="${esc(b.id)}" dir="ltr" placeholder="01xxxxxxxxx" value="${esc(b.whatsapp || '')}"></div>
        <div class="form-group"><label>تليفون الفرع</label><input class="cust-tel" data-id="${esc(b.id)}" dir="ltr" value="${esc(b.phone || '')}"></div></div>
        <div class="form-row"><div class="form-group"><label>📍 العنوان (يظهر للعملاء)</label><input class="cust-addr" data-id="${esc(b.id)}" placeholder="مثال: 12 شارع الجمهورية — بجوار البنك الأهلي" value="${esc(b.address || '')}"></div>
        <div class="form-group"><label>🗺️ رابط جوجل ماب (اختياري)</label><input class="cust-maps" data-id="${esc(b.id)}" dir="ltr" placeholder="https://maps.app.goo.gl/…" value="${esc(b.maps || '')}">
          <div style="font-size:11px;color:var(--text3);margin-top:3px">${b.lat ? 'بدون رابط: يُستخدم موقع الفرع المحدد في «الفروع» ✓' : 'لم يُحدد موقع الفرع — الصق رابط الخريطة هنا'}</div></div></div>
        ${hoursBox(b)}
        <div style="display:flex;gap:10px;flex-wrap:wrap;font-size:13px">${SERVICES.map((sv) => `<label style="display:flex;gap:4px;align-items:center"><input type="checkbox" class="cust-sv" data-id="${esc(b.id)}" value="${esc(sv)}" style="width:auto"${(b.services || []).includes(sv) ? ' checked' : ''}> ${sv}</label>`).join('')}</div></div>`).join('')}
    </div>`;
  }

  function renderPage(page) {
    if (page !== 'cust_orders') return '';
    if (!isStaffRole()) return '<div class="card">غير متاح</div>';
    load(state.branch, false);
    const rows = S.orders[state.branch];
    const list = S.missing ? '<div class="card" style="color:var(--danger)">تطبيق العملاء غير مُفعّل بعد — شغّل ملف <strong>supabase-customers.sql</strong> في Supabase.</div>'
      : !rows ? loadingHTML : !rows.length ? '<div class="card" style="text-align:center;color:var(--text3);padding:30px">لا توجد طلبات من العملاء</div>'
      : rows.map(orderCard).join('');
    const z = S.zoom && (rows || []).find((o) => o.id === S.zoom);
    return `${photosCard()}${settingsCard()}${toolsCard()}${receiptsCard()}
      <div class="section-header"><h3>🛍️ طلبات العملاء — ${esc(branchName(state.branch))}</h3><button class="btn btn-ghost btn-sm" id="cust-refresh">🔄 تحديث</button></div>
      ${list}
      ${S.rzoom && S.rimg[S.rzoom] ? `<div id="cust-zoom" data-r="1" style="position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:600;display:flex;align-items:center;justify-content:center;cursor:zoom-out"><img src="${safeImg(S.rimg[S.rzoom])}" style="max-width:95vw;max-height:92vh;border-radius:8px"></div>` : ''}
      ${healthOverlay()}
      ${z ? `<div id="cust-zoom" style="position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:600;display:flex;align-items:center;justify-content:center;cursor:zoom-out"><img src="${safeImg(S.img[z.id])}" style="max-width:95vw;max-height:92vh;border-radius:8px"></div>` : ''}`;
  }

  // ---------------------------------------------------------------- actions
  async function setOrder(id, st) {
    const {data, error} = await sb.rpc('staff_cust_order_set', {p_id: +id, p_status: st});
    if (error) { showToast(errText(error), 'error'); return; }
    if (data && data.ok === false) showToast(`استلمه ${data.taken_by || 'زميل'} بالفعل`, 'error');
    else showToast(st === 'taken' ? 'الطلب معك الآن — تواصل مع العميل ✓' : st === 'done' ? 'تم ✓' : 'تم الإلغاء');
    await load(state.branch, true);
  }
  function bind() {
    if (state.page !== 'cust_orders') return;
    const $ = (id) => document.getElementById(id);
    $('cust-refresh')?.addEventListener('click', () => load(state.branch, true));
    document.querySelectorAll('[data-cust-take]').forEach((b) => b.onclick = () => setOrder(b.dataset.custTake, 'taken'));
    document.querySelectorAll('[data-cust-done]').forEach((b) => b.onclick = () => setOrder(b.dataset.custDone, 'done'));
    document.querySelectorAll('[data-cust-cancel]').forEach((b) => b.onclick = () => { if (confirm('إلغاء هذا الطلب؟')) setOrder(b.dataset.custCancel, 'cancelled'); });
    document.querySelectorAll('[data-cust-zoom]').forEach((im) => im.onclick = () => { S.zoom = +im.dataset.custZoom; render(); });
    document.querySelectorAll('[data-cust-rx]').forEach((b) => b.onclick = async () => {   // 🤖 read the prescription photo
      const id = +b.dataset.custRx, again = b.dataset.again === '1';
      S.rx[id] = {loading: true}; render();
      try { const d = await AI.rxRead(id, again); S.rx[id] = {r: d.result, at: d.at}; }
      catch (e) { S.rx[id] = {err: AI.errText(e.message)}; }
      render();
    });
    document.querySelectorAll('[data-cust-img]').forEach((b) => b.onclick = async () => {
      b.disabled = true; b.textContent = '⏳ …';
      const {data, error} = await sb.rpc('staff_cust_order_image', {p_id: +b.dataset.custImg});
      if (error || !data) { b.disabled = false; b.textContent = '📄 عرض صورة الروشتة'; showToast(error ? errText(error) : '🗑️ الصورة اتمسحت تلقائياً بعد مدة الحفظ (موجودة في ملف التحميل عند المالك)', 'error'); return; }
      S.img[b.dataset.custImg] = data; render();
    });
    $('cust-zoom')?.addEventListener('click', () => { S.zoom = null; S.rzoom = null; render(); });
    document.querySelectorAll('[data-cust-health]').forEach((b) => b.onclick = async () => {
      S.health = {loading: true}; render();
      const {data, error} = await sb.rpc('staff_cust_health', {p_account: +b.dataset.custHealth});
      if (error) { S.health = null; render(); showToast(/does not exist|schema cache/i.test(error.message) ? 'شغّل ملف supabase-cust-health.sql في Supabase أولاً' : errText(error), 'error'); return; }
      S.health = data; render();
    });
    const closeH = () => { S.health = null; render(); };
    $('cust-health-x')?.addEventListener('click', closeH);
    $('cust-health-bg')?.addEventListener('click', (e) => { if (e.target.id === 'cust-health-bg') closeH(); });
    // 🎯 receipts
    const reloadRc = async () => { await load(state.branch, true); if (S.rcFound) { const {data} = await sb.rpc('staff_cust_receipts', {p_branch: state.branch, p_phone: S.rcPhone}); S.rcFound = data || []; render(); } };
    document.querySelectorAll('[data-cust-rzoom]').forEach((im) => im.onclick = () => { S.rzoom = +im.dataset.custRzoom; render(); });
    document.querySelectorAll('[data-cust-rimg]').forEach((b) => b.onclick = async () => {
      b.disabled = true; b.textContent = '⏳ …';
      const {data, error} = await sb.rpc('staff_cust_receipt_image', {p_id: +b.dataset.custRimg});
      if (error || !data) { b.disabled = false; b.textContent = '📄 صورة الفاتورة'; showToast(error ? errText(error) : '🗑️ الصورة اتمسحت تلقائياً بعد مدة الحفظ (موجودة في ملف التحميل عند المالك)', 'error'); return; }
      S.rimg[b.dataset.custRimg] = data; render();
    });
    document.querySelectorAll('[data-cust-rok]').forEach((b) => b.onclick = async () => {
      b.disabled = true;
      const {data, error} = await sb.rpc('staff_cust_receipt_decide', {p_id: +b.dataset.custRok, p_approve: true});
      if (error) { b.disabled = false; showToast(/already_decided/.test(error.message) ? 'زميلك راجعها بالفعل' : errText(error), 'error'); await reloadRc(); return; }
      showToast(data.reward ? '🎉 البطاقة اكتملت — العميل اتبعتله كود الجايزة' : `✅ اتختمت — معاه ${data.stamps}/5`); await reloadRc();
    });
    document.querySelectorAll('[data-cust-rno]').forEach((b) => b.onclick = async () => {
      const why = prompt('سبب الرفض (هيوصل للعميل):', 'الفاتورة مش موجودة على البرنامج'); if (why === null) return;
      if (why.trim().length < 2) { showToast('اكتب السبب', 'error'); return; }
      const {error} = await sb.rpc('staff_cust_receipt_decide', {p_id: +b.dataset.custRno, p_approve: false, p_note: why.trim()});
      if (error) { showToast(/already_decided/.test(error.message) ? 'زميلك راجعها بالفعل' : errText(error), 'error'); }
      else showToast('اترفضت ✓'); await reloadRc();
    });
    document.querySelectorAll('[data-cust-rrm]').forEach((b) => b.onclick = async () => {
      const why = prompt(b.dataset.used === '1' ? 'العميل استخدم جايزة البطاقة دي بالفعل — شيل الختم، والبطاقة الجاية هتحتاج ختم زيادة.\nالسبب:' : 'سبب شيل الختم (هيوصل للعميل):', 'مرتجع'); if (why === null) return;
      if (why.trim().length < 2) { showToast('اكتب السبب', 'error'); return; }
      const {error} = await sb.rpc('staff_cust_stamp_remove', {p_id: +b.dataset.custRrm, p_reason: why.trim()});
      if (error) showToast(errText(error), 'error'); else showToast('➖ الختم اتشال ✓'); await reloadRc();
    });
    $('cust-reward-btn')?.addEventListener('click', async () => {
      const code = $('cust-reward-code').value.trim(); S.rewardCode = code; if (!code) { showToast('اكتب كود الجايزة', 'error'); return; }
      const {data, error} = await sb.rpc('staff_cust_reward', {p_code: code});
      S.reward = error ? {error: /not_found/.test(error.message) ? 'لا يوجد كود بهذا الرقم' : errText(error)} : {...data, code}; render();
    });
    document.querySelectorAll('[data-cust-ruse]').forEach((b) => b.onclick = async () => {
      const {data, error} = await sb.rpc('staff_cust_reward', {p_code: S.reward.code, p_use: b.dataset.custRuse});
      if (error) { showToast(errText(error), 'error'); return; }
      S.reward = {...data, code: S.reward.code}; render();
    });
    $('cust-rc-btn')?.addEventListener('click', async () => {
      const ph = $('cust-rc-phone').value.trim(); S.rcPhone = ph; if (!ph) { showToast('اكتب رقم موبايل العميل', 'error'); return; }
      const {data, error} = await sb.rpc('staff_cust_receipts', {p_branch: state.branch, p_phone: ph});
      if (error) { showToast(errText(error), 'error'); return; }
      S.rcFound = data || []; render();
    });
    $('cust-rc-clear')?.addEventListener('click', () => { S.rcFound = null; S.rcPhone = ''; render(); });
    const keep = (id, k) => { const i = $(id); if (!i) return; i.addEventListener('input', () => { S[k] = i.value; });
      i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $(id.replace(/-(phone|code)$/, '-btn'))?.click(); } }); };
    keep('cust-find-phone', 'findPhone'); keep('cust-coupon-code', 'couponCode'); keep('cust-reward-code', 'rewardCode'); keep('cust-rc-phone', 'rcPhone');
    document.querySelectorAll('[class^="cust-"][data-id]').forEach((i) => i.addEventListener('change', () => { S.dirty = true; }));
    $('cust-find-btn')?.addEventListener('click', async () => {
      const ph = $('cust-find-phone').value.trim(); S.findPhone = ph; if (!ph) { showToast('اكتب رقم موبايل العميل', 'error'); return; }
      const {data, error} = await sb.rpc('staff_cust_find', {p_phone: ph});
      if (error) { showToast(errText(error), 'error'); return; }
      S.found = data || null; render();
    });
    document.querySelectorAll('[data-cust-verify]').forEach((b) => b.onclick = async () => {
      if (!confirm(`تأكيد أن العميل الموجود أمامك هو «${S.found?.name}» صاحب الرقم ${S.found?.phone}؟`)) return;
      const {error} = await sb.rpc('staff_cust_verify', {p_account: +b.dataset.custVerify});
      if (error) { showToast(errText(error), 'error'); return; }
      showToast('تم تأكيد الحساب وربطه بملف المتابعة ✓');
      const {data} = await sb.rpc('staff_cust_find', {p_phone: S.found.phone}); S.found = data; await load(state.branch, true); render();
    });
    document.querySelectorAll('[data-cust-reset]').forEach((b) => b.onclick = async () => {
      const pw = prompt('كلمة المرور الجديدة للعميل (6 أحرف أو أرقام على الأقل) — أعطها له شفهياً:', String(Math.floor(100000 + Math.random() * 900000)));
      if (pw === null) return;
      const {error} = await sb.rpc('staff_cust_reset_password', {p_account: +b.dataset.custReset, p_password: pw.trim()});
      if (error) { showToast(errText(error), 'error'); return; }
      showToast('تم تغيير كلمة المرور ✓');
    });
    $('cust-coupon-btn')?.addEventListener('click', async () => {
      const code = $('cust-coupon-code').value.trim(); S.couponCode = code; if (!code) { showToast('اكتب كود الكوبون', 'error'); return; }
      const {data, error} = await sb.rpc('staff_cust_coupon', {p_code: code, p_use: false});
      S.coupon = error ? {error: /not_found/.test(error.message) ? 'لا يوجد كوبون بهذا الكود' : errText(error)} : {...data, code};
      render();
    });
    $('cust-coupon-use')?.addEventListener('click', async () => {
      const {data, error} = await sb.rpc('staff_cust_coupon', {p_code: S.coupon.code, p_use: true});
      if (error) { showToast(errText(error), 'error'); return; }
      S.coupon = {...data, code: S.coupon.code}; render();
    });
    $('cust-link-copy')?.addEventListener('click', () => { navigator.clipboard?.writeText(new URL('customer.html', location.href).href); showToast('تم نسخ الرابط ✓'); });
    const qrBox = $('cust-qr');
    if (qrBox && typeof qrcode !== 'function' && !S.qrLoading && typeof loadScript === 'function') { S.qrLoading = true; loadScript(QR_LIB).then(() => render()).catch(() => {}); }
    if (qrBox && typeof qrcode === 'function') {
      try { const q = qrcode(0, 'M'); q.addData(new URL('customer.html', location.href).href); q.make(); qrBox.innerHTML = q.createSvgTag({cellSize: 4, margin: 2}) + '<div style="font-size:11px;color:var(--text3)">اطبع هذا الكود وضعه على الكاشير</div>'; } catch {}
    }
    $('ph-refresh')?.addEventListener('click', () => loadPhotos(true));
    $('ph-save')?.addEventListener('click', async () => {
      const {error} = await sb.rpc('owner_cust_photos_settings', {p_keep_days: +$('ph-days').value, p_only_exported: $('ph-only').checked});
      if (error) return showToast(errText(error), 'error');
      showToast($('ph-only').checked ? 'تم ✓ — مفيش صورة هتتمسح غير بعد ما تتحمّل' : '⚠️ تم — الصور هتتمسح بعد المدة حتى لو متحمّلتش'); loadPhotos(true);
    });
    $('ph-dl-new')?.addEventListener('click', () => downloadPhotos(true));
    $('ph-dl-range')?.addEventListener('click', () => {
      S.dlFrom = $('ph-from').value; S.dlTo = $('ph-to').value;
      if (!S.dlFrom || !S.dlTo || S.dlFrom > S.dlTo) return showToast('اختار «من» و«إلى»', 'error');
      downloadPhotos(false, S.dlFrom, S.dlTo);
    });
    $('cust-settings-save')?.addEventListener('click', () => {
      const bad = [], badH = [];
      branches.forEach((b) => {
        const v = (cls) => document.querySelector(`.${cls}[data-id="${b.id}"]`);
        b.whatsapp = (v('cust-wa')?.value || '').replace(/[^0-9+]/g, '');
        b.phone = (v('cust-tel')?.value || '').replace(/[^0-9+]/g, '');
        b.public = !!v('cust-pub')?.checked;
        b.services = [...document.querySelectorAll(`.cust-sv[data-id="${b.id}"]:checked`)].map((x) => x.value);
        b.address = (v('cust-addr')?.value || '').trim().slice(0, 200);
        const mp = (v('cust-maps')?.value || '').trim();
        b.maps = /^https:\/\/[^\s"'<>]+$/.test(mp) ? mp : '';
        if (mp && !b.maps) bad.push(b.name);
        const h24 = !!v('cust-h24')?.checked, from = v('cust-hfrom')?.value || '', to = v('cust-hto')?.value || '';
        const off = [...document.querySelectorAll(`.cust-hoff[data-id="${b.id}"]:checked`)].map((x) => +x.value);
        b.hours = h24 ? {h24: true, off} : from && to && from !== to ? {from, to, off} : null;
        if (!h24 && (from || to) && !b.hours) badH.push(b.name);
      });
      if (bad.length) showToast('رابط الخريطة يجب أن يبدأ بـ https:// — ' + bad.join('، '), 'error');
      if (badH.length) showToast('اكتب وقت البداية والنهاية لمواعيد: ' + badH.join('، '), 'error');
      S.dirty = false; saveAll(); render(); showToast('تم حفظ إعدادات صفحة العملاء ✓');
    });
  }

  return {nav, label, renderPage, bind, onLogin, reset, _S: S};
})();
