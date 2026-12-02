// Imports the customer list exported from the old rental system (CRS, a CSV) into the customer app, the same way as an
// app sign-up: an auth user (hidden email + password derived from the phone, see apps/customer/api/_customer.ts), a
// lead and a `customers` row, now with the CRS details (customer number, ID, driving licence...). The customer can then
// sign in to the app with their mobile number. Nothing is sent to the customers.
//
//   node scripts/import-customers.mjs <file.csv>                 dry run: a report, nothing is written
//   node scripts/import-customers.mjs <file.csv> --apply         writes; keeps a log of what it made in scripts/.import-logs
//   node scripts/import-customers.mjs --rollback <log.json>      removes what one run made
//
// Without SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / TENANT_ID the dry run only checks the file. --apply also needs
// AUTH_SECRET, the same value as the customer app's on Vercel, or the imported customers cannot sign in.
// Customers already in the app (same phone) are never overwritten: only their empty details are filled in, and only
// when the name in the app is the same person; another person on that number goes to customer_duplicates instead.
//
// Safety notes (read before --apply):
//  - Staff notifications: the notify_customers trigger writes one "New app customer" staff notification (and a web push)
//    per insert. The script cannot switch a trigger off over the API, so it deletes the notifications it caused when
//    the run ends (and --rollback deletes them for removed customers). The pushes are already sent by then; to avoid
//    them run `ALTER TABLE public.customers DISABLE TRIGGER notify_customers;` before and `ENABLE TRIGGER` after.
//  - Sign-in: without the WhatsApp OTP settings the app accepts the fixed OTP_TEST_CODE for every account, so
//    importing 600+ real phone numbers would let anyone who knows that code sign in as them. --apply therefore needs
//    WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_OTP_TEMPLATE set (the same as on Vercel), or --allow-test-otp.
//  - Re-running --apply is safe for customer_duplicates (existing rows are skipped; a unique index backs it up) and for
//    accounts (an existing phone is only filled in). This was reasoned from the code and the queries, not run twice
//    against a database.
import { createHmac } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const ROLLBACK = args.includes("--rollback") ? args[args.indexOf("--rollback") + 1] : null;
const ALLOW_TEST_OTP = args.includes("--allow-test-otp");
const FILE = args.find((a) => !a.startsWith("--") && a !== ROLLBACK);
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, TENANT_ID, AUTH_SECRET } = process.env;
const LOGS = join(import.meta.dirname, ".import-logs");

// ---------- the same account rules as apps/customer/api/_customer.ts (keep them in step) ----------
const emailFor = (phone) => `c${phone.slice(1)}@customers.drivex.app`;
const passwordFor = (phone) => createHmac("sha256", AUTH_SECRET).update(phone).digest("hex");
function normalizePhone(p) {
  const ascii = String(p ?? "").trim();
  const intl = /^(\+|00)/.test(ascii);
  let d = ascii.replace(/\D/g, "");
  if (intl) d = d.replace(/^00/, "");
  else { d = d.replace(/^0/, ""); if (!d.startsWith("971")) d = `971${d}`; }
  if (d.startsWith("971")) return /^9715\d{8}$/.test(d) ? `+${d}` : null;
  if (d.startsWith("98")) return /^989\d{9}$/.test(d) ? `+${d}` : null;
  return /^[1-9]\d{7,14}$/.test(d) ? `+${d}` : null;
}
/** CRS numbers carry the country code without a plus ("905541661986"); a leading 00 or 0 is written by hand. */
const crsPhone = (raw) => {
  const s = String(raw ?? "").trim();
  if (!s.replace(/\D/g, "")) return null;
  if (/^00/.test(s) || /^0[1-9]/.test(s)) return normalizePhone(s); // 0098…, 00971… / 050… (local UAE)
  let d = s.replace(/\D/g, "");
  if (/^97105\d{8}$/.test(d)) d = "971" + d.slice(4); // the local 0 kept after the code: 971 0 50…
  if (/^971989\d{9}$/.test(d)) d = d.slice(3); // an Iranian mobile under the UAE code: 971 98 912…
  return normalizePhone(`+${d}`);
};

// ---------- CSV ----------
function parseCsv(text) {
  const rows = []; let row = [], f = "", q = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? "").trim()])));
}
const blank = (v) => !v || v === "-" || v === "--" || v === "Please Select";
const val = (v) => (blank(v) ? null : v);
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v ?? "") ? v : null);

