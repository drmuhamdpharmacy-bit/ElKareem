// صيدليات الكريم — ai-assist (🤖 المساعد الذكي, Claude)
// One Edge Function, three uses — each checks who is calling before anything is sent to the AI:
//   • mode "owner": an owner asks about the app's numbers. The owner's own app sends the data it already shows
//                   (sales, profit, salaries, KPI, attendance, tasks…); only an owner is accepted.
//   • mode "rx":    a staff member asks the AI to read the prescription photo of a customer order. The photo is
//                   fetched with the staff member's own sign-in (same check as showing it), read once, saved.
//   • mode "cust":  a signed-in customer of the customer app asks a general question (branches, hours, services,
//                   how to order). No health profile is sent. Medical questions are sent to a pharmacist.
// Every call is logged in «ai_usage» with its cost; when the month reaches the cap (ai_settings) the AI stops.
// Secret needed (Supabase → Edge Functions → Secrets): ANTHROPIC_API_KEY. Deploy with «Verify JWT» OFF:
// the function checks the caller itself (the customer app has no Supabase sign-in).
import Anthropic from "npm:@anthropic-ai/sdk@1";
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const claude = new Anthropic(); // reads ANTHROPIC_API_KEY (and ANTHROPIC_BASE_URL if set)
const MODEL = "claude-opus-5-6";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
class Stop extends Error { constructor(public code: string, public status = 400) { super(code); } }

// $ per million tokens (input, output). Unknown models (a fallback) are priced high so the cap stays safe.
const PRICE: Record<string, [number, number]> = { "claude-opus-5-6": [4, 20] };
function costOf(model: string, u: Anthropic.Beta.BetaUsage): number {
  const [i, o] = PRICE[model] ?? [5, 25];
  const inp = (u.input_tokens ?? 0) * i + (u.cache_creation_input_tokens ?? 0) * i * 1.25 + (u.cache_read_input_tokens ?? 0) * i * 0.1;
  return (inp + (u.output_tokens ?? 0) * o) / 1e6;
}

async function settings() {
  const { data } = await admin.from("ai_settings").select("*").eq("id", 1).maybeSingle();
  if (!data) throw new Stop("ai_not_installed", 503);
  return data as { enabled: boolean; owner_chat: boolean; rx_reader: boolean; cust_helper: boolean; monthly_cap_usd: number; cust_daily_limit: number };
}
async function checkCap(cap: number) {
  const { data: start } = await admin.rpc("_ai_month_start");
  const { data } = await admin.from("ai_usage").select("cost_usd").gte("at", start);
  const spent = (data ?? []).reduce((t: number, r: { cost_usd: number }) => t + Number(r.cost_usd), 0);
  if (spent >= Number(cap)) throw new Stop("ai_cap", 429);
}
async function logUse(feature: string, who: string, msg: Anthropic.Beta.BetaMessage | null, ok = true) {
  const u = msg?.usage;
  await admin.from("ai_usage").insert({
    feature, who, ok, model: msg?.model ?? null,
    input_tokens: u?.input_tokens ?? 0, output_tokens: u?.output_tokens ?? 0,
    cache_read: u?.cache_read_input_tokens ?? 0, cache_write: u?.cache_creation_input_tokens ?? 0,
    cost_usd: u ? costOf(msg!.model, u) : 0,
  });
}
// the caller's own Supabase sign-in (staff app)
function userClient(req: Request) {
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) throw new Stop("not_signed_in", 401);
  return createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
}
async function me(req: Request) {
  const uc = userClient(req);
  const { data, error } = await uc.rpc("ai_me");
  if (error || !data?.id) throw new Stop("not_signed_in", 401);
  return { uc, me: data as { id: string; role: string; name: string; branch: string | null } };
}
// chat history from the app: only plain user/assistant text, bounded
function history(raw: unknown, maxTurns = 20, maxChars = 4000): Anthropic.Beta.BetaMessageParam[] {
  if (!Array.isArray(raw) || !raw.length) throw new Stop("bad_request");
  const out = raw.slice(-maxTurns).map((m: any) => {
    if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string" || !m.content.trim()) throw new Stop("bad_request");
    return { role: m.role, content: m.content.slice(0, maxChars) } as Anthropic.Beta.BetaMessageParam;
  });
  while (out.length && out[0].role !== "user") out.shift();
  if (!out.length || out[out.length - 1].role !== "user") throw new Stop("bad_request");
  return out;
}
const textOf = (m: Anthropic.Beta.BetaMessage) =>
  m.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("\n").trim();

async function ask(params: Record<string, unknown>) {
  // refusal → Anthropic re-runs it on its recommended fallback model (fallbacks: "default")
  return await claude.beta.messages.create({
    model: MODEL, betas: [FALLBACK_BETA], fallbacks: "default", ...params,
  } as any) as Anthropic.Beta.BetaMessage;
}

