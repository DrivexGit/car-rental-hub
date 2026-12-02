import { admin, anonClient, fail, getCustomer, json, TENANT_ID } from "./_lib.js";
import { archiveCustomer, createCustomer, emailFor, normalizePhone, passwordFor } from "./_customer.js";
import { allowed, clientIp, record } from "./_ratelimit.js";
import { checkWhatsAppCode, sendWhatsAppCode, useUpWhatsAppCode, whatsappOtpOn } from "./_whatsapp-otp.js";

// Phone sign-in. Each customer is a Supabase auth user with a hidden email + server-derived password,
// so the app gets a normal Supabase session and RLS works.
// The code goes by WhatsApp once the WhatsApp credentials are set (see _whatsapp-otp.ts); until then it is checked against OTP_TEST_CODE.

// App store review: one fixed number signs in with a fixed code and gets no WhatsApp message (reviewers have no UAE WhatsApp).
// Off unless both REVIEW_PHONE (e.g. +971500000000) and REVIEW_CODE are set.
const isReview = (phone: string) => !!process.env.REVIEW_PHONE && !!process.env.REVIEW_CODE && normalizePhone(process.env.REVIEW_PHONE) === phone;

const TOO_MANY = "Too many attempts. Please wait a few minutes and try again.";

export async function POST(req: Request) {
  const { action, phone: raw, code, name } = await req.json().catch(() => ({}));
  // "Delete my account" (in the app): archives the signed-in customer. Lives here because the Vercel project is at its function limit.
  if (action === "delete") {
    const me = await getCustomer(req);
    if (!me) return fail("Please sign in again.", 401);
    const done = await archiveCustomer(me);
    return done.ok ? json({ ok: true }) : fail(done.error, 500);
  }
  const phone = normalizePhone(raw);
  if (!phone) return fail("Enter a valid mobile number.");

  const who = { phone, ip: clientIp(req) };

  if (action === "send") {
    // ponytail: when an SMS provider is connected, send the real code here (after this check).
    if (!(await allowed("send", who, { phone: [5, 10], ip: [20, 60] }))) return fail(TOO_MANY, 429);
    await record("send", who);
    if (isReview(phone)) return json({ ok: true, testMode: false, channel: "whatsapp" });
    if (whatsappOtpOn()) {
      const sent = await sendWhatsAppCode(phone).catch(() => false);
      if (!sent) return fail("We could not send the code on WhatsApp. Please try again.", 502);
      return json({ ok: true, testMode: false, channel: "whatsapp" });
    }
    return json({ ok: true, testMode: !process.env.SMS_PROVIDER });
  }

  if (action !== "verify") return fail("Unknown action");
  // Wrong guesses are limited, so a 6-digit code cannot be brute forced.
  if (!(await allowed("verify_fail", who, { phone: [5, 10], ip: [30, 60] }))) return fail(TOO_MANY, 429);
  // the code is used up only after sign-in: a new customer sends the same code again with their name
  const valid = isReview(phone) ? String(code) === process.env.REVIEW_CODE : whatsappOtpOn() ? await checkWhatsAppCode(phone, String(code), false) : String(code) === (process.env.OTP_TEST_CODE || "");
  if (!valid) {
    await record("verify_fail", who);
    return fail("Wrong code. Please try again.", 401);
  }

  const { data: existing } = await admin().from("customers").select("id").eq("tenant_id", TENANT_ID).eq("phone", phone).is("deleted_at", null).maybeSingle();
  if (!existing) {
    const fullName = String(name || "").trim();
    if (fullName.length < 2) return json({ needName: true });
    const made = await createCustomer(phone, fullName, "website", "app");
    if (!made.ok) return fail(made.error, 500);
  }

  const { data, error } = await anonClient().auth.signInWithPassword({ email: emailFor(phone), password: passwordFor(phone) });
  if (error || !data.session) return fail("Sign-in failed.", 500);
  if (whatsappOtpOn() && !isReview(phone)) await useUpWhatsAppCode(phone);
  return json({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
}