/** One CSV row -> the customer row, or the reason it is skipped. */
function toCustomer(r) {
  const no = /^\d+$/.test(r["#"] ?? "") && Number(r["#"]) > 0 ? Number(r["#"]) : null;
  const name = val(r["Name (English)"])?.replace(/\s+/g, " ");
  if (!no && !name) return { skip: "empty row" };
  if (!name) return { skip: "no name", no };
  const phone = crsPhone(r.Mobile);
  if (!phone) return { skip: r.Mobile ? `mobile not valid: ${r.Mobile}` : "no mobile", no, name };
  const others = [r.Phone, r["Home Phone"], r["Work Phone"]].map(crsPhone).filter((p) => p && p !== phone);
  const added = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(r["Date Added"] ?? "") ? new Date(r["Date Added"].replace(" ", "T") + "+04:00").toISOString() : null; // CRS times are Dubai time
  const email = val(r.Email)?.toLowerCase();
  return {
    no, phone, added,
    row: {
      full_name: name, customer_no: no, email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
      nationality: val(r.Nationality), name_ar: val(r["Name (Arabic)"]), gender: ({ Male: "male", Female: "female" })[r.Gender] ?? null,
      date_of_birth: day(r["Date of Birth"]), id_number: val(r["Identity Card Number"]), license_number: val(r["Driving License Number"]),
      license_expiry: day(r["Driving License Expiry"]), license_issued_by: val(r["Driving License Issued by"]),
      account_type: r["Profile Category"] === "Business" ? "business" : "individual", trn: val(r["Tax Registration Number (TRN)"]),
      other_phones: [...new Set(others)],
    },
  };
}

// ---------- rollback ----------
if (ROLLBACK) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed");
  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const log = JSON.parse(readFileSync(ROLLBACK, "utf8"));
  if (log.duplicates?.length) { const { error } = await db.from("customer_duplicates").delete().in("id", log.duplicates); console.log(error ? `could not remove duplicates: ${error.message}` : `removed ${log.duplicates.length} duplicates`); }
  // A customer who has since got an invoice, payment, fine or booking is real history: that account is kept, not deleted.
  const used = new Set();
  for (let k = 0; k < log.created.length; k += 100) {
    const ids = log.created.slice(k, k + 100).map((c) => c.id);
    for (const t of ["invoices", "payments", "fines", "reservations"]) {
      const { data, error } = await db.from(t).select("customer_id").in("customer_id", ids);
      if (error) throw new Error(`could not check ${t}, nothing was removed: ${error.message}`);
      for (const r of data) used.add(r.customer_id);
    }
  }
  let n = 0; const kept = [];
  for (const c of log.created) {
    if (used.has(c.id)) { kept.push(c); continue; }
    const { error } = await db.auth.admin.deleteUser(c.id); // the customers row goes with it (ON DELETE CASCADE)
    if (error) { console.log("could not remove", c.phone, error.message); continue; }
    n++;
    await db.from("notifications").delete().eq("tenant_id", log.tenant ?? TENANT_ID).eq("audience", "staff").eq("link", `/customers?id=${c.id}`); // the "New app customer" notification the trigger made
    if (c.newLead) await db.from("leads").delete().eq("id", c.leadId);
  }
  for (const u of log.updated) await db.from("customers").update(u.before).eq("id", u.id);
  console.log(`removed ${n} of ${log.created.length} customers, restored ${log.updated.length}`);
  if (kept.length) { console.log(`KEPT ${kept.length} customers that have invoices, payments, fines or bookings (not deleted):`); kept.forEach((c) => console.log(`  ${c.phone} #${c.no ?? "?"} ${c.id}`)); }
  process.exit(0);
}