// ---------------------------------------------------------------- owner: questions about the app's numbers
const OWNER_SYS = `أنت «المساعد الذكي» لصيدليات الكريم، تساعد المالك فقط في فهم أرقام التطبيق.
- اكتب بالعربية المصرية الواضحة، باختصار، وابدأ بالإجابة مباشرة. استخدم أرقامًا من البيانات واذكر الشهر والفرع.
- اعتمد فقط على «بيانات التطبيق» المرفقة. لو المعلومة غير موجودة فيها قل ذلك صراحة ولا تخمّن أرقامًا.
- الشهور هي شهور الرواتب (من يوم 26 للشهر السابق إلى 25). المبالغ بالجنيه المصري.
- لما تقارن أو تحسب نسبة وضّح الحساب في سطر قصير. اقترح خطوة عملية واحدة أو اثنتين لو مفيد.
- لا تغيّر أي بيانات ولا تدّعي أنك نفذت أي إجراء؛ أنت تقرأ وتحلل فقط.
- استخدم قوائم قصيرة أو جدول Markdown صغير عند المقارنة.`;

async function ownerChat(req: Request, body: any, st: Awaited<ReturnType<typeof settings>>) {
  if (!st.owner_chat) throw new Stop("ai_off", 403);
  const { me: m } = await me(req);
  if (m.role !== "owner") throw new Stop("owner_only", 403);
  const context = typeof body.context === "string" ? body.context.slice(0, 400_000) : "";
  const messages = history(body.messages);
  await checkCap(st.monthly_cap_usd);
  let msg: Anthropic.Beta.BetaMessage | null = null;
  try {
    msg = await ask({
      max_tokens: 6000,
      output_config: { effort: "medium" },
      system: [
        { type: "text", text: OWNER_SYS },
        { type: "text", text: `بيانات التطبيق (JSON):\n${context}`, cache_control: { type: "ephemeral" } },
      ],
      messages,
    });
  } finally { await logUse("owner", `user:${m.id}`, msg, !!msg); }
  if (msg.stop_reason === "refusal") return json({ answer: "معذرة، لم أستطع الإجابة على هذا السؤال." });
  return json({ answer: textOf(msg) || "—", truncated: msg.stop_reason === "max_tokens" });
}

// ---------------------------------------------------------------- staff: read a prescription photo
const RX_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["readable", "kind", "items", "notes", "warnings"],
  properties: {
    readable: { type: "boolean" },
    kind: { type: "string", enum: ["prescription", "medicine_box", "other"] },
    items: {
      type: "array",
      items: {
        type: "object", additionalProperties: false,
        required: ["name", "strength", "form", "dose", "frequency", "duration", "confidence"],
        properties: {
          name: { type: "string" },
          strength: { type: ["string", "null"] },
          form: { type: ["string", "null"] },
          dose: { type: ["string", "null"] },
          frequency: { type: ["string", "null"] },
          duration: { type: ["string", "null"] },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
        },
      },
    },
    notes: { type: ["string", "null"] },
    warnings: { type: "array", items: { type: "string" } },
  },
};
const RX_PROMPT = `هذه صورة أرسلها عميل لصيدلية (روشتة طبيب أو علبة دواء). اقرأ الأدوية المكتوبة لمساعدة الصيدلي.
- name: اسم الدواء كما هو مكتوب (بالإنجليزية غالبًا). strength: التركيز. form: الشكل (أقراص، شراب…). dose / frequency / duration: الجرعة وعدد المرات والمدة كما هي في الصورة، بالعربية.
- confidence = low لأي كلمة غير واضحة بخط اليد؛ لا تخمّن اسمًا غير مقروء، اكتب ما تراه مع confidence = low.
- اترك الحقل null لو غير مكتوب. notes: ملاحظة قصيرة بالعربية للصيدلي (مثلاً تاريخ الروشتة أو اسم الطبيب لو مهم) أو null.
- warnings: تنبيهات قصيرة بالعربية للصيدلي فقط عند وجود سبب واضح (تكرار نفس المادة، جرعة تبدو غير معتادة، أجزاء غير مقروءة). لا تقدم تشخيصًا.
- readable = false لو الصورة ليست روشتة/دواء أو غير مقروءة إطلاقًا، و items فارغة.`;

