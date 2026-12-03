// Sign-in codes (api/auth.ts, api/_whatsapp-otp.ts): a code is used up atomically, a new customer's name step keeps it, the test code
// never works in production, and an empty code never matches. Backend and WhatsApp are faked in-process.
// Run from apps/customer: node e2e/api-whatsapp-otp.mjs
import { createHarness } from "./wa-harness.mjs";

const H = await createHarness({ WHATSAPP_OTP_TEMPLATE: "otp_tpl", OTP_TEST_CODE: "123456", ALLOW_TEST_OTP: "1", REVIEW_PHONE: "+971500000001", REVIEW_CODE: "rvK7m2Qx9pLw" });
const { T, check } = H;
const { POST } = await H.load("/api/auth.ts");
const otp = await H.load("/api/_whatsapp-otp.ts");
let ipn = 0;
const auth = async (body) => { const r = await POST(new Request("http://local/api/auth", { method: "POST", headers: { "x-forwarded-for": `198.51.100.${++ipn % 250}` }, body: JSON.stringify(body) })); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const PHONE = "+971501234567";
const sentCode = () => H.sent.filter((m) => m.type === "template").at(-1).template.components[0].parameters[0].text;
const reset = () => { H.reset(); delete process.env.VERCEL_ENV; delete process.env.VERCEL; process.env.WHATSAPP_OTP_TEMPLATE = "otp_tpl"; process.env.OTP_TEST_CODE = "123456"; process.env.ALLOW_TEST_OTP = "1"; process.env.REVIEW_CODE = "rvK7m2Qx9pLw"; };
const customer = (phone = PHONE) => T.customers.push({ id: "c" + T.customers.length, tenant_id: "t1", lead_id: "lead1", phone, full_name: "Sara Ahmed", email: "s@x.ae" });

// 1. the code is sent and stored hashed
{ reset(); customer();
  const r = await auth({ action: "send", phone: PHONE });
  check("send: 200 on WhatsApp, one code stored (hash only)", r.status === 200 && T.otp_codes.length === 1 && !JSON.stringify(T.otp_codes).includes(sentCode()));
  const code = sentCode();
  // 2. two requests with the same right code at once: one signs in, the other is refused
  const [a, b] = await Promise.all([auth({ action: "verify", phone: PHONE, code }), auth({ action: "verify", phone: PHONE, code })]);
  check("two parallel verifies with one code -> exactly one session", [a, b].filter((x) => x.status === 200 && x.body.access_token).length === 1 && [a, b].filter((x) => x.status === 401).length === 1, JSON.stringify([a.status, b.status]));
  check("the code is gone after the successful sign-in", T.otp_codes.length === 0);
  check("the used code cannot sign in again", (await auth({ action: "verify", phone: PHONE, code })).status === 401); }

// 3. a new customer: the first request (no name) keeps the code, the second (with the name) uses it up
{ reset(); const P = "+971507654321";
  await auth({ action: "send", phone: P }); const code = sentCode();
  const first = await auth({ action: "verify", phone: P, code });
  check("new customer without a name -> needName, code kept", first.body.needName === true && T.otp_codes.length === 1 && T.customers.length === 0, JSON.stringify(first));
  const [a, b] = await Promise.all([auth({ action: "verify", phone: P, code, name: "Omar Ali" }), auth({ action: "verify", phone: P, code, name: "Omar Ali" })]);
  check("new customer with a name, two parallel requests -> one account, one session", T.customers.length === 1 && [a, b].filter((x) => x.body.access_token).length === 1, JSON.stringify([a.status, b.status, T.customers.length]));
  check("the code is used up after the name step", T.otp_codes.length === 0); }

// 4. checkWhatsAppCode directly
{ reset(); await auth({ action: "send", phone: PHONE }); const code = sentCode();
  check("consume=false: right code stays valid (twice)", await otp.checkWhatsAppCode(PHONE, code, false) && await otp.checkWhatsAppCode(PHONE, code, false) && T.otp_codes.length === 1);
  check("a right try that only keeps the code (name step) is given back; a wrong one counts (2 right + 1 wrong = 1)", !(await otp.checkWhatsAppCode(PHONE, "000000", false)) && T.otp_codes[0].attempts === 1, String(T.otp_codes[0].attempts));
  const five = await Promise.all(Array.from({ length: 5 }, () => otp.checkWhatsAppCode(PHONE, code, true)));
  check("consume=true: five parallel checks -> exactly one true", five.filter(Boolean).length === 1, JSON.stringify(five));
  check("consume=true: a second check after use is false", !(await otp.checkWhatsAppCode(PHONE, code, true)));
  check("empty / blank code is false", !(await otp.checkWhatsAppCode(PHONE, "", false)) && !(await otp.checkWhatsAppCode(PHONE, "   ", true)) && !(await otp.checkWhatsAppCode(PHONE, undefined, true)));
  await auth({ action: "send", phone: PHONE }); const c2 = sentCode();
  for (let i = 0; i < 5; i++) await otp.checkWhatsAppCode(PHONE, "999999", false);
  check("after 5 wrong tries even the right code is dead", !(await otp.checkWhatsAppCode(PHONE, c2, false))); }

// 5. production: the test code is closed
{ reset(); customer(); process.env.VERCEL = "1"; process.env.VERCEL_ENV = "production"; delete process.env.WHATSAPP_OTP_TEMPLATE; // WhatsApp codes off
  const s = await auth({ action: "send", phone: PHONE });
  check("production, WhatsApp codes off: send is refused (503), no test-mode screen", s.status === 503 && !s.body.testMode, JSON.stringify(s));
  check("production, WhatsApp codes off: OTP_TEST_CODE does not sign in", (await auth({ action: "verify", phone: PHONE, code: "123456" })).status === 401);
  check("production, WhatsApp codes off: an empty code is refused", (await auth({ action: "verify", phone: PHONE, code: "" })).status === 401 && (await auth({ action: "verify", phone: PHONE })).status === 401);
  delete process.env.OTP_TEST_CODE;
  check("production, no test code set: an empty code is still refused", (await auth({ action: "verify", phone: PHONE, code: "" })).status === 401);
  const rs = await auth({ action: "send", phone: "+971500000001" });
  check("production: the app-store review number can still ask for a code", rs.status === 200 && rs.body.ok === true, JSON.stringify(rs));
  customer("+971500000001");
  const rv = await auth({ action: "verify", phone: "+971500000001", code: "rvK7m2Qx9pLw" });
  check("production: the review number signs in with the review code", rv.status === 200 && !!rv.body.access_token, JSON.stringify(rv));
  check("production: the review code does not work for another number", (await auth({ action: "verify", phone: PHONE, code: "rvK7m2Qx9pLw" })).status === 401);
  check("production: an empty code for the review number is refused", (await auth({ action: "verify", phone: "+971500000001", code: "" })).status === 401); }
{ reset(); customer(); process.env.VERCEL = "1"; process.env.VERCEL_ENV = "production"; // WhatsApp codes on
  await auth({ action: "send", phone: PHONE });
  check("production, WhatsApp codes on: the test code does not sign in", (await auth({ action: "verify", phone: PHONE, code: "123456" })).status === 401);
  check("production, WhatsApp codes on: the real code does", (await auth({ action: "verify", phone: PHONE, code: sentCode() })).status === 200); }

// 6. development / preview keep the test code, and an unset test code never matches an empty code
{ reset(); customer(); delete process.env.WHATSAPP_OTP_TEMPLATE; process.env.VERCEL = "1"; process.env.VERCEL_ENV = "development";
  check("Vercel development: send works in test mode", (await auth({ action: "send", phone: PHONE })).body.testMode === true);
  check("Vercel development: the test code signs in", (await auth({ action: "verify", phone: PHONE, code: "123456" })).status === 200);
  delete process.env.OTP_TEST_CODE; delete process.env.VERCEL_ENV; delete process.env.VERCEL;
  check("no OTP_TEST_CODE set: an empty code is refused (it used to match)", (await auth({ action: "verify", phone: PHONE, code: "" })).status === 401 && (await auth({ action: "verify", phone: PHONE })).status === 401); }

// 7. the test code is an allow-list: only Vercel "development", or no Vercel at all and not NODE_ENV=production
for (const [tag, env, want] of [["Vercel preview", { VERCEL: "1", VERCEL_ENV: "preview" }, false], ["Vercel production", { VERCEL: "1", VERCEL_ENV: "production" }, false],
  ["Vercel with VERCEL_ENV missing", { VERCEL: "1" }, false], ["Vercel with an unknown VERCEL_ENV", { VERCEL: "1", VERCEL_ENV: "staging" }, false], ["Vercel development", { VERCEL: "1", VERCEL_ENV: "development" }, true],
  ["no Vercel, ALLOW_TEST_OTP=1 (a laptop / tests)", {}, true], ["no Vercel and no ALLOW_TEST_OTP (self-hosted)", { ALLOW_TEST_OTP: null }, false], ["no Vercel, ALLOW_TEST_OTP=0", { ALLOW_TEST_OTP: "0" }, false], ["no Vercel but NODE_ENV=production", { NODE_ENV: "production" }, false]]) {
  reset(); customer(); delete process.env.WHATSAPP_OTP_TEMPLATE; const was = process.env.NODE_ENV; for (const [k, v] of Object.entries(env)) { if (v === null) delete process.env[k]; else process.env[k] = v; }
  const s = await auth({ action: "send", phone: PHONE }), v = await auth({ action: "verify", phone: PHONE, code: "123456" });
  check(`test code, ${tag}: ${want ? "works" : "refused (send 503, verify 401)"}`, want ? s.status === 200 && s.body.testMode === true && v.status === 200 : s.status === 503 && v.status === 401, JSON.stringify([s.status, v.status]));
  for (const k of ["VERCEL", "VERCEL_ENV"]) delete process.env[k]; if (was === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = was; }

// 8. the app-store review number works in production, with or without the WhatsApp template, and does not depend on it
for (const [tag, tpl] of [["WhatsApp codes off", false], ["WhatsApp codes on", true]]) {
  reset(); customer("+971500000001"); Object.assign(process.env, { VERCEL: "1", VERCEL_ENV: "production" }); if (!tpl) delete process.env.WHATSAPP_OTP_TEMPLATE;
  const sent0 = H.sent.length, s = await auth({ action: "send", phone: "+971500000001" }), v = await auth({ action: "verify", phone: "+971500000001", code: "rvK7m2Qx9pLw" });
  check(`production, ${tag}: review number asks for a code (no WhatsApp message sent) and signs in with the review code`, s.status === 200 && H.sent.length === sent0 && v.status === 200 && !!v.body.access_token, JSON.stringify([s.status, v.status]));
  check(`production, ${tag}: a wrong, a near and an empty review code are refused`, (await auth({ action: "verify", phone: "+971500000001", code: "rvK7m2Qx9pLx" })).status === 401 && (await auth({ action: "verify", phone: "+971500000001", code: "rvK7m2Qx9pLw0" })).status === 401 && (await auth({ action: "verify", phone: "+971500000001", code: "" })).status === 401);
  for (const k of ["VERCEL", "VERCEL_ENV"]) delete process.env[k]; }

// 9. attempts are counted atomically, before the code is compared
{ reset(); await auth({ action: "send", phone: PHONE });
  const wrong = await Promise.all(Array.from({ length: 40 }, (_, i) => otp.checkWhatsAppCode(PHONE, String(100000 + i), false)));
  check("40 parallel wrong guesses: none passes and at most 5 are even counted", wrong.every((x) => x === false) && T.otp_codes[0].attempts <= 5, String(T.otp_codes[0].attempts)); }
{ reset(); await auth({ action: "send", phone: PHONE }); const code = sentCode();
  const mix = await Promise.all([...Array.from({ length: 20 }, (_, i) => otp.checkWhatsAppCode(PHONE, String(200000 + i), true)), otp.checkWhatsAppCode(PHONE, code, true)]);
  check("20 wrong guesses in parallel with the right code: at most one true, attempts never above 5", mix.filter(Boolean).length <= 1 && (T.otp_codes[0]?.attempts ?? 0) <= 5, JSON.stringify(mix.filter(Boolean)) + (T.otp_codes[0]?.attempts)); }
{ reset(); await auth({ action: "send", phone: PHONE }); const code = sentCode(); const row = T.otp_codes[0];
  const rows = [row.attempts]; for (let i = 0; i < 6; i++) { await otp.checkWhatsAppCode(PHONE, "000000", false); rows.push(row.attempts); }
  check("sequential wrong tries count 1,2,3,4,5 and then stop counting", JSON.stringify(rows) === "[0,1,2,3,4,5,5]", JSON.stringify(rows));
  check("after five, the right code is refused", !(await otp.checkWhatsAppCode(PHONE, code, true))); }

// 10. after the code is used up, a failed sign-in says so and does not give the code back
{ reset(); customer(); await auth({ action: "send", phone: PHONE }); const code = sentCode();
  const realFetch = globalThis.fetch; globalThis.fetch = async (i, init) => (new Request(i, init).url.includes("/auth/v1/token") ? new Response(JSON.stringify({ error: "bad" }), { status: 400, headers: { "content-type": "application/json" } }) : realFetch(i, init));
  const r = await auth({ action: "verify", phone: PHONE, code }); globalThis.fetch = realFetch;
  check("code used, password sign-in fails: clear message (ask for a new code), no session", r.status === 500 && /request a new code/.test(r.body.error ?? "") && !r.body.access_token, JSON.stringify(r));
  check("...and the used code is not given back", T.otp_codes.length === 0 && (await auth({ action: "verify", phone: PHONE, code })).status === 401); }

// 11. round 3: short REVIEW_CODE, parallel review guesses, name step keeps the try, doc-view style empty code
{ reset(); customer("+971500000001"); Object.assign(process.env, { VERCEL: "1", VERCEL_ENV: "production", REVIEW_CODE: "1234" });
  const warns = []; const w = console.warn; console.warn = (...a) => warns.push(a.join(" "));
  const v = await auth({ action: "verify", phone: "+971500000001", code: "1234" }); console.warn = w;
  check("production, REVIEW_CODE of 4 characters: the review sign-in is switched off (401)", v.status === 401 && !v.body.access_token, JSON.stringify(v));
  check("...and a warning is logged without the value", warns.some((x) => /too weak/.test(x)) && !warns.join(" ").includes("1234"), warns.join("|"));
  process.env.REVIEW_CODE = "aB3kP9zQ7mXt";
  check("production, REVIEW_CODE of 12 characters with letters and digits works", (await auth({ action: "verify", phone: "+971500000001", code: "aB3kP9zQ7mXt" })).status === 200);
  for (const k of ["VERCEL", "VERCEL_ENV"]) delete process.env[k]; process.env.REVIEW_CODE = "1234";
  check("development: a short REVIEW_CODE still works", (await auth({ action: "verify", phone: "+971500000001", code: "1234" })).status === 200); }
{ reset(); customer("+971500000001"); Object.assign(process.env, { VERCEL: "1", VERCEL_ENV: "production", REVIEW_CODE: "aB3kP9zQ7mXt" });
  const rs = await Promise.all([...Array.from({ length: 15 }, (_, i) => auth({ action: "verify", phone: "+971500000001", code: "wrong" + i })), auth({ action: "verify", phone: "+971500000001", code: "aB3kP9zQ7mXt" })]);
  const compared = rs.filter((r) => r.status === 401 || r.status === 200).length;
  check("16 parallel review guesses: at most 5 are compared, the rest get 429", compared <= 5 && rs.filter((r) => r.status === 429).length >= 11, JSON.stringify(rs.map((r) => r.status)));
  for (const k of ["VERCEL", "VERCEL_ENV"]) delete process.env[k]; }
{ reset(); const P = "+971507654322"; await auth({ action: "send", phone: P }); const code = sentCode();
  const first = await auth({ action: "verify", phone: P, code });
  check("new customer: the name step does not use up a try (attempts back to 0)", first.body.needName === true && T.otp_codes[0].attempts === 0, String(T.otp_codes[0]?.attempts));
  for (let i = 0; i < 4; i++) await auth({ action: "verify", phone: P, code: "00000" + i });
  const done = await auth({ action: "verify", phone: P, code, name: "Omar Ali" });
  check("...so four wrong guesses and then the right code with the name still sign in", done.status === 200 && !!done.body.access_token, JSON.stringify(done)); }

// 12. round 4: the right review code is not a wrong guess; obvious review codes are refused in production
{ reset(); customer("+971500000001"); Object.assign(process.env, { VERCEL: "1", VERCEL_ENV: "production", REVIEW_CODE: "aB3kP9zQ7mXt" });
  const REV = "+971500000001", tries = () => T.auth_attempts.filter((a) => a.kind === "verify_fail" && a.phone === REV).length;
  const outs = []; for (let i = 0; i < 12; i++) outs.push((await auth({ action: "verify", phone: REV, code: "aB3kP9zQ7mXt" })).status);
  check("production: the review code signs in 12 times in a row (never 429)", outs.every((x) => x === 200), JSON.stringify(outs));
  check("...and each right code took its own try back (0 rows left)", tries() === 0, String(tries()));
  for (let i = 0; i < 4; i++) await auth({ action: "verify", phone: REV, code: "wrong" + i });
  check("4 wrong guesses are counted (4 rows)", tries() === 4, String(tries()));
  check("...and the right code still signs in after them", (await auth({ action: "verify", phone: REV, code: "aB3kP9zQ7mXt" })).status === 200 && tries() === 4, String(tries()));
  await auth({ action: "verify", phone: REV, code: "wrong4" });
  const locked = [(await auth({ action: "verify", phone: REV, code: "aB3kP9zQ7mXt" })).status, (await auth({ action: "verify", phone: REV, code: "wrong5" })).status];
  check("after 5 wrong guesses the review number is locked (429), even with the right code", locked.every((x) => x === 429), JSON.stringify(locked));
  for (const k of ["VERCEL", "VERCEL_ENV"]) delete process.env[k]; }
{ reset(); customer("+971500000001");
  const warns = []; const w = console.warn; console.warn = (...a) => warns.push(a.join(" "));
  for (const code of ["12345678", "11111111", "87654321", "abababab", "abcdefgh", "12341234", "password", "00000000000",
    // round 5: short, one kind of character, or made of the app's own words (even when 12+ characters)
    "Drivex123", "review123", "11223344", "qwertyuiop", "password1", "drivexreview", "DriveX@2026", "Welcome123", "rv24681024", "x7Kp2mQz", "12345679", "Drivex1234567", "drivexreview2026", "Welcome123456", "qwertyuiop1234", "ReviewDriveX2026", "aB3kP9zQ7m", "123456789012", "abcdefghijkl",
    // round 6: long enough, but made of a sequence, a year, a word or a name
    "1234567890123456", "P@ssw0rd2026!!", "MyDriveXApp2026", "TestAccount2026", "Drivex!Team2026", "Hossein2026Review", "Qwerty!2026Admin", "aaaa1111bbbb2222", "Ab1!Ab1!Ab1!Ab1!"]) {
    Object.assign(process.env, { VERCEL: "1", VERCEL_ENV: "production", REVIEW_CODE: code }); T.auth_attempts.length = 0;
    const v = await auth({ action: "verify", phone: "+971500000001", code });
    check(`production, REVIEW_CODE ${code.length} characters, obvious: the review sign-in is switched off (401)`, v.status === 401 && !v.body.access_token, JSON.stringify(v));
    check("...a warning is logged without the value", warns.some((x) => /too weak/.test(x)) && !warns.join(" ").includes(code), warns.join("|")); warns.length = 0; }
  for (const code of ["rvK7m2Qx9pLw", "aB3kP9zQ7mXt", "x7Kp2mQz4Rt1", "5810293746502817", "Zq8vW3nB5tYh2KcR"]) { Object.assign(process.env, { VERCEL: "1", VERCEL_ENV: "production", REVIEW_CODE: code }); T.auth_attempts.length = 0;
    check(`production, REVIEW_CODE "${code}" (12+ with letters and digits, or 16+, not obvious) works`, (await auth({ action: "verify", phone: "+971500000001", code })).status === 200); }
  console.warn = w;
  for (const k of ["VERCEL", "VERCEL_ENV"]) delete process.env[k]; process.env.REVIEW_CODE = "11111111"; T.auth_attempts.length = 0;
  check("development: an obvious REVIEW_CODE still works", (await auth({ action: "verify", phone: "+971500000001", code: "11111111" })).status === 200); }

await H.finish();