// ---------- plan ----------
if (!FILE) throw new Error("usage: node scripts/import-customers.mjs <file.csv> [--apply]");
const parsed = parseCsv(readFileSync(FILE, "utf8")).map(toCustomer);
const skipped = parsed.filter((p) => p.skip && p.skip !== "empty row");
// The app has one account per mobile number. Rows of the same person (same first and last name) are merged; another
// person on the same number (family, a friend's or a staff phone) is not imported and is listed for staff instead.
const words = (n) => n.toLowerCase().normalize("NFKD").replace(/[^a-z\s]/g, "").split(/\s+/).filter(Boolean);
// A name with no Latin letters cannot be compared: treated as a different person (it goes to staff, nothing is merged).
const samePerson = (a, b) => { const x = words(a), y = words(b); return x.length > 0 && y.length > 0 && x[0] === y[0] && x.at(-1) === y.at(-1); };
const byPhone = new Map(); const merged = []; const sharing = [];
for (const p of parsed.filter((x) => !x.skip).sort((a, b) => (b.added ?? "").localeCompare(a.added ?? ""))) { // newest first
  const kept = byPhone.get(p.phone);
  if (!kept) { byPhone.set(p.phone, p); continue; }
  if (!samePerson(kept.row.full_name, p.row.full_name)) { sharing.push({ phone: p.phone, kept, other: p }); continue; }
  for (const [k, v] of Object.entries(p.row)) if (kept.row[k] == null && v != null && k !== "customer_no") kept.row[k] = v; // older rows fill gaps
  kept.added = p.added && (!kept.added || p.added < kept.added) ? p.added : kept.added; // a customer since their first visit
  merged.push({ phone: p.phone, kept: kept.no, dropped: p.no, keptName: kept.row.full_name, droppedName: p.row.full_name });
}
const people = [...byPhone.values()];

let existing = new Map(), takenNos = new Set(), storedDupes = new Set(), online = false, db = null;
if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY && TENANT_ID) {
  online = true;
  db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  // PostgREST caps a page (1000 rows here, lower on some projects), so page until an empty one; a stable order keeps pages from overlapping
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("customers").select("*").eq("tenant_id", TENANT_ID).order("id").range(from, from + 999);
    if (error) throw new Error("reading customers: " + error.message + " (is the migration 20261202100000_customer_profile applied?)");
    if (data.length === 0) break;
    for (const c of data) { if (!c.deleted_at) existing.set(c.phone, c); if (c.customer_no != null) takenNos.add(c.customer_no); } // archived accounts: the number stays taken, the phone is free
  }
  for (let from = 0; ; from += 1000) { // what an earlier run already stored for staff, so a second --apply adds nothing twice
    const { data, error } = await db.from("customer_duplicates").select("phone, customer_no").eq("tenant_id", TENANT_ID).order("id").range(from, from + 999);
    if (error && !APPLY) { console.log(`(customer_duplicates cannot be read yet: ${error.message}; fine for a dry run before the migration, --apply needs it)`); break; }
    if (error) throw new Error("reading customer_duplicates: " + error.message + " (is the migration 20261202100000_customer_profile applied?)");
    if (data.length === 0) break;
    for (const d of data) storedDupes.add(`${d.phone}|${d.customer_no ?? ""}`);
  }
}
const isNew = people.filter((p) => !existing.has(p.phone));
const knownAll = people.filter((p) => existing.has(p.phone));
// the account in the app may belong to another person who has this number now: nothing is written on it, the CRS person goes to staff
const known = knownAll.filter((p) => samePerson(existing.get(p.phone).full_name, p.row.full_name));
const knownOther = knownAll.filter((p) => !known.includes(p));
// a CRS number another customer already has stays off this row (the database keeps numbers unique); a new one gets the next free number
const clash = isNew.filter((p) => p.no != null && takenNos.has(p.no) && existing.get(p.phone)?.customer_no !== p.no);

