// API test for the race-condition fix in api/_wa-agent.ts save_document: two webhook calls racing on the
// same WhatsApp photo (a Meta retry, or two messages in one batch) must not create two customer_documents
// rows. Minimal, standalone fake environment, separate from api-whatsapp-agent.mjs to avoid disturbing its
// timing-sensitive concurrency tests. Nothing real is read, written or sent.
// Run from apps/customer: node e2e/api-whatsapp-document-race.mjs
import { createHmac } from "node:crypto";
import { createServer } from "vite";

Object.assign(process.env, {
  SUPABASE_URL: "https://fake.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service", VITE_SUPABASE_ANON_KEY: "anon", TENANT_ID: "t1", AUTH_SECRET: "s",
  WHATSAPP_VERIFY_TOKEN: "v", WHATSAPP_APP_SECRET: "app-secret", WHATSAPP_TOKEN: "wa-token", WHATSAPP_PHONE_NUMBER_ID: "PN1",
  AI_API_KEY: "ai-key", AI_BASE_URL: "https://fake.ai/v1", WA_AI_ENABLED: "false",
});

const T = {
  leads: [{ id: "lead1", tenant_id: "t1", whatsapp_number: "971501234567", full_name: "Sara", current_stage: "new_lead", created_at: "2026-01-01" }],
  customers: [{ id: "cust1", tenant_id: "t1", lead_id: "lead1", phone: "+971501234567", full_name: "Sara", email: "sara@example.com" }],
  messages: [], notifications: [], conversation_states: [], customer_documents: [],
  vehicles: [], faq_entries: [],
};
const sent = [];
const aiCalls = [];
let script = [];
let uid = 0;

const match = (row, u) => {
  for (const [k, v] of u.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
    const val = row[k];
    const [op, ...rest] = v.split("."); const arg = rest.join(".");
    if (op === "eq" && String(val) !== arg) return false;
  }
  return true;
};

globalThis.fetch = async (input, init = {}) => {
  const req = new Request(input, init);
  const u = new URL(req.url);
  const j = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (u.hostname === "fake.ai") {
    const body = await req.json(); aiCalls.push(body);
    const next = script.shift();
    if (!next) return j(200, { choices: [{ message: { role: "assistant", content: "OK" } }] });
    return j(200, { choices: [{ message: next }] });
  }
  if (u.hostname === "graph.facebook.com") {
    if (req.method === "POST") { sent.push(await req.json()); return j(200, { messages: [{ id: "wamid.out" + sent.length }] }); }
    if (u.pathname.includes("/file/")) return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]), { status: 200 });
    return j(200, { url: "https://graph.facebook.com/file/MEDIA1", mime_type: "image/jpeg" });
  }
  if (!u.hostname.endsWith("fake.supabase.co")) return j(404, {});
  if (u.pathname.startsWith("/storage/v1/object/")) return j(200, { Key: u.pathname.replace("/storage/v1/object/", "") });
  const table = u.pathname.split("/").pop();
  const rows = T[table] ?? [];
  const one = (req.headers.get("accept") || "").includes("pgrst.object");
  if (req.method === "GET") {
    const out = rows.filter((r) => match(r, u));
    if (one) return out.length ? j(200, out[0]) : j(406, { code: "PGRST116", message: "0 rows" });
    return j(200, out);
  }
  if (req.method === "POST") {
    const b = await req.json(); const list = (Array.isArray(b) ? b : [b]).map((r) => ({ id: r.id ?? `${table}${++uid}`, created_at: new Date().toISOString(), ...r }));
    if (table === "conversation_states") list.forEach((r) => (r.handoff_needed ??= false, r.updated_at ??= new Date().toISOString()));
    // (lead_id, wa_media_id) is unique, like the real customer_documents_lead_wa_media_id index: a second insert
    // for a media already saved (a race between two webhook calls) is rejected the same way the real database would.
    if (table === "customer_documents") for (const r of list) {
      if (r.wa_media_id && (T.customer_documents ?? []).some((d) => d.lead_id === r.lead_id && d.wa_media_id === r.wa_media_id))
        return j(409, { code: "23505", message: "duplicate key value violates unique constraint \"customer_documents_lead_wa_media_id\"" });
    }
    (T[table] ??= []).push(...list);
    return j(201, one ? list[0] : list);
  }
  if (req.method === "PATCH") { const b = await req.json(); const hit = rows.filter((r) => match(r, u)); hit.forEach((r) => Object.assign(r, b)); return j(200, one ? hit[0] ?? null : hit); }
  return j(200, []);
};

const s = await createServer({ configFile: false, server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const { POST } = await s.ssrLoadModule("/api/_whatsapp-webhook.ts");
process.env.WA_AI_ENABLED = "true";
const results = [];
const check = (name, pass, extra = "") => results.push({ name, pass, extra });
let clock = Math.floor(Date.now() / 1000);
const say = async (extra = {}) => {
  clock += 60;
  const m = { from: "971501234567", id: "wamid.in" + clock, timestamp: String(clock), type: "text", text: { body: "" }, ...extra };
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { contacts: [{ wa_id: m.from, profile: { name: "Sara" } }], messages: [m] } }] }] });
  return POST(new Request("http://local/api/whatsapp-webhook", { method: "POST", headers: { "x-hub-signature-256": "sha256=" + createHmac("sha256", "app-secret").update(raw).digest("hex") }, body: raw }));
};
const call = (name, args = {}) => ({ role: "assistant", content: null, tool_calls: [{ id: "c" + ++uid, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
const text = (t) => ({ role: "assistant", content: t });
const toolOut = () => { const msgs = aiCalls.at(-1).messages; return JSON.parse(msgs.filter((m) => m.role === "tool").at(-1).content); };

// Simulate the race directly: pre-seed a row as if another, concurrent webhook call already inserted it for
// this media (committed to the DB, but not reflected in THIS call's in-memory conversation state).
T.customer_documents.push({ id: "d_race", tenant_id: "t1", lead_id: "lead1", document_type: "passport", verification_status: "pending", wa_media_id: "MEDIA_RACE" });
const before = T.customer_documents.length;
script = [call("save_document", { type: "passport" }), text(JSON.stringify({ type: "passport", readable: true, matches_expected: true, expiry: "2030-01-01" })), text("Got your passport.")];
const status = await say({ type: "image", image: { id: "MEDIA_RACE", mime_type: "image/jpeg" } });

check("webhook still answers 200 on a racing duplicate", status.status === 200, String(status.status));
check("a racing duplicate insert does not create a second document row", T.customer_documents.length === before, `docs=${T.customer_documents.length}`);
check("the tool call does not surface a database error to the model", !toolOut().error, JSON.stringify(toolOut()));
check("the single remaining row is the one from the other request", T.customer_documents.length === 1 && T.customer_documents[0].id === "d_race");

// A genuinely new photo (different media id) is unaffected: it must still save normally.
T.conversation_states = []; // fresh state, as a new webhook call would load
script = [call("save_document", { type: "driving_license" }), text(JSON.stringify({ type: "driving_license", readable: true, matches_expected: true, expiry: "2030-01-01" })), text("Got it.")];
await say({ type: "image", image: { id: "MEDIA_NEW", mime_type: "image/jpeg" } });
check("a genuinely new photo still saves normally", T.customer_documents.length === 2 && T.customer_documents.some((d) => d.wa_media_id === "MEDIA_NEW"));

for (const r of results) console.log((r.pass ? "PASS" : "FAIL") + "  " + r.name + (r.pass ? "" : "  -> " + r.extra));
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
