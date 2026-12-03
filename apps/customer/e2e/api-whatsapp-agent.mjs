// API test for the WhatsApp assistant (api/_wa-agent.ts) through the webhook, with Supabase, the AI and WhatsApp faked in-process.
// The AI's answers are scripted, so this checks the plumbing and the safety rules, not the wording. Nothing real is read, written or sent.
// Run from apps/customer: node e2e/api-whatsapp-agent.mjs
import { createHmac } from "node:crypto";
import { createServer } from "vite";

Object.assign(process.env, {
  SUPABASE_URL: "https://fake.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service", VITE_SUPABASE_ANON_KEY: "anon", TENANT_ID: "t1", AUTH_SECRET: "s",
  WHATSAPP_VERIFY_TOKEN: "v", WHATSAPP_APP_SECRET: "app-secret", WHATSAPP_TOKEN: "wa-token", WHATSAPP_PHONE_NUMBER_ID: "PN1",
  AI_API_KEY: "ai-key", AI_BASE_URL: "https://fake.ai/v1", WA_AI_ENABLED: "false",
});

const T = {};
const reset = () => Object.assign(T, {
  leads: [{ id: "lead1", tenant_id: "t1", whatsapp_number: "971501234567", full_name: "Sara", current_stage: "new_lead", created_at: "2026-01-01" }],
  customers: [], messages: [], notifications: [], conversation_states: [], reservations: [], invoices: [], invoice_items: [], customer_documents: [],
  urgent_requests: [], payments: [], offers: [], faq_entries: [{ id: "f1", tenant_id: "t1", category: "Security Deposit", question: "Deposit?", answer: "1000 AED blocked.", is_active: true, sort_order: 1 }],
  vehicles: [
    { id: "v1", tenant_id: "t1", make: "Toyota", model: "Fortuner", year: 2025, categories_raw: "SUV", daily_price: 250, weekly_price: 1500, monthly_price: 5000, status: "available", is_active: true, plate_number: "A1" },
    { id: "v2", tenant_id: "t1", make: "Nissan", model: "Kicks", year: 2025, categories_raw: "SUV", daily_price: 150, weekly_price: 900, monthly_price: 3000, status: "available", is_active: true, plate_number: "A2" },
  ],
});
reset();
const sent = []; // WhatsApp messages sent
const aiCalls = []; // requests the AI received
let script = []; // scripted AI answers, one per call
let uid = 0;

const match = (row, u) => {
  for (const [k, v] of u.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
    const val = k.includes("->>") ? row[k.split("->>")[0]]?.[k.split("->>")[1]] : row[k];
    if (k === "not") continue;
    const [op, ...rest] = v.split("."); const arg = rest.join(".");
    if (op === "eq" && String(val) !== arg) return false;
    if (op === "neq" && String(val) === arg) return false;
    if (op === "gte" && !(String(val) >= arg)) return false;
    if (op === "lte" && !(Number(val) <= Number(arg))) return false;
    if (op === "lt" && !(String(val) < arg)) return false;
    if (op === "gt" && !(String(val) > arg)) return false;
    if (op === "is" && arg === "null" && val != null) return false;
    if (op === "in" && !arg.replace(/[()"]/g, "").split(",").includes(String(val))) return false;
    if (op === "ilike" && !new RegExp("^" + arg.replace(/[%*]/g, ".*") + "$", "i").test(String(val ?? ""))) return false;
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
    const body = await req.json(); aiCalls.push(body);
    const next = script.shift();
    if (!next) return j(200, { choices: [{ message: { role: "assistant", content: "OK" } }] });
    if (next === "ERROR") return j(500, { error: { code: "server_error" } });
    return j(200, { choices: [{ message: next }] });
  }
  if (u.hostname === "graph.facebook.com") {
    if (req.method === "POST") { sent.push(await req.json()); return j(200, { messages: [{ id: "wamid.out" + sent.length }] }); }
    if (u.pathname.endsWith("/file/MEDIA1")) return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]), { status: 200 });
    if (u.pathname.endsWith("/MEDIA1")) return j(200, { url: "https://graph.facebook.com/file/MEDIA1", mime_type: "image/jpeg" });
    return j(404, {});
  }
  if (!u.hostname.endsWith("fake.supabase.co")) return realFetch(input, init);
  if (u.pathname === "/auth/v1/admin/users") { const b = await req.json(); return j(200, { id: "cust" + ++uid, email: b.email, user_metadata: b.user_metadata }); }
  if (u.pathname.startsWith("/storage/v1/object/")) return j(200, { Key: u.pathname.replace("/storage/v1/object/", "") });
  const table = u.pathname.split("/").pop();
  const rows = T[table] ?? [];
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
    if (table === "conversation_states") list.forEach((r) => (r.handoff_needed ??= false, r.updated_at ??= new Date().toISOString()));
    (T[table] ??= []).push(...list);
    return j(201, one ? list[0] : list);
  }
  if (req.method === "PATCH") { const b = await req.json(); const hit = rows.filter((r) => match(r, u)); hit.forEach((r) => Object.assign(r, b)); return j(200, one ? hit[0] ?? null : hit); }
  return j(200, []);
};

