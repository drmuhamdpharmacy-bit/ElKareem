// ═════════════════════════════════════════════════════════════════
//  صيدليات الكريم — 🧠 سؤال اليوم (supabase-quiz.sql)
//  One question a day at 11:00 for everyone (Thursday: 3 harder questions, double points), 30 seconds, one try.
//  Points → levels, streaks, a points shop and monthly prizes. Owners manage the question bank («بنك الأسئلة»).
//  The right answer is checked on the server; this file only shows things and plays the fun parts.
//  Uses the app's globals: sb, state, render, showToast, esc, errMsg, fmtNum, isOwner, MONTHS_AR, BALLS
// ═════════════════════════════════════════════════════════════════
const QUIZ = (() => {
  const S = {home: null, loading: false, err: null, admin: null, adminLoading: false, play: null, timer: null, busy: false,
    board: 'week', tab: 'play', bank: {status: 'draft', cat: '', q: '', tab: 'questions'}, lastPage: null, countdown: null};
  const LEVELS = [[0, '🌱', 'مبتدئ'], [100, '💡', 'شاطر'], [300, '🧪', 'خبير'], [700, '🏅', 'محترف'], [1500, '👑', 'أسطورة الكريم']];
  const CATS = ['تداخلات دوائية', 'البيع الإضافي', 'البيع المكمّل', 'منتجات بدون روشتة', 'مكملات غذائية', 'العناية بالبشرة', 'خدمة العملاء', 'قواعد الصيدلية', 'متنوع'];
  const CAT_ICON = {'تداخلات دوائية': '💊', 'البيع الإضافي': '📈', 'البيع المكمّل': '🛍️', 'منتجات بدون روشتة': '🧴', 'مكملات غذائية': '🥗', 'العناية بالبشرة': '✨', 'خدمة العملاء': '🤝', 'قواعد الصيدلية': '📋', 'متنوع': '🎲'};
  const COLORS = [['#7c3aed', '#a855f7'], ['#0ea5e9', '#22d3ee'], ['#f97316', '#fb923c'], ['#16a34a', '#4ade80']];
  const WIN = ['عاش يا دكتور! 🔥', 'إيه الحلاوة دي! 😍', 'جامد جداً! 💪', 'عبقري الكريم وصل! 🧠', 'كده الكلام! 👏', 'مفيش زيك! ⭐'];
  const LOSE = ['ولا يهمك، المرة الجاية بتاعتك 💪', 'قربت جداً! ركّز في الشرح 👇', 'كل غلطة = معلومة جديدة 📚', 'متزعلش، السؤال هيرجعلك مراجعة 😉'];
  const TIMEOUT = ['الوقت خلص ⏰ — المرة الجاية أسرع!', 'سبقك الوقت 😅 — بكرة تعوضها'];
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const player = () => !!(state.user && state.user.empId && ['employee', 'senior'].includes(state.user.role));
  const muted = () => localStorage.getItem('quizMute') === '1';
  const lvl = (p) => { let i = 0; LEVELS.forEach((l, k) => { if (p >= l[0]) i = k; }); return {i, cur: LEVELS[i], next: LEVELS[i + 1]}; };
  const monthLabel = (key) => { const [y, m] = String(key || '').split('-').map(Number); return MONTHS_AR[m] ? `${MONTHS_AR[m]} ${y}` : key; };
  const days = (n) => n === 1 ? 'يوم' : n === 2 ? 'يومين' : n <= 10 ? `${n} أيام` : `${n} يوم`;

  // ---------------------------------------------------------------- styles (once)
  function css() {
    if (document.getElementById('quiz-css')) return;
    const st = document.createElement('style'); st.id = 'quiz-css';
    st.textContent = `
.qz-hero{position:relative;overflow:hidden;border-radius:20px;padding:22px;color:#fff;background:linear-gradient(135deg,#7c3aed 0%,#db2777 55%,#f97316 100%);box-shadow:0 12px 30px rgba(124,58,237,.35);margin-bottom:16px}
.qz-hero.thu{background:linear-gradient(135deg,#0f172a 0%,#7c3aed 50%,#eab308 100%)}
.qz-hero h2{margin:0;font-size:26px;font-weight:900}
.qz-hero .sub{opacity:.92;font-size:14px;margin-top:4px}
.qz-bubbles span{position:absolute;border-radius:50%;background:rgba(255,255,255,.12);animation:qzFloat 7s ease-in-out infinite}
@keyframes qzFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-14px)}}
.qz-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.qz-chip{background:rgba(255,255,255,.18);backdrop-filter:blur(4px);border:1px solid rgba(255,255,255,.3);border-radius:999px;padding:6px 12px;font-weight:800;font-size:14px}
.qz-lvl{margin-top:12px;background:rgba(255,255,255,.2);border-radius:999px;height:10px;overflow:hidden}
.qz-lvl>div{height:100%;background:linear-gradient(90deg,#fde047,#fff);border-radius:999px;transition:width 1s}
.qz-start{display:inline-flex;align-items:center;gap:10px;border:0;cursor:pointer;font-family:inherit;font-weight:900;font-size:20px;color:#7c3aed;background:#fff;border-radius:999px;padding:14px 30px;margin-top:16px;box-shadow:0 8px 22px rgba(0,0,0,.2);animation:qzPulse 1.6s ease-in-out infinite}
.qz-start:hover{transform:scale(1.04)}
@keyframes qzPulse{0%,100%{box-shadow:0 0 0 0 rgba(255,255,255,.7)}50%{box-shadow:0 0 0 14px rgba(255,255,255,0)}}
.qz-slots{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-bottom:16px}
.qz-slot{border-radius:16px;padding:16px;background:var(--card);border:2px solid var(--border);box-shadow:var(--shadow2)}
.qz-slot.ok{border-color:#4ade80;background:linear-gradient(180deg,#f0fdf4,#fff)}
.qz-slot.bad{border-color:#fca5a5;background:linear-gradient(180deg,#fef2f2,#fff)}
.qz-play{border-radius:20px;padding:20px;background:var(--card);border:1px solid var(--border);box-shadow:0 16px 40px rgba(15,23,42,.15);margin-bottom:16px;animation:qzIn .35s ease-out}
@keyframes qzIn{from{opacity:0;transform:scale(.96) translateY(10px)}to{opacity:1;transform:none}}
.qz-top{display:flex;align-items:center;gap:14px;margin-bottom:14px}
.qz-ring{position:relative;width:78px;height:78px;flex-shrink:0}
.qz-ring svg{transform:rotate(-90deg)}
.qz-ring .n{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:900}
.qz-ring.hurry{animation:qzShake .4s ease-in-out infinite}
.qz-q{font-size:20px;font-weight:800;line-height:1.7}
.qz-ans{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media(max-width:640px){.qz-ans{grid-template-columns:1fr}.qz-q{font-size:18px}}
.qz-a{position:relative;border:0;cursor:pointer;font-family:inherit;color:#fff;font-weight:800;font-size:16px;text-align:right;line-height:1.6;border-radius:16px;padding:16px 18px 16px 48px;min-height:64px;box-shadow:0 6px 0 rgba(0,0,0,.18);transition:transform .12s,filter .2s,opacity .3s}
.qz-a:hover:not(:disabled){transform:translateY(-3px)}
.qz-a:active:not(:disabled){transform:translateY(2px);box-shadow:0 2px 0 rgba(0,0,0,.18)}
.qz-a .ic{position:absolute;left:14px;top:50%;transform:translateY(-50%);font-size:22px}
.qz-a.sel{box-shadow:0 0 0 4px #fff,0 0 0 8px #7c3aed,0 6px 0 rgba(0,0,0,.18);transform:scale(1.02)}
.qz-pick{text-align:center;font-weight:900;color:#7c3aed;background:#f5f3ff;border:2px dashed #c4b5fd;border-radius:12px;padding:8px;margin:4px 0 10px}
.qz-a.dim{opacity:.35;filter:grayscale(.6)}
.qz-a.right{background:linear-gradient(135deg,#16a34a,#22c55e)!important;opacity:1;filter:none;animation:qzBounce .6s;box-shadow:0 0 0 4px #bbf7d0,0 0 28px #4ade80}
.qz-a.wrong{background:linear-gradient(135deg,#dc2626,#ef4444)!important;opacity:1;filter:none;animation:qzShake .5s}
@keyframes qzBounce{0%{transform:scale(1)}30%{transform:scale(1.08)}50%{transform:scale(.97)}70%{transform:scale(1.03)}100%{transform:scale(1)}}
@keyframes qzShake{0%,100%{transform:translateX(0)}20%{transform:translateX(-8px)}40%{transform:translateX(8px)}60%{transform:translateX(-5px)}80%{transform:translateX(5px)}}
.qz-res{margin-top:16px;border-radius:16px;padding:16px;animation:qzIn .4s ease-out}
.qz-res.ok{background:linear-gradient(135deg,#dcfce7,#fef9c3)}
.qz-res.bad{background:#fef2f2}
.qz-res .big{font-size:24px;font-weight:900}
.qz-float{position:fixed;z-index:9999;font-size:34px;font-weight:900;color:#eab308;text-shadow:0 2px 8px rgba(0,0,0,.25);pointer-events:none;animation:qzUp 1.8s ease-out forwards}
@keyframes qzUp{0%{opacity:0;transform:translate(-50%,0) scale(.6)}15%{opacity:1;transform:translate(-50%,-20px) scale(1.2)}100%{opacity:0;transform:translate(-50%,-160px) scale(1)}}
.qz-tabs{display:flex;gap:6px;background:var(--bg3);padding:5px;border-radius:999px;width:max-content;max-width:100%;overflow:auto}
.qz-tabs button{border:0;background:none;font-family:inherit;font-weight:800;font-size:14px;padding:8px 16px;border-radius:999px;cursor:pointer;color:var(--text2);white-space:nowrap}
.qz-tabs button.on{background:#fff;color:#7c3aed;box-shadow:0 2px 8px rgba(0,0,0,.1)}
.qz-podium{display:flex;align-items:flex-end;justify-content:center;gap:10px;margin:18px 0 10px}
.qz-pod{flex:1;max-width:150px;text-align:center}
.qz-pod .av{width:56px;height:56px;margin:0 auto 6px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:900;color:#fff;box-shadow:0 4px 12px rgba(0,0,0,.15)}
.qz-pod .bar{border-radius:14px 14px 0 0;color:#fff;font-weight:900;padding-top:10px;font-size:26px}
.qz-pod .nm{font-weight:800;font-size:13px;line-height:1.4}
.qz-row{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:12px;margin-bottom:6px;background:var(--bg3)}
.qz-row.me{background:linear-gradient(90deg,#ede9fe,#fce7f3);border:2px solid #c4b5fd}
.qz-shop{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px}
.qz-item{border-radius:18px;padding:16px;text-align:center;background:linear-gradient(180deg,#fff,#faf5ff);border:2px solid #e9d5ff;transition:transform .2s}
.qz-item:hover{transform:translateY(-4px) rotate(-1deg)}
.qz-item .ic{font-size:44px;line-height:1.2}
.qz-item .cost{display:inline-block;margin:8px 0;background:#fef3c7;color:#92400e;font-weight:900;border-radius:999px;padding:4px 12px}
.qz-prog{height:6px;border-radius:9px;background:#ede9fe;overflow:hidden;margin-bottom:8px}.qz-prog>div{height:100%;background:linear-gradient(90deg,#a855f7,#ec4899)}
.qz-flame{display:inline-block;animation:qzFlame 1s ease-in-out infinite alternate;transform-origin:bottom center}
@keyframes qzFlame{from{transform:scale(1) rotate(-4deg)}to{transform:scale(1.18) rotate(4deg)}}
.qz-bank-q{border:1px solid var(--border);border-radius:12px;padding:12px 14px;margin-bottom:10px;background:var(--card)}
.qz-bank-q .ch{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:8px 0}
.qz-bank-q .ch div{background:var(--bg3);border-radius:8px;padding:6px 10px;font-size:13px}
.qz-bank-q .ch div.ok{background:#dcfce7;color:#166534;font-weight:800}
.qz-heat td{text-align:center;font-weight:800;font-size:13px}
`;
    document.head.appendChild(st);
  }

  // ---------------------------------------------------------------- sounds (WebAudio, no files)
  let actx = null;
  function tone(seq) {
    if (muted()) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      let t = actx.currentTime;
      seq.forEach(([f, d, type, v]) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = type || 'sine'; o.frequency.value = f; g.gain.setValueAtTime(v || 0.15, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
        o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + d); t += d * 0.8;
      });
    } catch (e) { /* no sound */ }
  }
  const SND = {
    start: () => tone([[523, 0.12], [659, 0.12], [784, 0.18]]),
    tick: () => tone([[880, 0.05, 'square', 0.05]]),
    right: () => tone([[523, 0.1, 'triangle'], [659, 0.1, 'triangle'], [784, 0.1, 'triangle'], [1047, 0.35, 'triangle']]),
    wrong: () => tone([[220, 0.22, 'sawtooth', 0.08], [160, 0.35, 'sawtooth', 0.08]]),
    coin: () => tone([[988, 0.08, 'square', 0.06], [1319, 0.25, 'square', 0.06]]),
  };

  // ---------------------------------------------------------------- confetti + floating points
  function confetti(n = 160) {
    const c = document.createElement('canvas'); c.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:9998';
    document.body.appendChild(c); const x = c.getContext('2d'); const W = c.width = innerWidth, H = c.height = innerHeight;
    const cols = ['#a855f7', '#ec4899', '#f97316', '#eab308', '#22c55e', '#0ea5e9', '#ef4444'];
    const P = Array.from({length: n}, () => ({x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H * 0.45, vx: (Math.random() - 0.5) * 16, vy: -Math.random() * 18 - 6,
      s: 6 + Math.random() * 8, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, c: cols[Math.floor(Math.random() * cols.length)], sh: Math.random() < 0.3}));
    const t0 = performance.now();
    (function f(t) {
      const k = (t - t0) / 1000; x.clearRect(0, 0, W, H);
      P.forEach((p) => { p.vy += 0.45; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr; x.save(); x.translate(p.x, p.y); x.rotate(p.r); x.globalAlpha = Math.max(0, 1 - k / 3);
        x.fillStyle = p.c; if (p.sh) { x.beginPath(); x.arc(0, 0, p.s / 2, 0, 7); x.fill(); } else x.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); x.restore(); });
      if (k < 3) requestAnimationFrame(f); else c.remove();
    })(t0);
  }
  function floatText(txt, el) {
    const r = el ? el.getBoundingClientRect() : {left: innerWidth / 2, top: innerHeight / 2, width: 0};
    const d = document.createElement('div'); d.className = 'qz-float'; d.textContent = txt;
    d.style.left = (r.left + r.width / 2) + 'px'; d.style.top = r.top + 'px'; document.body.appendChild(d); setTimeout(() => d.remove(), 1900);
  }

  // ---------------------------------------------------------------- data
  async function load(silent) {
    if (S.loading) return; S.loading = true; if (!silent) S.err = null;
    try { const {data, error} = await sb.rpc('quiz_home'); if (error) throw error; S.home = data; S.err = null; }
    catch (e) { S.err = errMsg(e); }
    finally { S.loading = false; }
    if (state.loggedIn) render();
  }
  async function loadAdmin() {
    if (S.adminLoading || !isOwner()) return; S.adminLoading = true;
    try { const {data, error} = await sb.rpc('quiz_admin'); if (error) throw error; S.admin = data; }
    catch (e) { showToast(errMsg(e), 'error'); }
    finally { S.adminLoading = false; }
    render();
  }
  const pendingMine = () => { const h = S.home; if (!h || !h.player || !h.ready) return false; return (h.slots || []).some((s) => s.state !== 'done') || (h.review && h.review.state !== 'done'); };

  // ---------------------------------------------------------------- play
  async function open(slot, kind) {
    if (S.busy) return; S.busy = true;
    try {
      const {data, error} = await sb.rpc('quiz_open', {p_slot: slot, p_kind: kind}); if (error) throw error;
      S.play = {...data, slot, kind, until: Date.now() + Math.max(0, +data.secs_left) * 1000, picked: null, sel: [], result: null, sending: false, lastTick: null};
      SND.start(); render(); startTimer();
      setTimeout(() => document.getElementById('qz-play')?.scrollIntoView({behavior: 'smooth', block: 'start'}), 50);
    } catch (e) { showToast(errMsg(e), 'error'); load(true); }
    finally { S.busy = false; }
  }
  function startTimer() {
    clearInterval(S.timer);
    S.timer = setInterval(() => {
      const p = S.play; if (!p || p.result) { clearInterval(S.timer); return; }
      const left = Math.max(0, (p.until - Date.now()) / 1000);
      const ring = document.getElementById('qz-ring-c'), num = document.getElementById('qz-ring-n'), box = document.getElementById('qz-ring');
      if (ring) {
        const f = left / 30, col = f > 0.5 ? '#22c55e' : f > 0.25 ? '#eab308' : '#ef4444';
        ring.style.strokeDashoffset = String(226.2 * (1 - f)); ring.style.stroke = col; num.textContent = Math.ceil(left); num.style.color = col;
        box.classList.toggle('hurry', left <= 5 && left > 0);
      }
      const s = Math.ceil(left); if (s <= 5 && s > 0 && p.lastTick !== s) { p.lastTick = s; SND.tick(); }
      if (left <= 0) { clearInterval(S.timer); const m = p.pick > 1 && p.sel && p.sel.length ? p.sel.slice() : null; answer(m ? m[0] : null, m); }
    }, 100);
  }
  // questions with several right answers: «pick» > 1 → tap to select, then confirm
  const rightOf = (r) => (Array.isArray(r.answers) && r.answers.length ? r.answers : [r.answer]);
  const picksOf = (r) => (Array.isArray(r.picks) && r.picks.length ? r.picks : r.choice != null ? [r.choice] : []);
  const pickTxt = (n) => (n === 2 ? 'إجابتين' : n + ' إجابات');
  function toggle(k) {
    const p = S.play; if (!p || p.result || p.sending) return;
    const sel = p.sel || (p.sel = []), i = sel.indexOf(k);
    if (i >= 0) sel.splice(i, 1); else if (sel.length < p.pick) sel.push(k); else return showToast(`اختار ${pickTxt(p.pick)} بس — شيل واحدة الأول`, 'error');
    render();
  }
  async function answer(choice, choices) {
    const p = S.play; if (!p || p.result || p.sending) return; p.sending = true; p.picked = choice;
    document.querySelectorAll('.qz-a').forEach((b) => { b.disabled = true; });
    try {
      const args = {p_slot: p.slot, p_kind: p.kind, p_choice: choice}; if (choices) args.p_choices = choices;
      const {data, error} = await sb.rpc('quiz_answer', args); if (error) throw error;
      clearInterval(S.timer); p.result = data; p.msg = data.correct ? pick(WIN) : data.timeout || choice === null ? pick(TIMEOUT) : pick(LOSE);
      render();
      if (data.correct) {
        SND.right(); confetti(data.double ? 260 : 160);
        setTimeout(() => { floatText(`+${data.points} ⭐`, document.querySelector('.qz-a.right')); SND.coin(); }, 300);
        if (data.streak_bonus) setTimeout(() => { floatText(`🔥 +${data.streak_bonus}`, document.getElementById('qz-res')); confetti(120); }, 1300);
      } else SND.wrong();
      load(true);
    } catch (e) { p.sending = false; showToast(errMsg(e), 'error'); if (/quiz_done/.test(e.message || '')) { S.play = null; load(); } else render(); }
  }

  // ---------------------------------------------------------------- views
  const avatar = (name, i) => `<div class="av" style="background:linear-gradient(135deg,${COLORS[i % 4][0]},${COLORS[i % 4][1]})">${esc(String(name || '؟').trim().charAt(0))}</div>`;
  function hero(h) {
    const me = h.me, d = new Date(h.day + 'T00:00:00Z');
    const dayName = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'][d.getUTCDay()];
    let chips = '', bar = '';
    if (me) {
      const L = lvl(me.earned), rank = me.owner ? 0 : (h.month || []).findIndex((r) => r.emp === me.emp) + 1;
      chips = `<div class="qz-chips"><span class="qz-chip">🪙 ${fmtNum(me.balance)} نقطة</span>
        <span class="qz-chip">${me.streak ? `<span class="qz-flame">🔥</span> سلسلة ${days(me.streak)}` : '🔥 ابدأ سلسلتك النهارده'}</span>
        <span class="qz-chip">${L.cur[1]} ${L.cur[2]}</span>${me.owner ? '<span class="qz-chip">👑 بتلعب للمتعة — خارج المنافسة</span>' : ''}${rank ? `<span class="qz-chip">${rank <= 3 ? ['🥇', '🥈', '🥉'][rank - 1] : '🏁'} المركز ${rank} هذا الشهر</span>` : ''}</div>`;
      bar = L.next ? `<div style="font-size:12px;margin-top:10px;opacity:.9">${fmtNum(L.next[0] - me.earned)} نقطة لحد «${L.next[1]} ${L.next[2]}»</div>
        <div class="qz-lvl"><div style="width:${Math.min(100, Math.round(((me.earned - L.cur[0]) / (L.next[0] - L.cur[0])) * 100))}%"></div></div>` : `<div style="font-size:13px;margin-top:10px">👑 وصلت لأعلى مستوى — أسطورة!</div>`;
    }
    const streakHint = me && me.streak ? `<div style="font-size:12px;opacity:.85;margin-top:6px">كل 7 أيام متتالية = +20 نقطة 🎁 — باقي ${days(7 - (me.streak % 7))}</div>` : '';
    return `<div class="qz-hero${h.thursday ? ' thu' : ''}"><div class="qz-bubbles"><span style="width:120px;height:120px;left:-30px;top:-30px"></span><span style="width:70px;height:70px;left:30%;bottom:-25px;animation-delay:1s"></span><span style="width:46px;height:46px;right:12%;top:16px;animation-delay:2s"></span></div>
      <div style="position:relative;display:flex;justify-content:space-between;gap:10px;align-items:flex-start">
        <div><h2>${h.thursday ? '⚡ تحدي الخميس' : '🧠 سؤال اليوم'}</h2><div class="sub">${dayName} ${d.getUTCDate()} ${MONTHS_AR[d.getUTCMonth()]}${h.thursday ? ' — 3 أسئلة × نقاط مضاعفة 🔥' : ' — 30 ثانية… وريّنا شطارتك 😎'}</div></div>
        <button class="qz-chip" id="qz-mute" title="الصوت" style="cursor:pointer;color:#fff;font-size:18px">${muted() ? '🔇' : '🔊'}</button></div>
      <div style="position:relative">${chips}${bar}${streakHint}</div></div>`;
  }
  function countdownHTML() {
    return `<div class="qz-slot" style="text-align:center;padding:26px"><div style="font-size:46px">⏰</div><div style="font-size:18px;font-weight:900;margin:6px 0">السؤال ينزل الساعة 11 الصبح</div>
      <div style="font-size:30px;font-weight:900;color:#7c3aed;letter-spacing:2px" id="qz-cd">—</div><div style="color:var(--text3);font-size:13px">هيوصلك إشعار على التطبيق وتليجرام 🔔</div></div>`;
  }
  function slotsHTML(h) {
    if (!h.player) {
      return `<div class="qz-slot" style="text-align:center;padding:22px"><div style="font-size:40px">👀</div><div style="font-weight:900;font-size:17px">أنت بتتابع اللعبة</div>
        <div style="color:var(--text2);margin-top:6px">جاوب النهارده <b>${h.answered_today}</b> من <b>${h.players}</b> لاعب${h.ready ? '' : ' — السؤال ينزل الساعة 11'}</div>
        ${isOwner() ? `<button class="btn btn-primary" style="margin-top:12px" data-page-go="quiz_bank">🗂️ بنك الأسئلة</button>` : ''}</div>`;
    }
    if (!h.ready) return countdownHTML();
    if (!(h.slots || []).length) return `<div class="qz-slot" style="text-align:center;padding:22px"><div style="font-size:40px">🧐</div><div style="font-weight:800">${h.has_questions ? 'مفيش سؤال النهارده — استنى بكرة!' : 'بنك الأسئلة لسه بيتجهز — قريباً جداً 🎉'}</div></div>`;
    const cards = h.slots.map((s, i) => {
      const lab = h.slots.length > 1 ? `سؤال ${i + 1} من ${h.slots.length}` : 'سؤال النهارده';
      if (s.state === 'done') {
        const r = s.result, ok = r.correct;
        return `<div class="qz-slot ${ok ? 'ok' : 'bad'}"><div style="display:flex;justify-content:space-between;align-items:center"><b>${lab}</b><span style="font-size:22px">${ok ? '✅' : '❌'}</span></div>
          <div style="font-size:26px;font-weight:900;margin:6px 0;color:${ok ? '#16a34a' : '#dc2626'}">${ok ? '+' + r.points + ' ⭐' : 'ولا يهمك 💪'}</div>
          <details><summary style="cursor:pointer;color:#7c3aed;font-weight:800;font-size:13px">شوف السؤال والإجابة</summary>
          <div style="font-size:14px;margin-top:8px;line-height:1.7"><b>${esc(r.q)}</b>${rightOf(r).map((k) => `<div style="margin-top:6px;color:#166534">✔ ${esc((r.choices || [])[k] || '')}</div>`).join('')}${r.explain ? `<div style="color:var(--text2);margin-top:6px">💡 ${esc(r.explain)}</div>` : ''}</div></details></div>`;
      }
      return `<div class="qz-slot" style="text-align:center;background:linear-gradient(135deg,#faf5ff,#fdf2f8)"><b>${lab}</b>${h.thursday ? '<div style="font-size:12px;color:#a16207;font-weight:800">⚡ نقاط مضاعفة</div>' : ''}
        <div><button class="qz-start" data-qz-open="${s.slot}" style="background:linear-gradient(135deg,#7c3aed,#db2777);color:#fff">${s.state === 'open' ? '⏳ كمّل' : '▶ ابدأ'}</button></div>
        <div style="font-size:12px;color:var(--text3);margin-top:10px">⏱️ 30 ثانية · محاولة واحدة · أسرع = نقاط أكتر</div></div>`;
    }).join('');
    const rv = h.review;
    const rev = rv ? (rv.state === 'done'
      ? `<div class="qz-slot ${rv.correct ? 'ok' : 'bad'}"><b>🔁 سؤال المراجعة</b><div style="font-size:20px;font-weight:900;margin-top:8px">${rv.correct ? '+5 ⭐ اتعلمتها خلاص 😎' : 'هتتعلمها المرة الجاية 📚'}</div></div>`
      : `<div class="qz-slot" style="text-align:center;background:linear-gradient(135deg,#ecfeff,#f0fdf4)"><b>🔁 سؤال مراجعة</b><div style="font-size:13px;color:var(--text2);margin:4px 0">سؤال غلطت فيه قبل كده — فرصة تعوضه (+5)</div>
          <button class="qz-start" data-qz-review="1" style="background:linear-gradient(135deg,#0ea5e9,#16a34a);color:#fff;font-size:17px;padding:10px 22px">${rv.state === 'open' ? '⏳ كمّل' : '🔁 جرّب تاني'}</button></div>`) : '';
    const own = h.me && h.me.owner ? `<div style="text-align:center;color:var(--text2);font-size:13px;margin:-4px 0 14px">جاوب النهارده <b>${h.answered_today}</b> من <b>${h.players}</b> موظف
      <button class="btn btn-ghost btn-sm" style="margin-inline-start:8px" data-page-go="quiz_bank">🗂️ بنك الأسئلة</button></div>` : '';
    return `<div class="qz-slots">${cards}${rev}</div>${own}`;
  }
  function playHTML() {
    const p = S.play; if (!p) return '';
    const r = p.result, left = r ? 0 : Math.max(0, (p.until - Date.now()) / 1000), f = left / 30;
    const col = f > 0.5 ? '#22c55e' : f > 0.25 ? '#eab308' : '#ef4444';
    const multi = (p.pick || 1) > 1;
    const btns = (p.choices || []).map((c, i) => {
      let cls = '';const ok = r && rightOf(r).includes(c.k), mine = r && picksOf(r).includes(c.k), on = !r && multi && (p.sel || []).includes(c.k);
      if (r) cls = ok ? 'right' : mine ? 'wrong' : 'dim'; else if (on) cls = 'sel';
      return `<button class="qz-a ${cls}" data-qz-ans="${c.k}" ${r || p.sending ? 'disabled' : ''} style="background:linear-gradient(135deg,${COLORS[i % 4][0]},${COLORS[i % 4][1]})">
        <span class="ic">${r ? (ok ? (mine || !multi ? '✔' : '☑️') : mine ? '✖' : '') : on ? '✅' : ['🅰', '🅱', '🅲', '🅳'][i]}</span>${esc(c.t)}</button>`;
    }).join('');
    const nSel = (p.sel || []).length;
    const pickBar = multi && !r ? `<div class="qz-pick">✌️ السؤال ده ليه ${pickTxt(p.pick)} صح — اختارهم وبعدين اضغط تأكيد (${nSel}/${p.pick})</div>` : '';
    const confirmBtn = multi && !r ? `<div style="text-align:center;margin-top:12px"><button class="btn btn-primary" id="qz-confirm" style="font-size:17px;padding:12px 28px" ${nSel === p.pick && !p.sending ? '' : 'disabled'}>✔ تأكيد الإجابة</button></div>` : '';
    const res = r ? `<div class="qz-res ${r.correct ? 'ok' : 'bad'}" id="qz-res"><div class="big">${esc(p.msg)}</div>
        ${r.correct ? `<div style="margin-top:6px;font-weight:800">+${r.points} نقطة${r.bonus ? ` (منها ${r.bonus * (r.double ? 2 : 1)} سرعة ⚡)` : ''}${r.double ? ' — مضاعفة 🔥' : ''} · ${fmtNum(r.secs, 1)} ثانية</div>` : ''}
        ${r.streak_bonus ? `<div style="margin-top:6px;font-weight:900;color:#ea580c">🔥 ${days(r.streak)} متتالية — +${r.streak_bonus} نقطة هدية!</div>` : ''}
        ${r.explain ? `<div style="margin-top:10px;line-height:1.8;background:rgba(255,255,255,.7);padding:10px 12px;border-radius:12px">💡 ${esc(r.explain)}</div>` : ''}
        ${!r.correct && p.kind === 'daily' ? '<div style="font-size:12px;color:var(--text2);margin-top:6px">🔁 السؤال ده هيرجعلك بعد أسبوع كمراجعة (+5)</div>' : ''}
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;flex-wrap:wrap;gap:8px"><span style="font-weight:900">🪙 رصيدك: ${fmtNum(r.balance)}</span>
        <button class="btn btn-primary" id="qz-close">تمام 👌</button></div></div>` : '';
    return `<div class="qz-play" id="qz-play"><div class="qz-top">
      <div class="qz-ring${!r && left <= 5 ? ' hurry' : ''}" id="qz-ring"><svg width="78" height="78"><circle cx="39" cy="39" r="36" fill="none" stroke="var(--bg4)" stroke-width="7"/>
        <circle id="qz-ring-c" cx="39" cy="39" r="36" fill="none" stroke="${col}" stroke-width="7" stroke-linecap="round" stroke-dasharray="226.2" style="stroke-dashoffset:${226.2 * (1 - f)};transition:stroke-dashoffset .1s linear,stroke .3s"/></svg>
        <div class="n" id="qz-ring-n" style="color:${col}">${r ? (r.correct ? '🎉' : '😅') : Math.ceil(left)}</div></div>
      <div style="flex:1"><span class="badge badge-gray">${CAT_ICON[p.cat] || '🎲'} ${esc(p.cat || '')}</span> ${'⭐'.repeat(p.level || 1)}${p.kind === 'review' ? ' <span class="badge badge-blue">🔁 مراجعة</span>' : ''}${p.double ? ' <span class="badge badge-gold">⚡ ×2</span>' : ''}
        <div class="qz-q" style="margin-top:6px">${esc(p.q)}</div></div></div>
      ${pickBar}<div class="qz-ans">${btns}</div>${confirmBtn}${res}</div>`;
  }
  function boardHTML(h) {
    const list = (S.board === 'week' ? h.week : h.month) || [], me = h.me && h.me.emp;
    const top = list.filter((r) => r.pts > 0).slice(0, 3);
    const pod = top.length ? `<div class="qz-podium">${[1, 0, 2].filter((i) => top[i]).map((i) => { const r = top[i];
      return `<div class="qz-pod">${avatar(r.name, i)}<div class="nm">${esc(r.name)}</div><div style="font-size:12px;color:var(--text3)">${esc(r.branch_name || '')}</div>
        <div style="font-weight:900;color:#7c3aed;margin:2px 0">${fmtNum(r.pts)} ⭐</div>
        <div class="bar" style="height:${[110, 80, 60][i]}px;background:linear-gradient(180deg,${['#facc15,#eab308', '#cbd5e1,#94a3b8', '#fdba74,#f97316'][i]})">${['🥇', '🥈', '🥉'][i]}</div></div>`; }).join('')}</div>`
      : `<div style="text-align:center;color:var(--text3);padding:22px">🏁 لسه محدش سجّل نقاط ${S.board === 'week' ? 'الأسبوع ده' : 'الشهر ده'} — كن الأول!</div>`;
    const rest = list.map((r, i) => `<div class="qz-row${r.emp === me ? ' me' : ''}"><b style="width:26px;text-align:center">${i < 3 && r.pts > 0 ? ['🥇', '🥈', '🥉'][i] : i + 1}</b>
      <div style="flex:1"><div style="font-weight:800">${esc(r.name)}${r.emp === me ? ' (أنت)' : ''}</div><div style="font-size:12px;color:var(--text3)">${esc(r.branch_name || '')} · ${esc(r.title)} · ✅ ${r.right}/${r.answered}</div></div>
      <b style="color:#7c3aed">${fmtNum(r.pts)}</b></div>`).join('');
    const owners = (S.board === 'week' ? h.owners_week : h.owners_month) || [];
    const own = owners.length ? `<div style="font-size:12px;color:var(--text3);margin:12px 0 6px;font-weight:800">👑 الملاك — بيلعبوا للمتعة (خارج الترتيب والجوايز)</div>` + owners.map((r) => `<div class="qz-row${r.emp === me ? ' me' : ''}" style="opacity:.9"><b style="width:26px;text-align:center">👑</b>
      <div style="flex:1"><div style="font-weight:800">${esc(r.name)}${r.emp === me ? ' (أنت)' : ''}</div><div style="font-size:12px;color:var(--text3)">${esc(r.title)} · ✅ ${r.right}/${r.answered}</div></div>
      <b style="color:#a16207">${fmtNum(r.pts)}</b></div>`).join('') : '';
    return `<div class="card" style="margin-bottom:16px"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"><h3 style="margin:0">🏆 لوحة الأبطال</h3>
      <div class="qz-tabs"><button data-qz-board="week" class="${S.board === 'week' ? 'on' : ''}">الأسبوع</button><button data-qz-board="month" class="${S.board === 'month' ? 'on' : ''}">الشهر</button></div></div>
      ${S.board === 'month' ? `<div style="font-size:12px;color:var(--text3);margin-top:6px">شهر ${monthLabel(h.month_key)} — الأول ياخد 🟡 الكرة الذهبية، و 80% صح أو أكتر (10 إجابات على الأقل) ياخد 🔵 الكرة الزرقاء</div>` : '<div style="font-size:12px;color:var(--text3);margin-top:6px">الأسبوع بيبدأ يوم السبت — الفرعين مع بعض 🤝</div>'}
      ${pod}<div style="max-height:420px;overflow:auto">${rest}${own}</div></div>`;
  }
  function shopHTML(h) {
    const bal = h.me ? h.me.balance : 0;
    const items = (h.shop || []).map((it) => `<div class="qz-item"><div class="ic">${esc(it.icon)}</div><div style="font-weight:800;min-height:44px">${esc(it.name)}</div>
      <div class="cost">🪙 ${fmtNum(it.cost)}</div><div class="qz-prog"><div style="width:${Math.min(100, Math.round((bal / it.cost) * 100))}%"></div></div>
      ${h.player && !h.me.owner ? (bal >= it.cost ? `<button class="btn btn-primary btn-sm" data-qz-buy="${it.id}" style="width:100%">اشتري 🛒</button>` : `<div style="font-size:12px;color:var(--text3)">باقي ${fmtNum(it.cost - bal)} نقطة</div>`) : ''}</div>`).join('');
    const st = {pending: ['⏳ بانتظار الموافقة', 'badge-gold'], approved: ['✅ تمت الموافقة', 'badge-green'], rejected: ['❌ مرفوض', 'badge-red'], cancelled: ['↩️ ملغي', 'badge-gray']};
    const reqs = (h.my_requests || []).map((r) => `<div class="qz-row"><span style="font-size:22px">${esc(r.icon || '🎁')}</span><div style="flex:1"><b>${esc(r.item_name)}</b>
      <div style="font-size:12px;color:var(--text3)">${fmtNum(r.cost)} نقطة${r.note ? ' — ' + esc(r.note) : ''}</div></div><span class="badge ${st[r.status][1]}">${st[r.status][0]}</span>
      ${r.status === 'pending' ? `<button class="btn btn-ghost btn-sm" data-qz-cancel="${r.id}">إلغاء</button>` : ''}</div>`).join('');
    return `<div class="card" style="margin-bottom:16px"><div style="display:flex;justify-content:space-between;align-items:center"><h3 style="margin:0">🛒 متجر النقاط</h3>${h.me ? `<b style="font-size:18px">🪙 ${fmtNum(bal)}</b>` : ''}</div>
      ${h.me && h.me.owner ? '<div style="font-size:12px;color:#a16207;margin:4px 0 0">👑 المتجر للموظفين بس — نقاطك للمتعة والتحدي</div>' : ''}
      <div style="font-size:12px;color:var(--text3);margin:4px 0 12px">النقاط بتتخصم لما تطلب، ولو المالك رفض بترجعلك كاملة</div>
      <div class="qz-shop">${items || '<div style="color:var(--text3)">المتجر فاضي حالياً</div>'}</div>
      ${reqs ? `<h4 style="margin:16px 0 8px">طلباتي</h4>${reqs}` : ''}</div>`;
  }
  function extrasHTML(h) {
    const aw = (h.awards || []).slice(0, 3).map((a) => `<div class="qz-row"><span style="font-size:24px">👑</span><div style="flex:1"><b>عبقري شهر ${esc(a.label || monthLabel(a.period))}</b>
      <div style="font-size:13px">${((a.data || {}).winners || []).map((w) => '🟡 ' + esc(w.name)).join(' · ') || '—'}${((a.data || {}).blues || []).length ? ' · ' + a.data.blues.map((w) => '🔵 ' + esc(w.name)).join(' · ') : ''}</div></div></div>`).join('');
    const levels = LEVELS.map((l) => `<span class="badge badge-gray" style="font-size:13px;padding:5px 10px">${l[1]} ${l[2]} · ${fmtNum(l[0])}+</span>`).join(' ');
    return `<div class="card" style="margin-bottom:16px">
      ${aw ? `<h3 style="margin:0 0 10px">👑 عباقرة الكريم</h3>${aw}<div style="height:12px"></div>` : ''}
      <h3 style="margin:0 0 8px">📜 قواعد اللعبة</h3>
      <div style="line-height:2;font-size:14px;color:var(--text2)">✅ إجابة صح = <b>10</b> نقاط + لحد <b>5</b> سرعة ⚡ · ❌ الغلط مفيهوش خصم<br>
      🔥 كل 7 أيام متتالية = <b>+20</b> (أيام الإجازة مش بتكسر السلسلة) · ⚡ الخميس = 3 أسئلة بنقاط مضاعفة<br>
      🔁 الغلط بيرجعلك بعد أسبوع مراجعة (+5) · 💡 اقترح سؤال ولو اتقبل = <b>+30</b></div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px">${levels}</div>
      ${h.player && !h.me.owner ? '<button class="btn btn-ghost" id="qz-suggest" style="margin-top:14px">💡 اقترح سؤال (+30 لو اتقبل)</button>' : ''}</div>`;
  }
  function page() {
    css();
    if (S.lastPage !== 'quiz') { S.lastPage = 'quiz'; load(true); }
    const h = S.home;
    if (!h) return S.err ? `<div class="card" style="color:var(--danger)">${esc(S.err)} <button class="btn btn-ghost btn-sm" id="qz-retry">إعادة المحاولة</button></div>` : loadingHTML;
    const tabs = `<div class="qz-tabs" style="margin-bottom:14px"><button data-qz-tab="play" class="${S.tab === 'play' ? 'on' : ''}">🎮 العب</button><button data-qz-tab="board" class="${S.tab === 'board' ? 'on' : ''}">🏆 الترتيب</button>
      <button data-qz-tab="shop" class="${S.tab === 'shop' ? 'on' : ''}">🛒 المتجر</button><button data-qz-tab="rules" class="${S.tab === 'rules' ? 'on' : ''}">📜 القواعد</button></div>`;
    let body = '';
    if (S.tab === 'play') body = playHTML() + (S.play && !S.play.result ? '' : slotsHTML(h) + boardHTML(h));
    else if (S.tab === 'board') body = boardHTML(h);
    else if (S.tab === 'shop') body = shopHTML(h);
    else body = extrasHTML(h);
    return hero(h) + tabs + body;
  }

  // ---------------------------------------------------------------- owner: question bank
  function bankPage() {
    css();
    if (!isOwner()) return `<div class="card" style="text-align:center;color:var(--text2);padding:36px">🔒 هذه الصفحة للمالك فقط</div>`;
    if (S.lastPage !== 'quiz_bank') { S.lastPage = 'quiz_bank'; loadAdmin(); }
    const A = S.admin; if (!A) return loadingHTML;
    const B = S.bank, qs = A.questions || [];
    const cnt = (s) => qs.filter((q) => q.status === s).length, pendingReq = (A.requests || []).filter((r) => r.status === 'pending').length;
    const tabs = `<div class="qz-tabs" style="margin-bottom:14px">${[['questions', `🗂️ الأسئلة (${qs.length})`], ['requests', `🛒 طلبات المتجر${pendingReq ? ` (${pendingReq})` : ''}`], ['shop', '🎁 المتجر'], ['stats', '📊 الإحصائيات والجوايز']]
      .map(([k, l]) => `<button data-qz-btab="${k}" class="${B.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    let body = '';
    if (B.tab === 'questions') {
      const sts = [['draft', '📝 مسودة'], ['suggested', '💡 مقترحة'], ['active', '✅ معتمدة'], ['off', '⏸ موقوفة'], ['rejected', '🚫 مرفوضة']];
      const term = B.q.trim();
      const list = qs.filter((q) => q.status === B.status && (!B.cat || q.cat === B.cat) && (!term || (q.q + JSON.stringify(q.choices)).includes(term)));
      body = `<div class="card" style="margin-bottom:12px;background:var(--bg3)"><div style="font-size:13px;color:var(--text2);line-height:1.9">
        الأسئلة الجاهزة كلها <b>مسودة</b> — راجعها (خصوصاً التداخلات الدوائية) واعتمدها. اللعبة بتستخدم <b>المعتمدة</b> بس، وكل سؤال ميتكررش قبل 75 يوم.
        ${(A.today || []).length ? `<br>📌 سؤال النهارده: ${(A.today || []).map((t) => esc(t.q || '—')).join(' · ')}` : ''}</div></div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px">
        <div class="qz-tabs">${sts.map(([k, l]) => `<button data-qz-st="${k}" class="${B.status === k ? 'on' : ''}">${l} ${cnt(k)}</button>`).join('')}</div>
        <select id="qz-cat" style="width:auto"><option value="">كل التصنيفات</option>${CATS.map((c) => `<option ${B.cat === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
        <input id="qz-search" placeholder="🔍 بحث" value="${esc(B.q)}" style="width:180px">
        <button class="btn btn-primary" id="qz-new">➕ سؤال جديد</button>
        ${list.length && B.status !== 'active' ? `<button class="btn btn-ghost" id="qz-approve-all">✅ اعتماد المعروض (${list.length})</button>` : ''}</div>
        ${list.map((q) => `<div class="qz-bank-q"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><div><span class="badge badge-gray">${CAT_ICON[q.cat] || '🎲'} ${esc(q.cat)}</span> ${'⭐'.repeat(q.level)}
          ${q.author_name && q.status === 'suggested' ? `<span class="badge badge-blue">💡 ${esc(q.author_name)}</span>` : ''}${q.n ? ` <span class="badge ${q.right / q.n < 0.4 ? 'badge-red' : 'badge-green'}">✅ ${Math.round((q.right / q.n) * 100)}% من ${q.n}</span>` : ''}</div>
          <div style="display:flex;gap:4px;flex-wrap:wrap">${q.status !== 'active' ? `<button class="btn btn-success btn-sm" data-qz-set="${q.id}" data-to="active">✅ اعتماد</button>` : `<button class="btn btn-ghost btn-sm" data-qz-set="${q.id}" data-to="off">⏸ إيقاف</button>`}
          ${q.status === 'suggested' ? `<button class="btn btn-ghost btn-sm" data-qz-set="${q.id}" data-to="rejected">🚫 رفض</button>` : ''}
          <button class="btn btn-ghost btn-sm" data-qz-edit="${q.id}">✏️</button><button class="btn btn-ghost btn-sm" data-qz-del="${q.id}">🗑️</button></div></div>
          <div style="font-weight:800;margin-top:8px;line-height:1.7">${esc(q.q)}</div>
          ${rightOf(q).length > 1 ? `<span class="badge badge-blue" style="margin-top:6px">✌️ ${rightOf(q).length} إجابات صح</span>` : ''}<div class="ch">${(q.choices || []).map((c, i) => `<div class="${rightOf(q).includes(i) ? 'ok' : ''}">${rightOf(q).includes(i) ? '✔ ' : ''}${esc(c)}</div>`).join('')}</div>
          ${q.explain ? `<div style="font-size:13px;color:var(--text2)">💡 ${esc(q.explain)}</div>` : ''}</div>`).join('') || '<div style="color:var(--text3);text-align:center;padding:20px">لا توجد أسئلة هنا</div>'}`;
    } else if (B.tab === 'requests') {
      const rs = A.requests || [];
      body = `<div class="card">${rs.length ? rs.map((r) => `<div class="qz-row"><span style="font-size:24px">${esc(r.icon || '🎁')}</span><div style="flex:1"><b>${esc(r.emp_name)}</b> — ${esc(r.item_name)}
        <div style="font-size:12px;color:var(--text3)">${fmtNum(r.cost)} نقطة · ${new Date(r.created_at).toLocaleString('ar-EG', {timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short'})}${r.note ? ' — ' + esc(r.note) : ''}${r.decided_by ? ' · ' + esc(r.decided_by) : ''}</div></div>
        ${r.status === 'pending' ? `<button class="btn btn-success btn-sm" data-qz-dec="${r.id}" data-to="approved">✅ موافقة</button><button class="btn btn-danger btn-sm" data-qz-dec="${r.id}" data-to="rejected">رفض</button>`
          : `<span class="badge ${r.status === 'approved' ? 'badge-green' : r.status === 'rejected' ? 'badge-red' : 'badge-gray'}">${{approved: 'تمت الموافقة', rejected: 'مرفوض', cancelled: 'ألغاه الموظف'}[r.status]}</span>`}</div>`).join('')
        : '<div style="color:var(--text3);text-align:center;padding:20px">لا توجد طلبات</div>'}
        <div style="font-size:12px;color:var(--text3);margin-top:8px">موافقتك على الكرة الزرقاء أو الذهبية بتضيف الكرة للموظف في «🎱 الكرات» تلقائياً.</div></div>`;
    } else if (B.tab === 'shop') {
      body = `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 style="margin:0">🎁 جوايز المتجر</h3><button class="btn btn-primary btn-sm" id="qz-item-new">➕ جايزة</button></div>
        ${(A.items || []).map((it) => `<div class="qz-row" style="${it.active ? '' : 'opacity:.5'}"><span style="font-size:26px">${esc(it.icon)}</span><div style="flex:1"><b>${esc(it.name)}</b>
          <div style="font-size:12px;color:var(--text3)">${fmtNum(it.cost)} نقطة · ${{prize: 'جايزة', ball_B: 'كرة زرقاء 🔵', ball_Y: 'كرة ذهبية 🟡'}[it.kind]}${it.active ? '' : ' · موقوفة'}</div></div>
          <button class="btn btn-ghost btn-sm" data-qz-item="${it.id}">✏️</button></div>`).join('')}</div>`;
    } else body = statsHTML(A);
    return tabs + body;
  }
  function statsHTML(A) {
    const part = A.participation || [], mx = Math.max(1, ...part.map((p) => p.n));
    const bars = part.length ? `<div style="display:flex;align-items:flex-end;gap:6px;height:130px;padding-top:10px">${part.map((p) => `<div style="flex:1;text-align:center"><div style="font-size:11px;font-weight:800">${p.n}</div>
      <div style="height:${Math.round((p.n / mx) * 90)}px;background:linear-gradient(180deg,#a855f7,#ec4899);border-radius:6px 6px 0 0"></div><div style="font-size:10px;color:var(--text3)">${p.day.slice(8)}/${+p.day.slice(5, 7)}</div></div>`).join('')}</div>`
      : '<div style="color:var(--text3)">لا توجد إجابات بعد</div>';
    const hard = (A.questions || []).filter((q) => q.n >= 3).sort((a, b) => a.right / a.n - b.right / b.n).slice(0, 5);
    const cats = A.cats || [], emps = [...new Map(cats.map((c) => [c.emp, c.name])).entries()], usedCats = CATS.filter((c) => cats.some((x) => x.cat === c));
    const cell = (e, c) => { const x = cats.find((y) => y.emp === e && y.cat === c); if (!x) return '<td style="color:var(--text3)">—</td>'; const p = Math.round((x.right / x.n) * 100);
      return `<td style="background:${p >= 80 ? '#dcfce7' : p >= 50 ? '#fef9c3' : '#fee2e2'}">${p}%<div style="font-size:10px;font-weight:500">${x.right}/${x.n}</div></td>`; };
    const pv = A.prev || {};
    return `<div class="card" style="margin-bottom:14px;background:linear-gradient(135deg,#faf5ff,#fff7ed)"><h3 style="margin:0 0 6px">🏆 جوايز الشهر</h3>
      <div style="font-size:13px;color:var(--text2);line-height:1.9">الأول في شهر ${monthLabel(pv.key)} ياخد 🟡 الكرة الذهبية + لقب «🧠 عبقري الشهر»، واللي إجاباته الصح 80% أو أكتر (10 إجابات على الأقل) ياخد 🔵 الكرة الزرقاء.</div>
      ${pv.done ? `<div style="margin-top:8px;font-weight:800;color:var(--success)">✅ اتوزعت جوايز ${monthLabel(pv.key)}</div>` : `<button class="btn btn-primary" id="qz-awards" style="margin-top:10px">🎉 وزّع جوايز ${monthLabel(pv.key)}</button>`}</div>
      <div class="card" style="margin-bottom:14px"><h3 style="margin:0">📈 المشاركة — آخر 14 يوم</h3>${bars}</div>
      <div class="card" style="margin-bottom:14px"><h3 style="margin:0 0 8px">🧗 أصعب الأسئلة</h3>${hard.map((q) => `<div class="qz-row"><b style="color:var(--danger)">${Math.round((q.right / q.n) * 100)}%</b><div style="flex:1;font-size:14px">${esc(q.q)}</div><span class="badge badge-gray">${esc(q.cat)}</span></div>`).join('') || '<div style="color:var(--text3)">محتاجين إجابات أكتر</div>'}</div>
      <div class="card" style="margin-bottom:14px"><h3 style="margin:0 0 8px">🎯 مستوى كل موظف في كل تصنيف — شهر ${monthLabel(A.month_key)}</h3>
      ${emps.length ? `<div class="table-wrap"><table class="qz-heat"><thead><tr><th>الموظف</th>${usedCats.map((c) => `<th>${CAT_ICON[c] || ''} ${c}</th>`).join('')}</tr></thead><tbody>
        ${emps.map(([e, n]) => `<tr><td style="text-align:right">${esc(n)}</td>${usedCats.map((c) => cell(e, c)).join('')}</tr>`).join('')}</tbody></table></div>` : '<div style="color:var(--text3)">لا توجد إجابات هذا الشهر</div>'}</div>`;
  }

  // ---------------------------------------------------------------- modals
  function modal(m) {
    if (m.type === 'quiz-q' || m.type === 'quiz-suggest') {
      const q = m.q || {cat: CATS[0], level: 1, q: '', choices: ['', '', '', ''], answer: 0, explain: ''};
      const sug = m.type === 'quiz-suggest';
      return `<div class="modal-header"><h3>${sug ? '💡 اقترح سؤال' : q.id ? '✏️ تعديل سؤال' : '➕ سؤال جديد'}</h3><button class="modal-close" id="modal-cancel">✕</button></div>
        ${sug ? '<div style="font-size:13px;color:var(--text2);margin-bottom:10px;background:var(--bg3);padding:8px 12px;border-radius:8px">لو المالك اعتمد سؤالك هتاخد <b>+30 نقطة</b> 🎉</div>' : ''}
        <div class="form-row"><div class="form-group"><label>التصنيف</label><select id="qz-f-cat">${CATS.map((c) => `<option ${q.cat === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
        <div class="form-group"><label>الصعوبة</label><select id="qz-f-level">${[1, 2, 3].map((l) => `<option value="${l}" ${q.level === l ? 'selected' : ''}>${'⭐'.repeat(l)}</option>`).join('')}</select></div></div>
        <div class="form-group"><label>السؤال</label><textarea id="qz-f-q" rows="2">${esc(q.q)}</textarea></div>
        <label style="font-size:13px;font-weight:700">الاختيارات — علّم الإجابة الصح ✔ <span style="font-weight:400;color:var(--text3)">(ممكن تعلّم 2 أو 3 لو السؤال ليه أكتر من إجابة صح)</span></label>
        ${[0, 1, 2, 3].map((i) => `<div style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" name="qz-f-ans" value="${i}" ${rightOf(q).includes(i) ? 'checked' : ''} style="width:auto">
          <input id="qz-f-c${i}" value="${esc((q.choices || [])[i] || '')}" placeholder="اختيار ${i + 1}"></div>`).join('')}
        <div class="form-group"><label>الشرح (يظهر بعد الإجابة)</label><textarea id="qz-f-ex" rows="2">${esc(q.explain || '')}</textarea></div>
        <div class="modal-footer"><button class="btn btn-ghost" id="modal-cancel-2">إلغاء</button><button class="btn btn-primary" id="qz-f-save">${sug ? 'إرسال 🚀' : 'حفظ'}</button></div>`;
    }
    if (m.type === 'quiz-reject') {
      return `<div class="modal-header"><h3>رفض الطلب</h3><button class="modal-close" id="modal-cancel">✕</button></div>
        <div class="form-group"><label>السبب (هيوصل للموظف، ونقاطه هترجعله)</label><textarea id="qz-rej-note" rows="2"></textarea></div>
        <div class="modal-footer"><button class="btn btn-ghost" id="modal-cancel-2">إلغاء</button><button class="btn btn-danger" id="qz-rej-send">رفض</button></div>`;
    }
    if (m.type === 'quiz-item') {
      const it = m.item || {name: '', icon: '🎁', cost: 500, kind: 'prize', active: true};
      return `<div class="modal-header"><h3>${it.id ? '✏️ تعديل جايزة' : '➕ جايزة جديدة'}</h3><button class="modal-close" id="modal-cancel">✕</button></div>
        <div class="form-row"><div class="form-group" style="max-width:90px"><label>أيقونة</label><input id="qz-i-icon" value="${esc(it.icon)}"></div><div class="form-group"><label>الاسم</label><input id="qz-i-name" value="${esc(it.name)}"></div></div>
        <div class="form-row"><div class="form-group"><label>السعر (نقاط)</label><input type="number" id="qz-i-cost" value="${it.cost}"></div>
        <div class="form-group"><label>النوع</label><select id="qz-i-kind">${[['prize', 'جايزة عادية'], ['ball_B', 'كرة زرقاء 🔵'], ['ball_Y', 'كرة ذهبية 🟡']].map(([k, l]) => `<option value="${k}" ${it.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="qz-i-active" ${it.active ? 'checked' : ''} style="width:auto"> متاحة في المتجر</label>
        <div class="modal-footer"><button class="btn btn-ghost" id="modal-cancel-2">إلغاء</button><button class="btn btn-primary" id="qz-i-save">حفظ</button></div>`;
    }
    return '';
  }

  // ---------------------------------------------------------------- actions
  async function run(fn, ok) {
    if (S.busy) return; S.busy = true;
    try { await fn(); if (ok) showToast(ok); } catch (e) { showToast(errMsg(e), 'error'); } finally { S.busy = false; }
  }
  const rpc = async (name, args) => { const {data, error} = await sb.rpc(name, args); if (error) throw error; return data; };
  function readQ() {
    const v = (id) => document.getElementById(id).value.trim();
    const answers = [...document.querySelectorAll('input[name="qz-f-ans"]:checked')].map((x) => +x.value);
    return {cat: v('qz-f-cat'), level: +v('qz-f-level'), q: v('qz-f-q'), choices: [0, 1, 2, 3].map((i) => v('qz-f-c' + i)),
      answers, answer: answers.length ? answers[0] : 0, explain: v('qz-f-ex')};
  }
  function bind() {
    const $ = (id) => document.getElementById(id);
    if (state.page !== 'quiz' && state.page !== 'quiz_bank') S.lastPage = null;
    if (state.page === 'quiz') {
      $('qz-retry')?.addEventListener('click', () => load());
      $('qz-mute')?.addEventListener('click', () => { localStorage.setItem('quizMute', muted() ? '0' : '1'); render(); });
      document.querySelectorAll('[data-qz-tab]').forEach((b) => b.onclick = () => { S.tab = b.dataset.qzTab; render(); });
      document.querySelectorAll('[data-qz-board]').forEach((b) => b.onclick = () => { S.board = b.dataset.qzBoard; render(); });
      document.querySelectorAll('[data-qz-open]').forEach((b) => b.onclick = () => open(+b.dataset.qzOpen, 'daily'));
      document.querySelectorAll('[data-qz-review]').forEach((b) => b.onclick = () => open(0, 'review'));
      document.querySelectorAll('[data-qz-ans]').forEach((b) => b.onclick = () => ((S.play && S.play.pick > 1) ? toggle(+b.dataset.qzAns) : answer(+b.dataset.qzAns)));
      $('qz-confirm')?.addEventListener('click', () => { const p = S.play; if (p && p.sel && p.sel.length === p.pick) answer(p.sel[0], p.sel.slice()); });
      document.querySelectorAll('[data-page-go]').forEach((b) => b.onclick = () => { state.page = b.dataset.pageGo; render(); });
      $('qz-close')?.addEventListener('click', () => { S.play = null; render(); });
      $('qz-suggest')?.addEventListener('click', () => { state.modal = {type: 'quiz-suggest'}; render(); });
      document.querySelectorAll('[data-qz-buy]').forEach((b) => b.onclick = () => {
        const it = (S.home.shop || []).find((x) => x.id === +b.dataset.qzBuy); if (!it || !confirm(`تشتري «${it.name}» بـ ${it.cost} نقطة؟`)) return;
        run(async () => { await rpc('quiz_shop_buy', {p_item: it.id}); SND.coin(); confetti(90); await load(true); }, '🛒 طلبك اتبعت للمالك');
      });
      document.querySelectorAll('[data-qz-cancel]').forEach((b) => b.onclick = () => { if (confirm('إلغاء الطلب؟ النقاط هترجعلك.')) run(async () => { await rpc('quiz_shop_cancel', {p_id: +b.dataset.qzCancel}); await load(true); }, 'اتلغى ورجعتلك النقاط'); });
      clearInterval(S.countdown);
      if ($('qz-cd')) {
        const tick = () => { const el = $('qz-cd'); if (!el) return clearInterval(S.countdown);
          const n = new Date(new Date().toLocaleString('en-US', {timeZone: 'Africa/Cairo'})), t = new Date(n); t.setHours(11, 0, 0, 0);
          const s = Math.max(0, Math.round((t - n) / 1000)); el.textContent = `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
          if (s <= 0) { clearInterval(S.countdown); load(true); } };
        tick(); S.countdown = setInterval(tick, 1000);
      }
      if (S.play && !S.play.result) startTimer();
    }
    if (state.page === 'quiz_bank' && isOwner()) {
      const B = S.bank;
      document.querySelectorAll('[data-qz-btab]').forEach((b) => b.onclick = () => { B.tab = b.dataset.qzBtab; render(); });
      document.querySelectorAll('[data-qz-st]').forEach((b) => b.onclick = () => { B.status = b.dataset.qzSt; render(); });
      $('qz-cat')?.addEventListener('change', (e) => { B.cat = e.target.value; render(); });
      $('qz-search')?.addEventListener('change', (e) => { B.q = e.target.value; render(); });
      $('qz-new')?.addEventListener('click', () => { state.modal = {type: 'quiz-q'}; render(); });
      $('qz-item-new')?.addEventListener('click', () => { state.modal = {type: 'quiz-item'}; render(); });
      document.querySelectorAll('[data-qz-item]').forEach((b) => b.onclick = () => { state.modal = {type: 'quiz-item', item: S.admin.items.find((x) => x.id === +b.dataset.qzItem)}; render(); });
      document.querySelectorAll('[data-qz-edit]').forEach((b) => b.onclick = () => { state.modal = {type: 'quiz-q', q: S.admin.questions.find((x) => x.id === +b.dataset.qzEdit)}; render(); });
      document.querySelectorAll('[data-qz-set]').forEach((b) => b.onclick = () => run(async () => { await rpc('quiz_q_status', {p_ids: [+b.dataset.qzSet], p_status: b.dataset.to}); await loadAdmin(); },
        {active: '✅ اتعمد', off: '⏸ اتوقف', rejected: 'اترفض'}[b.dataset.to]));
      document.querySelectorAll('[data-qz-del]').forEach((b) => b.onclick = () => { if (confirm('حذف السؤال؟ (لو اتسأل قبل كده هيتوقف بس عشان السجل)')) run(async () => { await rpc('quiz_q_delete', {p_id: +b.dataset.qzDel}); await loadAdmin(); }, 'تم'); });
      $('qz-approve-all')?.addEventListener('click', () => {
        const term = B.q.trim(), ids = S.admin.questions.filter((q) => q.status === B.status && (!B.cat || q.cat === B.cat) && (!term || (q.q + JSON.stringify(q.choices)).includes(term))).map((q) => q.id);
        if (confirm(`اعتماد ${ids.length} سؤال؟ اتأكد إنك راجعتهم 👀`)) run(async () => { await rpc('quiz_q_status', {p_ids: ids, p_status: 'active'}); await loadAdmin(); }, `✅ اتعمد ${ids.length} سؤال`);
      });
      document.querySelectorAll('[data-qz-dec]').forEach((b) => b.onclick = () => {
        if (b.dataset.to === 'rejected') { state.modal = {type: 'quiz-reject', id: +b.dataset.qzDec}; render(); return; }
        run(async () => { await rpc('quiz_shop_decide', {p_id: +b.dataset.qzDec, p_status: 'approved'}); await loadAdmin(); if (typeof BALLS !== 'undefined') BALLS.afterSave?.(); }, '✅ تمت الموافقة');
      });
      $('qz-awards')?.addEventListener('click', () => {
        const pv = S.admin.prev; if (!confirm(`توزيع جوايز ${monthLabel(pv.key)}؟ مش هينفع تتكرر.`)) return;
        run(async () => { const r = await rpc('quiz_month_awards', {p_key: pv.key, p_from: pv.from, p_to: pv.to, p_label: monthLabel(pv.key)});
          confetti(220); showToast(`👑 ${(r.winners || []).map((w) => w.name).join('، ') || 'لا يوجد فائز'} — 🔵 ${(r.blues || []).length}`);
          await loadAdmin(); if (typeof BALLS !== 'undefined') BALLS.afterSave?.(); });
      });
    }
    const mm = state.modal; if (!mm) return;
    if (mm.type === 'quiz-q' || mm.type === 'quiz-suggest') $('qz-f-save')?.addEventListener('click', () => {
      const q = readQ(); if (q.q.length < 8 || q.choices.some((c) => !c)) return showToast('اكتب السؤال والأربع اختيارات', 'error');
      if (!q.answers.length) return showToast('علّم الإجابة الصح ✔', 'error');
      if (q.answers.length > 3) return showToast('مينفعش الأربعة يبقوا صح — علّم 3 بالكتير', 'error');
      if (mm.type === 'quiz-suggest') run(async () => { await rpc('quiz_suggest', {p: q}); state.modal = null; render(); confetti(80); }, '💡 اقتراحك وصل للمالك — شكراً!');
      else run(async () => { await rpc('quiz_q_save', {p: {...q, id: mm.q && mm.q.id, status: 'active'}}); state.modal = null; await loadAdmin(); }, 'تم الحفظ ✓');
    });
    if (mm.type === 'quiz-reject') $('qz-rej-send')?.addEventListener('click', () => {
      const note = $('qz-rej-note').value.trim(); if (note.length < 2) return showToast('اكتب السبب', 'error');
      run(async () => { await rpc('quiz_shop_decide', {p_id: mm.id, p_status: 'rejected', p_note: note}); state.modal = null; await loadAdmin(); }, 'اترفض ورجعت النقاط');
    });
    if (mm.type === 'quiz-item') $('qz-i-save')?.addEventListener('click', () => {
      const p = {id: mm.item && mm.item.id, name: $('qz-i-name').value.trim(), icon: $('qz-i-icon').value.trim(), cost: +$('qz-i-cost').value, kind: $('qz-i-kind').value, active: $('qz-i-active').checked};
      run(async () => { await rpc('quiz_item_save', {p}); state.modal = null; await loadAdmin(); }, 'تم الحفظ ✓');
    });
  }

  // ---------------------------------------------------------------- hooks
  function nav(groups) {
    if (!state.user || !(player() || isOwner())) return groups;
    const items = [{id: 'quiz', icon: '🧠', label: 'سؤال اليوم', badge: pendingMine() ? '!' : ''}];
    if (isOwner()) {
      const A = S.admin, n = A ? (A.requests || []).filter((r) => r.status === 'pending').length + (A.questions || []).filter((q) => q.status === 'suggested').length : 0;
      items.push({id: 'quiz_bank', icon: '🗂️', label: 'بنك الأسئلة', badge: n || ''});
    }
    const g = groups.find((x) => x.group === 'حسابي');
    if (g) g.items.splice(isOwner() ? g.items.length : 0, 0, ...items); else groups.unshift({group: 'حسابي', items});
    return groups;
  }
  function renderPage(p) { if (p === 'quiz') return page(); if (p === 'quiz_bank') return bankPage(); return ''; }
  function label(p) { return p === 'quiz' ? '🧠 سؤال اليوم' : p === 'quiz_bank' ? '🗂️ بنك الأسئلة' : ''; }
  function onLogin() {
    S.home = null; S.admin = null; S.play = null; S.lastPage = null; S.tab = 'play';
    if (player() || isOwner()) load(true);
    if (isOwner()) setTimeout(() => { sb.rpc('quiz_admin').then(({data}) => { if (data) { S.admin = data; render(); } }); }, 1500);
  }
  return {nav, renderPage, label, modal, bind, onLogin};
})();
