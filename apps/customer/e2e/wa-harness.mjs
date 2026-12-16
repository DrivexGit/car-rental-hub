// Shared fake backend for the WhatsApp assistant tests: Supabase (PostgREST + auth + storage), the AI provider and WhatsApp, all in-process.
// The AI's answers are scripted per test, so these tests check the plumbing and the safety rules, never the wording. Nothing real is read, written or sent.
import { createHmac } from "node:crypto";
import { createServer } from "vite";

export async function createHarness(extraEnv = {}) {
  Object.assign(process.env, {
    SUPABASE_URL: "https://fake.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service", VITE_SUPABASE_ANON_KEY: "anon", TENANT_ID: "t1", AUTH_SECRET: "s",
    WHATSAPP_VERIFY_TOKEN: "v", WHATSAPP_APP_SECRET: "app-secret", WHATSAPP_TOKEN: "wa-token", WHATSAPP_PHONE_NUMBER_ID: "PN1",
    AI_API_KEY: "ai-key", AI_BASE_URL: "https://fake.ai/v1", WA_AI_ENABLED: "true", ...extraEnv,
  });
  delete process.env.STRIPE_SECRET_KEY;
  process.env.STAFF_WEBHOOK_URL = "https://staff.fake/hook";

  const H = { T: {}, sent: [], aiCalls: [], secondCalls: [], second: "sales", signedIn: new Set(), script: [], media: {}, downloads: [], stripe: [], staffCalls: [], results: [] };
  let uid = 0;
  const clock0 = Math.floor(Date.now() / 1000);
  let clock = clock0;

  H.reset = () => {
    Object.assign(H.T, {
      leads: [{ id: "lead1", tenant_id: "t1", whatsapp_number: "971501234567", full_name: "Sara", current_stage: "new_lead", created_at: "2026-01-01" }],
      customers: [], messages: [], notifications: [], conversation_states: [], reservations: [], invoices: [], invoice_items: [], customer_documents: [],
      urgent_requests: [], auth_attempts: [], otp_codes: [], payments: [], offers: [], faq_entries: [{ id: "f1", tenant_id: "t1", category: "Security Deposit", question: "Deposit?", answer: "1000 AED blocked.", is_active: true, sort_order: 1 }],
      vehicles: [
        { id: "v1", tenant_id: "t1", make: "Toyota", model: "Fortuner", year: 2025, categories_raw: "SUV", daily_price: 250, weekly_price: 1500, monthly_price: 5000, status: "available", is_active: true, plate_number: "A1" },
        { id: "v2", tenant_id: "t1", make: "Nissan", model: "Kicks", year: 2025, categories_raw: "SUV", daily_price: 150, weekly_price: 900, monthly_price: 3000, status: "available", is_active: true, plate_number: "A2" },
      ],
      vehicle_images: [{ id: "img1", tenant_id: "t1", vehicle_id: "v1", storage_path: "v1/front.jpg", file_name: "front.jpg", is_primary: true, sort_order: 0 }],
    });
    H.failImage = false; H.sent.length = 0; H.aiCalls.length = 0; H.secondCalls.length = 0; H.second = "sales"; H.signedIn.clear(); H.downloads.length = 0; H.stripe.length = 0; H.staffCalls.length = 0; delete process.env.STRIPE_SECRET_KEY; H.script = []; H.media = { MEDIA1: { mime: "image/jpeg" }, MEDIA2: { mime: "image/jpeg" }, MEDIA3: { mime: "image/jpeg" } };
    H.transcript = "I need the Fortuner tomorrow for 3 days"; H.transcriptionCalls = [];
  };
  H.reset();

  const match = (row, u) => {
    for (const [k, v] of u.searchParams) {
      if (["select", "order", "limit", "offset", "on_conflict", "columns", "not"].includes(k)) continue;
      const val = k.includes("->>") ? row[k.split("->>")[0]]?.[k.split("->>")[1]] : row[k];
      const [op, ...rest] = v.split("."); const arg = rest.join(".");
      if (op === "eq" && String(val) !== arg) return false;
      if (op === "neq" && String(val) === arg) return false;
      if (op === "gte" && !(String(val) >= arg)) return false;
      if (op === "lte" && !(Number(val) <= Number(arg))) return false;
      if (op === "lt" && !(String(val) < arg)) return false;
      if (op === "gt" && !(String(val) > arg)) return false;
      if (op === "is" && arg === "null" && val != null) return false;
      if (op === "in" && !arg.replace(/[()"]/g, "").split(",").includes(String(val))) return false;
      if (op === "ilike" && !new RegExp("^" + arg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$", "i").test(String(val ?? ""))) return false;
    }
    const not = u.searchParams.get("not");
    if (not) { const [col, , list] = not.split(/\.(in)\./); if (list.replace(/[()]/g, "").split(",").includes(String(row[col]))) return false; }
    return true;
  };

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const req = new Request(input, init);
    const u = new URL(req.url);
    const j = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
    if (u.hostname === "fake.ai") {
      if (u.pathname.endsWith("/audio/transcriptions")) {
        H.transcriptionCalls.push(true);
        if (H.transcript === "ERROR") return j(500, { error: { code: "server_error" } });
        return j(200, { text: H.transcript ?? "" });
      }
      const body = await req.json();
      // round 7: the model's second opinion on a danger word (api/_wa-second.ts) is a separate kind of call: it never uses the scripted answers of the chat
      if (body.response_format?.json_schema?.name === "verdict") {
        H.secondCalls.push(body);
        const a = typeof H.second === "function" ? H.second(body) : H.second;
        if (a === "ERROR") return j(500, { error: { code: "server_error" } });
        if (a === "HANG") return new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(new DOMException("timed out", "TimeoutError"))));
        if (a === "INVALID") return j(200, { choices: [{ message: { content: "I think it is fine, the customer is safe" } }] });
        return j(200, { choices: [{ message: { content: JSON.stringify({ verdict: a }) } }] });
      }
      H.aiCalls.push(body);
      const next = H.script.shift();
      if (!next) return j(200, { choices: [{ message: { role: "assistant", content: "OK" } }] });
      if (next === "ERROR") return j(500, { error: { code: "server_error" } });
      return j(200, { choices: [{ message: next }] });
    }
    if (u.hostname === "staff.fake") { H.staffCalls.push(await req.json()); return j(200, {}); }
    if (u.hostname === "api.stripe.com") { const id = "cs_" + ++uid; H.stripe.push(id); return j(200, { id, url: `https://checkout.stripe.com/c/pay/${id}` }); }
    if (u.hostname === "graph.facebook.com") {
      if (req.method === "POST") { const body = await req.json(); if (H.failImage && body.type === "image") return j(500, { error: { code: 1, message: "image failed" } }); H.sent.push(body); return j(200, { messages: [{ id: "wamid.out" + H.sent.length }] }); }
      const m = u.pathname.match(/\/(MEDIA\d)$/), f = u.pathname.match(/\/file\/(MEDIA\d)$/);
      const hang = () => new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(new DOMException("timed out", "TimeoutError"))));
      if (f) { H.downloads.push(f[1]); const med = H.media[f[1]] ?? {}; return new Response(med.bytes ?? new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]), { status: 200, headers: med.length ? { "content-length": String(med.length) } : {} }); }
      if (m && H.media[m[1]]?.hang) return hang(); // WhatsApp not answering: only the caller's timeout ends it
      if (m && H.media[m[1]]) return j(200, { url: `https://graph.facebook.com/file/${m[1]}`, mime_type: H.media[m[1]].mime, ...(H.media[m[1]].file_size ? { file_size: H.media[m[1]].file_size } : {}) });
      return j(404, {});
    }
    if (!u.hostname.endsWith("fake.supabase.co")) return realFetch(input, init);
    if (u.pathname === "/auth/v1/token") return j(200, { access_token: "at", refresh_token: "rt", token_type: "bearer", expires_in: 3600, user: { id: "u1" } });
    const au = u.pathname.match(/^\/auth\/v1\/admin\/users\/([^/]+)$/);
    if (au && req.method === "GET") return j(200, { id: au[1], email: au[1] + "@x", ...(H.signedIn.has(au[1]) ? { last_sign_in_at: new Date().toISOString() } : {}) });
    if (u.pathname === "/auth/v1/admin/users") { const b = await req.json(); return j(200, { id: "cust" + ++uid, email: b.email, user_metadata: b.user_metadata }); }
    if (u.pathname.startsWith("/storage/v1/object/")) return j(200, { Key: u.pathname.replace("/storage/v1/object/", "") });
    const table = u.pathname.split("/").pop();
    const rows = H.T[table] ?? [];
    const one = (req.headers.get("accept") || "").includes("pgrst.object");
    if (req.method === "HEAD" || (req.method === "GET" && (req.headers.get("prefer") || "").includes("count=exact"))) {
      const n = rows.filter((r) => match(r, u)).length;
      return new Response(null, { status: 200, headers: { "content-range": `*/${n}` } });
    }
    if (req.method === "GET") {
      let out = rows.filter((r) => match(r, u));
      const order = u.searchParams.get("order");
      if (order) { const [col, dir] = order.split("."); out = [...out].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (dir === "desc" ? -1 : 1)); }
      const limit = Number(u.searchParams.get("limit")); if (limit) out = out.slice(0, limit);
      if (one) return out.length ? j(200, out[0]) : j(406, { code: "PGRST116", message: "0 rows" });
      return j(200, out);
    }
    if (req.method === "POST") {
      const b = await req.json(); const list = (Array.isArray(b) ? b : [b]).map((r) => ({ id: r.id ?? `${table}${++uid}`, created_at: new Date().toISOString(), ...r }));
      if (table === "invoices") list.forEach((r) => (r.number ??= "INV-TEST-" + uid, r.status ??= "pending", r.issued_at ??= new Date().toISOString(), r.consolidated_into ??= null));
      if (table === "otp_codes") list.forEach((r) => (r.attempts ??= 0));
      if (table === "conversation_states") list.forEach((r) => (r.handoff_needed ??= false, r.updated_at ??= new Date().toISOString()));
      (H.T[table] ??= []).push(...list);
      return j(201, one ? list[0] : list);
    }
    if (req.method === "PATCH") { const b = await req.json(); const hit = rows.filter((r) => match(r, u)); hit.forEach((r) => Object.assign(r, b)); return j(200, one ? hit[0] ?? null : hit); }
    if (req.method === "DELETE") { const hit = rows.filter((r) => match(r, u)); H.T[table] = rows.filter((r) => !hit.includes(r)); return j(200, one ? hit[0] ?? null : hit); }
    return j(200, []);
  };

  H.server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
  H.load = (p) => H.server.ssrLoadModule(p);
  const { POST } = await H.load("/api/_whatsapp-webhook.ts");

  H.check = (name, pass, extra = "") => H.results.push({ name, pass: !!pass, extra });
  H.say = async (text, extra = {}, from = "971501234567") => {
    clock += 60;
    const m = { from, id: "wamid.in" + clock + "." + ++uid, timestamp: String(clock), type: "text", text: { body: text }, ...extra };
    if (extra.type && extra.type !== "text") delete m.text;
    const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { contacts: [{ wa_id: m.from, profile: { name: "Sara" } }], messages: [m] } }] }] });
    const r = await POST(new Request("http://local/api/whatsapp-webhook", { method: "POST", headers: { "x-hub-signature-256": "sha256=" + createHmac("sha256", "app-secret").update(raw).digest("hex") }, body: raw }));
    return r.status;
  };
  H.button = (id, title = "Confirm") => ({ type: "interactive", interactive: { type: "button_reply", button_reply: { id, title } } });
  H.image = (id = "MEDIA1", caption) => ({ type: "image", image: { id, mime_type: "image/jpeg", ...(caption ? { caption } : {}) } });
  H.audio = (id = "MEDIA1") => ({ type: "audio", audio: { id } });
  H.call = (name, args = {}) => ({ role: "assistant", content: null, tool_calls: [{ id: "c" + ++uid, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
  H.text = (t) => ({ role: "assistant", content: t });
  H.toolOuts = (i = -1) => H.aiCalls.at(i).messages.filter((m) => m.role === "tool").map((m) => JSON.parse(m.content));
  H.toolOut = (i = -1) => H.toolOuts(i).at(-1);
  H.lastText = () => H.sent.at(-1)?.text?.body ?? "";
  H.tomorrow = new Date(Date.now() + 4 * 3600_000 + 86400_000).toISOString().slice(0, 10);
  H.Q = { modelId: "toyota-fortuner", period: "daily", qty: 3, pickup_date: H.tomorrow, pickup_time: "10:00", extras: [], language: "en" };
  /** A customer row + both documents, so a booking can go through. */
  H.customerWithDocs = (extra = {}) => {
    H.T.customers = [{ id: "cust1", tenant_id: "t1", lead_id: "lead1", phone: "+971501234567", full_name: "Sara Ahmed", email: "sara@example.com", pay_monthly: false, ...extra }];
    H.T.customer_documents = [
      { id: "d1", tenant_id: "t1", lead_id: "lead1", document_type: "id_card", verification_status: "approved" },
      { id: "d2", tenant_id: "t1", lead_id: "lead1", document_type: "driving_license", verification_status: "approved" },
    ];
  };
  /** quote + summary, then the Confirm button: returns the reservation row. */
  H.book = async (Q = H.Q, intro = "Fortuner please") => {
    H.script = [H.call("quote", Q), H.text("Sending the summary.")];
    await H.say(intro);
    const btn = H.sent.at(-1).interactive.action.buttons[0].reply.id;
    H.script = [H.call("create_booking"), H.text("Booked.")];
    await H.say("Confirm", H.button(btn));
    return H.T.reservations.at(-1);
  };
  H.finish = async () => {
    await H.server.close();
    for (const r of H.results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass || !r.extra ? "" : "  -> " + r.extra}`);
    const failed = H.results.filter((r) => !r.pass).length;
    console.log(`\n${H.results.length - failed}/${H.results.length} passed`);
    process.exit(failed ? 1 : 0);
  };
  return H;
}