const s = await createServer({ configFile: false, server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const { POST } = await s.ssrLoadModule("/api/_whatsapp-webhook.ts");
const results = [];
const check = (name, pass, extra = "") => results.push({ name, pass, extra });
let clock = Math.floor(Date.now() / 1000);
const say = async (text, extra = {}) => {
  clock += 60;
  const m = { from: "971501234567", id: "wamid.in" + clock, timestamp: String(clock), type: "text", text: { body: text }, ...extra };
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { contacts: [{ wa_id: m.from, profile: { name: "Sara" } }], messages: [m] } }] }] });
  const r = await POST(new Request("http://local/api/whatsapp-webhook", { method: "POST", headers: { "x-hub-signature-256": "sha256=" + createHmac("sha256", "app-secret").update(raw).digest("hex") }, body: raw }));
  return r.status;
};
const call = (name, args = {}) => ({ role: "assistant", content: null, tool_calls: [{ id: "c" + ++uid, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
const text = (t) => ({ role: "assistant", content: t });
const toolOut = (i = -1) => { const msgs = aiCalls.at(i).messages; return JSON.parse(msgs.filter((m) => m.role === "tool").at(-1).content); };
const tomorrow = new Date(Date.now() + 4 * 3600_000 + 86400_000).toISOString().slice(0, 10);

// 1. off by default
{ await say("hi"); check("WA_AI_ENABLED off -> message saved, no AI call, nothing sent", T.messages.length === 1 && !aiCalls.length && !sent.length); }

process.env.WA_AI_ENABLED = "true";

// 2. search + reply
{ script = [call("search_cars", { category: "SUV", pickup_date: tomorrow, days: 3 }), text("We have Nissan Kicks 150 AED/day and Toyota Fortuner 250 AED/day.")];
  await say("I need an SUV tomorrow for 3 days");
  const out = toolOut();
  check("search_cars returns real models, prices and availability", out.models?.length === 2 && out.models[0].modelId === "nissan-kicks" && out.models[0].daily === 150 && out.models[0].available === true, JSON.stringify(out).slice(0, 200));
  check("the reply is sent on WhatsApp to the customer", sent.at(-1)?.to === "971501234567" && sent.at(-1)?.text?.body.includes("Kicks"));
  check("the reply is saved as an outbound ai message", T.messages.some((m) => m.direction === "outbound" && m.message_type === "ai" && m.channel_message_id === "wamid.out" + sent.length));
  check("the FAQ is in the system prompt", aiCalls.at(-1).messages[0].content.includes("1000 AED blocked."));
  check("the current Dubai date and time are in the context", aiCalls.at(-1).messages[1].content.includes("now_in_dubai"));
  check("the history includes the customer's message", aiCalls.at(-1).messages.some((m) => m.role === "user" && m.content.includes("SUV tomorrow"))); }

// 3. a car busy for those dates is reported as not available
{ T.reservations.push({ id: "rb", tenant_id: "t1", vehicle_id: "v2", status: "confirmed", start_datetime: new Date(Date.now() - 86400000).toISOString(), end_datetime: new Date(Date.now() + 10 * 86400000).toISOString(), created_at: "2026-01-01" });
  script = [call("search_cars", { pickup_date: tomorrow, days: 3 }), text("Kicks is booked; Fortuner is free.")];
  await say("what is free?");
  const kicks = toolOut().models.find((m) => m.modelId === "nissan-kicks");
  check("a booked car shows available=false", kicks?.available === false);
  T.reservations = []; }

// 4. quote, then booking in the same turn is refused (no confirmation yet); the server sends its own summary with a Confirm button
const Q = { modelId: "toyota-fortuner", period: "daily", qty: 3, pickup_date: tomorrow, pickup_time: "10:00", extras: ["full_cover"], language: "en" };
{ script = [call("quote", Q), call("create_booking"), text("Here is your summary, tap Confirm.")];
  await say("Fortuner please, with full cover");
  const msgs = aiCalls.at(-1).messages.filter((m) => m.role === "tool").map((m) => JSON.parse(m.content));
  check("quote: total from the server (750 + 15% cover rounded = 863)", msgs[0].total === 863, JSON.stringify(msgs[0]).slice(0, 160));
  check("create_booking right after the quote, before the customer answered, is refused", /not seen this summary/.test(msgs[1].error ?? ""), msgs[1].error);
  check("nothing is booked", T.reservations.length === 0 && T.invoices.length === 0);
  const card = sent.at(-1);
  check("the server sends the summary with Confirm/Change buttons after the AI's message", card?.type === "interactive" && /Total: 863 AED/.test(card.interactive.body.text) && card.interactive.action.buttons[0].reply.id.startsWith("confirm:") && sent.at(-2)?.type === "text", JSON.stringify(card).slice(0, 200));
  check("the summary lists each line, the deposit and the terms link", /Full coverage insurance: 113 AED/.test(card.interactive.body.text) && /1000 AED blocked/.test(card.interactive.body.text) && /\/terms/.test(card.interactive.body.text));
  check("the quote is kept in the conversation state and marked sent", T.conversation_states[0]?.collected_fields?.quote?.sent === true && !!T.conversation_states[0]?.quoted_options);
  check("the panel progress fields are filled", T.conversation_states[0]?.collected_fields?.booking?.car === "Toyota Fortuner"); }

// 4b. no pickups in the past
{ script = [call("quote", { ...Q, pickup_date: "2020-01-01" }), text("That date has passed.")];
  await say("book it for 1 Jan 2020");
  check("a past pickup date is refused", /past/.test(toolOut().error ?? "")); }

// 5. confirm without an account -> asks for details, nothing booked
{ script = [call("create_booking"), text("I need your name, email and documents.")];
  await say("yes confirm");
  check("no account (and no fresh yes) -> create_booking refused", !!toolOut().error && T.reservations.length === 0, toolOut().error); }

// 6. profile + documents over WhatsApp
{ script = [call("save_profile", { full_name: "Sara Ahmed", email: "sara@example.com" }), text("Saved. Please send your ID and licence.")];
  await say("Sara Ahmed, sara@example.com");
  check("save_profile creates the customer on the same lead", T.customers.length === 1 && T.customers[0].lead_id === "lead1" && T.customers[0].phone === "+971501234567" && T.customers[0].email === "sara@example.com");
  script = [call("save_profile", { email: "not-an-email" }), text("?")];
  await say("change email to not-an-email");
  check("a bad email is refused", /valid/.test(toolOut().error ?? "") && T.customers[0].email === "sara@example.com");
  script = [call("save_document", { type: "id_card" }), text(JSON.stringify({ type: "emirates_id", readable: true, matches_expected: true, expiry: "2030-01-01" })), text("Got your ID.")]; // the 2nd answer is the document check
  await say("", { type: "image", image: { id: "MEDIA1", mime_type: "image/jpeg" } });
  const doc = T.customer_documents[0];
  check("the document is checked by the AI and waits for staff", doc?.verification_status === "pending" && toolOut().status === "pending");
  check("a photo sent on WhatsApp is stored as the customer's document", doc?.document_type === "id_card" && doc.lead_id === "lead1" && doc.storage_path.startsWith(T.customers[0].id + "/"), JSON.stringify(doc ?? {}).slice(0, 160));
  script = [call("save_document", { type: "driving_license" }), text("Please send the licence photo.")];
  await say("here is my licence");
  check("the same photo is not saved twice", /No new photo/.test(toolOut().error ?? "") && T.customer_documents.length === 1);
  T.customer_documents.push({ id: "d2", tenant_id: "t1", lead_id: "lead1", document_type: "driving_license", verification_status: "pending" }); }

// 7. a question after the summary is not a confirmation; the Confirm button is
{ script = [call("quote", Q), text("Sending the summary.")];
  await say("ok send me the summary again");
  const btnId = sent.at(-1).interactive.action.buttons[0].reply.id;
  script = [call("create_booking"), text("Let me check the fuel policy.")];
  await say("what is the fuel policy?");
  check("a question after the summary does not book", /not a clear confirmation|fresh summary/.test(toolOut().error ?? "") && T.reservations.length === 0, toolOut().error);
  script = [call("create_booking"), text("?")];
  await say("Confirm", { type: "interactive", interactive: { type: "button_reply", button_reply: { id: "confirm:2001-01-01T00:00:00.000Z", title: "Confirm" } } });
  check("a Confirm button of an older summary does not book", /not a clear confirmation/.test(toolOut().error ?? "") && T.reservations.length === 0);
  script = [call("create_booking"), call("payment_link"), text("Booked! Invoice INV. Pay here: link")];
  await say("Confirm", { type: "interactive", interactive: { type: "button_reply", button_reply: { id: btnId, title: "Confirm" } } });
  const outs = aiCalls.at(-1).messages.filter((m) => m.role === "tool").map((m) => JSON.parse(m.content));
  check("Confirm button -> reservation created from WhatsApp", T.reservations.length === 1 && T.reservations[0].source === "whatsapp" && T.reservations[0].customer_id === T.customers[0].id, JSON.stringify(outs[0]).slice(0, 200));
  check("invoice issued with the confirmed total", T.invoices.length === 1 && Number(T.invoices[0].amount) === 863 && outs[0].total === 863);
  check("invoice rows add up (750 rental + 113 cover)", T.invoice_items.reduce((s, r) => s + r.amount, 0) === 863);
  check("terms acceptance is stored", !!T.reservations[0].terms_accepted_at && !!T.reservations[0].terms_version);
  check("no Stripe -> payment_link gives the app link for this booking", outs[1].link?.includes("/bookings/" + T.reservations[0].id), JSON.stringify(outs[1]));
  check("staff are notified of the WhatsApp booking", T.notifications.some((n) => n.type === "booking"));
  script = [call("create_booking"), text("Already booked.")];
  await say("yes");
  check("a second yes does not book twice", T.reservations.length === 1 && /No open quote/.test(toolOut().error ?? "")); }

// 7b. a typed short yes works; the price changing after the summary blocks the booking
{ T.reservations = []; T.invoices = []; T.invoice_items = [];
  script = [call("quote", Q), text("Sending the summary.")];
  await say("same again please");
  T.vehicles[0].daily_price = 300;
  script = [call("create_booking"), text("The price changed.")];
  await say("yes");
  check("price changed after the summary -> no booking, asks for a new quote", /price changed/.test(toolOut().error ?? "") && T.reservations.length === 0);
  T.vehicles[0].daily_price = 250;
  script = [call("quote", Q), text("Sending the summary.")];
  await say("ok new summary");
  script = [call("create_booking"), text("Booked.")];
  await say("نعم");
  check("a typed short yes (Arabic) confirms", T.reservations.length === 1, toolOut().error); }

// 7b2. not confirmations: a yes with a change, a no, and a typed yes after another message
{ T.reservations = []; T.invoices = []; T.invoice_items = [];
  script = [call("quote", Q), text("Sending the summary.")];
  await say("summary please");
  for (const t of ["yes but make it 5 days", "بله ولی ۵ روز", "نعم بس غير التاريخ", "ok no", "تأیید نمی‌کنم"]) {
    script = [call("create_booking"), text("?")];
    await say(t);
  }
  check("'yes but…', a no, or a yes with a change never book", T.reservations.length === 0);
  script = [call("create_booking"), text("?")];
  await say("yes");
  check("a typed yes after other messages needs a fresh summary", /fresh summary/.test(toolOut().error ?? "") && T.reservations.length === 0); }

// 7c. two quick yes messages at once book once
{ T.reservations = []; T.invoices = []; T.invoice_items = [];
  script = [call("quote", Q), text("Sending the summary.")];
  await say("one more booking");
  script = [call("create_booking"), text("Booked."), call("create_booking"), text("Booked.")];
  await Promise.all([say("yes"), say("confirm")]);
  check("two confirmations at the same time -> one reservation", T.reservations.length === 1, String(T.reservations.length)); }

// 7d. a "thanks" answered in parallel with the booking must not bring the used quote back
{ T.reservations = []; T.invoices = []; T.invoice_items = [];
  script = [call("quote", Q), text("Sending the summary.")];
  await say("another Fortuner booking");
  script = [call("create_booking"), text("Booked."), text("You're welcome.")];
  await Promise.all([say("yes"), say("thanks")]);
  script = [call("create_booking"), text("?")];
  await say("ok");
  check("after a booking, a parallel message does not revive the quote (no second booking)", T.reservations.length === 1 && !T.conversation_states[0].quoted_options, String(T.reservations.length)); }

// 8. handoff silences the bot
{ script = [call("handoff", { reason: "wants to change booking" }), text("A colleague will take over.")];
  await say("I want to change my booking dates");
  check("handoff -> state flagged and staff notified", T.conversation_states[0].handoff_needed === true && T.notifications.some((n) => /needs a person/.test(n.title)));
  const before = aiCalls.length, sentBefore = sent.length;
  await say("hello?");
  check("after a handoff the bot stays quiet", aiCalls.length === before && sent.length === sentBefore);
  T.conversation_states[0].handoff_needed = false; T.leads[0].current_stage = "new_lead"; delete T.conversation_states[0].collected_fields.handoff_at; }

// 8a. a bot hand-off ends after 12 h, and the bot keeps answering after that
{ script = [call("handoff", { reason: "test" }), text("A colleague will take over.")];
  await say("let me talk to someone");
  T.conversation_states[0].collected_fields.handoff_at = new Date(Date.now() - 13 * 3600_000).toISOString();
  script = [text("Hi again.")]; let before = aiCalls.length;
  await say("hello after a day");
  check("12 h after a bot hand-off the bot answers again", aiCalls.length > before && T.leads[0].current_stage !== "human_handoff", T.leads[0].current_stage);
  script = [text("Sure.")]; before = aiCalls.length;
  await say("and again");
  check("...and keeps answering the next message too", aiCalls.length > before); }

// 8b. staff take the chat in the panel (lead stage human_handoff) -> the bot is quiet
{ T.leads[0].current_stage = "human_handoff";
  const before = aiCalls.length;
  await say("anyone there?");
  check("handoff set in the panel silences the bot", aiCalls.length === before);
  T.leads[0].current_stage = "new_lead"; }

// 8c. a question the FAQ cannot answer: staff are told, the bot keeps going
{ script = [call("handoff", { reason: "asks about phone chargers", pause: false }), text("A colleague will confirm that. Meanwhile, which dates?")];
  await say("do your cars have phone chargers?");
  const before = aiCalls.length;
  script = [text("Sure.")];
  await say("ok, Friday");
  check("handoff with pause=false keeps the bot answering", T.conversation_states[0].handoff_needed === false && aiCalls.length > before); }

// 9. urgent handoff
{ script = [call("handoff", { reason: "accident on the road", urgent: true }), text("Are you safe? Call 999 if anyone is hurt. Our team is alerted.")];
  await say("I had an accident");
  check("urgent -> urgent_requests row", T.urgent_requests.length === 1);
  T.conversation_states[0].handoff_needed = false; T.leads[0].current_stage = "new_lead"; delete T.conversation_states[0].collected_fields.handoff_at; }

// 10. AI down -> a polite fallback and a staff alert, webhook still 200
{ T.notifications.length = 0; for (const st of T.conversation_states) for (const k of Object.keys(st.collected_fields ?? {})) if (k.startsWith("alert_")) delete st.collected_fields[k]; // a new hour: the earlier hand-offs above used this customer's alert slots
  script = ["ERROR", "ERROR"]; // one retry, then give up
  const status = await say("hello");
  check("AI down -> webhook still 200", status === 200);
  check("AI down -> fallback reply sent", /colleague/.test(sent.at(-1)?.text?.body ?? ""));
  script = ["ERROR", "ERROR"];
  await say("سلام، ماشین می‌خواستم");
  check("AI down -> the fallback is in the customer's language (Persian)", /همکاران/.test(sent.at(-1)?.text?.body ?? ""));
  check("AI down -> staff alerted", T.notifications.some((n) => /could not answer/.test(n.title))); }

// 11. a tool loop is cut off
{ script = Array.from({ length: 10 }, () => call("customer_status"));
  const before = aiCalls.length;
  await say("status?");
  check("at most 6 AI round trips per message", aiCalls.length - before === 6);
  script = []; }

// 12. daily cap
{ for (let i = 0; i < 60; i++) T.messages.push({ id: "cap" + i, tenant_id: "t1", lead_id: "lead1", direction: "outbound", message_type: "ai", message_text: "x", created_at: new Date().toISOString() });
  const before = aiCalls.length;
  await say("again");
  check("60 AI replies in 24 h -> the bot stops for this customer", aiCalls.length === before); }

await s.close();
for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass || !r.extra ? "" : "  -> " + r.extra}`);
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