async function readRx(req: Request, body: any, st: Awaited<ReturnType<typeof settings>>) {
  if (!st.rx_reader) throw new Stop("ai_off", 403);
  const { uc, me: m } = await me(req);
  const id = Number(body.order_id);
  if (!Number.isInteger(id) || id <= 0) throw new Stop("bad_request");
  const { data: img, error } = await uc.rpc("staff_cust_order_image", { p_id: id }); // same access check as the photo itself
  if (error) throw new Stop(/not_allowed/.test(error.message) ? "not_allowed" : "not_found", 403);
  const mm = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/s.exec(String(img ?? ""));
  if (!mm) throw new Stop("no_image", 404);
  if (!body.again) {
    const { data: o } = await admin.from("cust_orders").select("ai_read,ai_read_at").eq("id", id).maybeSingle();
    if (o?.ai_read) return json({ result: o.ai_read, at: o.ai_read_at, cached: true });
  }
  await checkCap(st.monthly_cap_usd);
  let msg: Anthropic.Beta.BetaMessage | null = null;
  try {
    msg = await ask({
      max_tokens: 8000,
      output_config: { effort: "medium", format: { type: "json_schema", schema: RX_SCHEMA } },
      messages: [{ role: "user", content: [
        { type: "image", source: { type: "base64", media_type: mm[1], data: mm[2] } },
        { type: "text", text: RX_PROMPT },
      ] }],
    });
  } finally { await logUse("rx", `user:${m.id}`, msg, !!msg); }
  if (msg.stop_reason !== "end_turn") throw new Stop(msg.stop_reason === "refusal" ? "ai_refused" : "ai_failed", 502);
  const blocks = msg.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text");
  let result: any;
  try { result = JSON.parse(blocks[blocks.length - 1]?.text ?? ""); } catch { throw new Stop("ai_failed", 502); }
  const at = new Date().toISOString();
  await admin.from("cust_orders").update({ ai_read: result, ai_read_at: at }).eq("id", id);
  return json({ result, at });
}

// ---------------------------------------------------------------- customer app: general questions
const CUST_SYS = `أنت «مساعد صيدليات الكريم» داخل تطبيق العملاء. ترد بالعربية المصرية بلطف وباختصار (3–5 أسطر غالبًا).
مسموح: معلومات الفروع (العناوين، التليفونات، المواعيد، الخدمات، مفتوح الآن أم لا) من «بيانات الفروع»، وشرح استخدام التطبيق:
طلب دواء أو إرسال صورة روشتة من «اطلب»، الاستشارة مع الصيدلي من نفس المكان بنوع «استشارة»، نقاط الفواتير والأختام، تفعيل التنبيهات.
ممنوع: التشخيص، أو تحديد جرعة، أو اقتراح دواء لحالة، أو تعديل علاج، أو أي حكم طبي. في هذه الحالة قل بلطف إن الصيدلي هيساعده،
واقترح إرسال «استشارة» من التطبيق أو الاتصال بالفرع. لأي أعراض خطيرة (ألم صدر، صعوبة تنفس، نزيف، تشنجات، تسمم، فقدان وعي) قل فورًا:
اتصل بالإسعاف 123 أو توجه لأقرب طوارئ.
لا تَعِد بتوفر صنف أو بسعر؛ قل إن الفرع يؤكد ذلك. لو المعلومة غير موجودة في البيانات قل إنك لا تعرفها واقترح الاتصال بالفرع.
لا تطلب من العميل بيانات شخصية أو صحية.`;

async function custChat(body: any, st: Awaited<ReturnType<typeof settings>>) {
  if (!st.cust_helper) throw new Stop("ai_off", 403);
  const { data: c, error } = await admin.rpc("ai_cust_check", { p_token: String(body.token ?? "") });
  if (error || !c?.id) throw new Stop("not_signed_in", 401);
  const who = `cust:${c.id}`;
  const since = new Date(Date.now() - 24 * 3600e3).toISOString();
  const { data: used } = await admin.from("ai_usage").select("id").eq("who", who).gte("at", since).limit(500);
  if ((used ?? []).length >= st.cust_daily_limit) throw new Stop("cust_limit", 429);
  const messages = history(body.messages, 12, 1000);
  await checkCap(st.monthly_cap_usd);
  const { data: br } = await admin.rpc("cust_branch_status");
  const now = new Date().toLocaleString("ar-EG", { timeZone: "Africa/Cairo", weekday: "long", hour: "numeric", minute: "2-digit" });
  let msg: Anthropic.Beta.BetaMessage | null = null;
  try {
    msg = await ask({
      max_tokens: 1500,
      output_config: { effort: "low" },
      system: [
        { type: "text", text: CUST_SYS },
        { type: "text", text: `بيانات الفروع (JSON):\n${JSON.stringify(br ?? [])}\nالوقت الآن في القاهرة: ${now}` },
      ],
      messages,
    });
  } finally { await logUse("cust", who, msg, !!msg); }
  if (msg.stop_reason === "refusal") return json({ answer: "معذرة، لا أستطيع المساعدة في هذا. تقدر تبعت «استشارة» للصيدلي من التطبيق." });
  return json({ answer: textOf(msg) || "—" });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const st = await settings();
    if (!st.enabled) throw new Stop("ai_off", 403);
    if (body.mode === "owner") return await ownerChat(req, body, st);
    if (body.mode === "rx") return await readRx(req, body, st);
    if (body.mode === "cust") return await custChat(body, st);
    throw new Stop("bad_request");
  } catch (e) {
    if (e instanceof Stop) return json({ error: e.code }, e.status);
    if (e instanceof Anthropic.AuthenticationError) return json({ error: "ai_key" }, 500);
    if (e instanceof Anthropic.RateLimitError) return json({ error: "ai_busy" }, 429);
    if (e instanceof Anthropic.APIError) { console.error("claude", e.status, e.message); return json({ error: "ai_failed" }, 502); }
    console.error(e);
    return json({ error: "server" }, 500);
  }
});
