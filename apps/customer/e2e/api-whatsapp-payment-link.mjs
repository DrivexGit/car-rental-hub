// API test for the payment-link fix in api/_wa-agent.ts: when the model retypes Stripe's long, opaque
// Checkout URL into its own reply and drops or changes a character, the server must replace it with the
// exact link Stripe gave us (checked by exact inclusion, not just "the reply has some https:// link").
// Minimal, standalone fake environment, separate from api-whatsapp-agent.mjs. Nothing real is read, written or sent.
// Run from apps/customer: node e2e/api-whatsapp-payment-link.mjs
import { createHmac } from "node:crypto";
import { createServer } from "vite";

Object.assign(process.env, {
  SUPABASE_URL: "https://fake.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service", VITE_SUPABASE_ANON_KEY: "anon", TENANT_ID: "t1", AUTH_SECRET: "s",
  WHATSAPP_VERIFY_TOKEN: "v", WHATSAPP_APP_SECRET: "app-secret", WHATSAPP_TOKEN: "wa-token", WHATSAPP_PHONE_NUMBER_ID: "PN1",
  AI_API_KEY: "ai-key", AI_BASE_URL: "https://fake.ai/v1", WA_AI_ENABLED: "false",
  STRIPE_SECRET_KEY: "sk_test_fake", VITE_APP_URL: "https://app.drivex.ae",
});

// Stripe's real Checkout URLs carry a long opaque fragment after "#" (session data for the client-side
// redirect). A single dropped or swapped character anywhere in it is exactly what produces Stripe's own
// "This link is incomplete" page, so the test fragment below is shaped the same way (long, mixed case and digits).
const REAL_LINK = "https://checkout.stripe.com/c/pay/cs_test_abc123#fidkdWxOYHwnPyd1blpxYHZxWjA0V2tLd0A1QlBRDzso";
const GARBLED_LINK = "https://checkout.stripe.com/c/pay/cs_test_abc123#fidkdWxOYHwnPyd1blpxYHZxWjA0V2tLd0A1QlBRDzs"; // last char dropped

const T = {
  leads: [{ id: "lead1", tenant_id: "t1", whatsapp_number: "971501234567", full_name: "Sara", current_stage: "new_lead", created_at: "2026-01-01" }],
  customers: [{ id: "cust1", tenant_id: "t1", lead_id: "lead1", phone: "+971501234567", full_name: "Sara Ahmed", email: "sara@example.com" }],
  messages: [], notifications: [], conversation_states: [], reservations: [], invoices: [], invoice_items: [], payments: [],
  customer_documents: [
    { id: "doc1", tenant_id: "t1", lead_id: "lead1", document_type: "id_card", verification_status: "approved" },
    { id: "doc2", tenant_id: "t1", lead_id: "lead1", document_type: "driving_license", verification_status: "approved" },
  ],
  faq_entries: [], vehicles: [{ id: "v1", tenant_id: "t1", make: "Toyota", model: "Fortuner", year: 2025, categories_raw: "SUV", daily_price: 250, weekly_price: 1500, monthly_price: 5000, status: "available", is_active: true, plate_number: "A1" }],
};
const sent = [];
const aiCalls = [];
let script = [];
let uid = 0;

const match = (row, u) => {
  for (const [k, v] of u.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
    const val = k.includes("->>") ? row[k.split("->>")[0]]?.[k.split("->>")[1]] : row[k];
    const [op, ...rest] = v.split("."); const arg = rest.join(".");
    if (op === "eq" && String(val) !== arg) return false;
    if (op === "gte" && !(String(val) >= arg)) return false;
    if (op === "is" && arg === "null" && val != null) return false;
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
    return j(404, {});
  }
  if (u.hostname === "api.stripe.com") {
    // the fake Stripe Checkout session the real DriveX code asks for; its url is the one thing the test cares about
    return j(200, { id: "cs_test_abc123", url: REAL_LINK });
  }
  if (!u.hostname.endsWith("fake.supabase.co")) return j(404, {});
  if (u.pathname.startsWith("/storage/v1/object/")) return j(200, { Key: u.pathname.replace("/storage/v1/object/", "") });
  const table = u.pathname.split("/").pop();
  const rows = T[table] ?? [];
  const one = (req.headers.get("accept") || "").includes("pgrst.object");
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
    if (table === "conversation_states") list.forEach((r) => (r.handoff_needed ??= false, r.updated_at ??= new Date().toISOString()));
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
const say = async (text) => {
  clock += 60;
  const m = { from: "971501234567", id: "wamid.in" + clock, timestamp: String(clock), type: "text", text: { body: text } };
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { contacts: [{ wa_id: m.from, profile: { name: "Sara" } }], messages: [m] } }] }] });
  return POST(new Request("http://local/api/whatsapp-webhook", { method: "POST", headers: { "x-hub-signature-256": "sha256=" + createHmac("sha256", "app-secret").update(raw).digest("hex") }, body: raw }));
};
const call = (name, args = {}) => ({ role: "assistant", content: null, tool_calls: [{ id: "c" + ++uid, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
const text = (t) => ({ role: "assistant", content: t });
const tomorrow = new Date(Date.now() + 4 * 3600_000 + 86400_000).toISOString().slice(0, 10);
const Q = { modelId: "toyota-fortuner", period: "daily", qty: 2, pickup_date: tomorrow, pickup_time: "10:00", extras: [], language: "en" };

// 1. quote, then confirm: the model calls create_booking then payment_link, and writes the final reply itself,
// retyping the Stripe link with one character dropped — exactly the bug this fix targets.
script = [call("quote", Q), text("Sending the summary.")];
await say("book the Fortuner for 2 days from tomorrow");
script = [call("create_booking"), call("payment_link"), text(`Booked! Invoice INV-TEST. Pay here: ${GARBLED_LINK}`)];
await say("confirm");

const outMsg = sent.filter((m) => m.type === "text").at(-1)?.text?.body ?? "";
check("a booking was created", T.reservations.length === 1);
check("the outgoing message contains the exact Stripe link, not the model's garbled retyping", outMsg.includes(REAL_LINK), outMsg);
// GARBLED_LINK is REAL_LINK with its last character dropped, so it is trivially a substring of REAL_LINK too:
// the real assertion is that the link appears exactly once (the garbled one was not left in *as well as* the real one).
check("the garbled link was not left in alongside the fixed one", (outMsg.match(/https:\/\/checkout\.stripe\.com\S*/g) ?? []).length === 1, outMsg);

// 2. the normal case (the model copies the link correctly) is unaffected: nothing is duplicated or altered.
T.reservations = []; T.invoices = []; T.invoice_items = []; T.payments = []; sent.length = 0;
script = [call("quote", Q), text("Sending the summary.")];
await say("one more booking");
script = [call("create_booking"), call("payment_link"), text(`Booked! Invoice INV-TEST2. Pay here: ${REAL_LINK}`)];
await say("confirm");
const outMsg2 = sent.filter((m) => m.type === "text").at(-1)?.text?.body ?? "";
check("the correct link is left exactly as the model wrote it, not duplicated", (outMsg2.match(new RegExp(REAL_LINK.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) ?? []).length === 1, outMsg2);

for (const r of results) console.log((r.pass ? "PASS" : "FAIL") + "  " + r.name + (r.pass ? "" : "  -> " + r.extra));
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