console.log(`\nFile: ${parsed.length} rows`);
console.log(`  customers: ${people.length} (after merging ${merged.length} rows that repeat a mobile number)`);
console.log(`  skipped: ${skipped.length}`); skipped.forEach((s) => console.log(`    #${s.no ?? "?"} ${s.name ?? ""}: ${s.skip}`));
console.log(`  business accounts: ${people.filter((p) => p.row.account_type === "business").length}, with email: ${people.filter((p) => p.row.email).length}, with ID number: ${people.filter((p) => p.row.id_number).length}`);
console.log(`  licence expired: ${people.filter((p) => p.row.license_expiry && p.row.license_expiry < new Date().toISOString().slice(0, 10)).length}`);
console.log(`\nThe same person on several rows (merged: the newest row is kept, older rows only fill empty details): ${merged.length}`);
merged.forEach((m) => console.log(`  ${m.phone}: keep #${m.kept} ${m.keptName}  <-  #${m.dropped} ${m.droppedName}`));
console.log(`\nAnother person on a number that is already used (NOT imported; the account belongs to the newest person): ${sharing.length}`);
sharing.forEach((s) => console.log(`  ${s.phone}: #${s.other.no} ${s.other.row.full_name} (${s.other.added?.slice(0, 10) ?? "?"})  - account: #${s.kept.no} ${s.kept.row.full_name}`));
console.log(`  -> stored for staff in customer_duplicates on --apply: ${sharing.length} (plus any existing app account that belongs to another person, listed below)`);
if (online) {
  console.log(`\nDatabase: ${existing.size} customers now`);
  console.log(`  new: ${isNew.length}`);
  console.log(`  already in the app: ${knownAll.length} (same person, only empty details filled: ${known.length}; another person, NOT written, stored for staff: ${knownOther.length})`);
  knownAll.forEach((p) => console.log(`    ${known.includes(p) ? "=" : "!="} ${p.phone} #${p.no} ${p.row.full_name}  |  app: ${existing.get(p.phone).full_name} #${existing.get(p.phone).customer_no}`));
  const maxNo = Math.max(0, ...takenNos);
  console.log(`  highest customer number in use: ${maxNo}${maxNo >= 30000 ? "  WARNING: 30000 and up is where automatic numbers start; a CRS number could now collide with or be mistaken for one" : ""}`);
  console.log(`  customer_duplicates already stored: ${storedDupes.size}`);
  if (clash.length) { console.log(`  CRS number already used by another customer (they get a new number):`); clash.forEach((p) => console.log(`    #${p.no} ${p.row.full_name}`)); }
} else console.log(`\n(Not compared with the database: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and TENANT_ID are not set.)`);

if (!APPLY) { console.log(`\nDry run: nothing was written. Add --apply to import.`); process.exit(0); }
if (!online || !AUTH_SECRET) throw new Error("--apply needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, TENANT_ID and AUTH_SECRET");
if (!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_OTP_TEMPLATE)) { // the same test as whatsappOtpOn() in apps/customer/api/_whatsapp-otp.ts
  console.log(`\nWARNING: WhatsApp OTP is not set here. If it is also off in the app, the fixed OTP_TEST_CODE signs in to every imported account.`);
  if (!ALLOW_TEST_OTP) throw new Error("refusing --apply: set WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_OTP_TEMPLATE (as on Vercel), or pass --allow-test-otp if you know the app has WhatsApp OTP on");
}

// ---------- apply ----------
mkdirSync(LOGS, { recursive: true, mode: 0o700 });
const logFile = join(LOGS, `customers-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
const log = { file: FILE, tenant: TENANT_ID, startedAt: new Date().toISOString(), created: [], updated: [], duplicates: [], failed: [] };
// the log holds phone numbers and names: owner-only, and written after every customer so a crash can still be rolled back
const save = () => { writeFileSync(logFile, JSON.stringify(log, null, 1), { mode: 0o600 }); chmodSync(logFile, 0o600); };
save();
let i = 0;
for (const p of isNew) {
  i++;
  const row = { ...p.row }; if (clash.includes(p)) delete row.customer_no;
  let entry = null;
  try {
    const made = await db.auth.admin.createUser({ email: emailFor(p.phone), password: passwordFor(p.phone), email_confirm: true, user_metadata: { phone: p.phone, full_name: row.full_name, kind: "customer" } });
    if (!made.data.user) throw new Error(made.error?.message || "no user");
    const id = made.data.user.id;
    entry = { id, phone: p.phone, no: row.customer_no ?? null, leadId: null, newLead: false };
    log.created.push(entry); save(); // logged as soon as the account exists
    const { data: lead0 } = await db.from("leads").select("id").eq("tenant_id", TENANT_ID).eq("whatsapp_number", p.phone.slice(1)).maybeSingle();
    const lead = lead0 ?? (await db.from("leads").insert({
      tenant_id: TENANT_ID, full_name: row.full_name, whatsapp_number: p.phone.slice(1), source: "crs_import", primary_channel: "app",
      status: "closed", current_stage: "new_lead", ...(p.added ? { created_at: p.added, updated_at: p.added, first_seen_at: p.added } : {}),
    }).select("id").single()).data;
    entry.leadId = lead?.id ?? null; entry.newLead = !lead0 && !!lead; save();
    const { error } = await db.from("customers").insert({ id, tenant_id: TENANT_ID, lead_id: lead?.id ?? null, phone: p.phone, ...row, ...(p.added ? { created_at: p.added } : {}) });
    if (error) { await db.auth.admin.deleteUser(id); if (!lead0 && lead) await db.from("leads").delete().eq("id", lead.id); log.created.pop(); save(); throw new Error(error.message); }
  } catch (e) { log.failed.push({ phone: p.phone, no: p.no, name: p.row.full_name, error: String(e.message || e) }); save(); }
  if (i % 25 === 0) console.log(`  ${i}/${isNew.length}`);
}
for (const p of known) {
  const c = existing.get(p.phone);
  // only empty details are filled; the name they chose stays; a CRS number replaces only an automatic one (30000 and up)
  const fill = Object.fromEntries(Object.entries(p.row).filter(([k, v]) =>
    k === "customer_no" ? v != null && (c.customer_no == null || c.customer_no >= 30000) && !takenNos.has(v)
      : k !== "full_name" && k !== "account_type" && v != null && (Array.isArray(v) ? v.length > 0 && !c[k]?.length : c[k] == null)));
  if (Object.keys(fill).length) {
    const before = Object.fromEntries(Object.keys(fill).map((x) => [x, c[x] ?? null]));
    const { error } = await db.from("customers").update(fill).eq("id", c.id);
    if (error) log.failed.push({ phone: p.phone, no: p.no, name: p.row.full_name, error: error.message }); else { log.updated.push({ id: c.id, phone: p.phone, before }); }
    save();
  }
}
// the other people on a shared number (in the file, or on an account the app already has for someone else): kept for
// staff in customer_duplicates, linked to the live account of that phone
const live = new Map();
const toStore = [...sharing.map((s) => ({ phone: s.phone, p: s.other })), ...knownOther.map((p) => ({ phone: p.phone, p }))];
const phones = [...new Set(toStore.map((s) => s.phone))];
for (let k = 0; k < phones.length; k += 100) {
  const { data } = await db.from("customers").select("id, phone").eq("tenant_id", TENANT_ID).is("deleted_at", null).in("phone", phones.slice(k, k + 100));
  for (const c of data ?? []) live.set(c.phone, c.id);
}
let dupSkipped = 0;
for (const s of toStore) {
  const { no, row, added } = s.p;
  if (storedDupes.has(`${s.phone}|${no ?? ""}`)) { dupSkipped++; continue; }
  // unique (tenant_id, phone, customer_no): even a parallel or repeated run cannot store the same person twice
  const { data, error } = await db.from("customer_duplicates").upsert({
    tenant_id: TENANT_ID, phone: s.phone, customer_id: live.get(s.phone) ?? null, customer_no: no, full_name: row.full_name, name_ar: row.name_ar,
    email: row.email, nationality: row.nationality, gender: row.gender, date_of_birth: row.date_of_birth, id_number: row.id_number,
    license_number: row.license_number, license_expiry: row.license_expiry, license_issued_by: row.license_issued_by,
    account_type: row.account_type, trn: row.trn, other_phones: row.other_phones, crs_added_at: added,
  }, { onConflict: "tenant_id,phone,customer_no", ignoreDuplicates: true }).select("id");
  if (error) log.failed.push({ phone: s.phone, no, name: row.full_name, error: "duplicate: " + error.message });
  else if (data?.[0]) log.duplicates.push(data[0].id); else dupSkipped++;
  save();
}
// the notify_customers trigger made a staff notification per new customer; none of them is news, so they are removed again
let notes = 0;
for (let k = 0; k < log.created.length; k += 100) {
  const links = log.created.slice(k, k + 100).map((c) => `/customers?id=${c.id}`);
  const { count, error } = await db.from("notifications").delete({ count: "exact" }).eq("tenant_id", TENANT_ID).eq("audience", "staff").eq("type", "customer_new").in("link", links);
  if (error) console.log(`could not remove staff notifications: ${error.message}`); else notes += count ?? 0;
}
save();
console.log(`\nDone: ${log.created.length} added, ${log.updated.length} existing customers completed, ${log.duplicates.length} duplicates stored (${dupSkipped} were already there), ${notes} staff notifications removed, ${log.failed.length} failed.`);
log.failed.forEach((f) => console.log(`  failed #${f.no} ${f.name} ${f.phone}: ${f.error}`));
console.log(`Log (for --rollback): ${logFile}`);
