import { admin, anonClient, fail, getCustomer, json, TENANT_ID } from "./_lib.js";
import { archiveCustomer, createCustomer, emailFor, normalizePhone, passwordFor } from "./_customer.js";
import { allowed, clientIp, forget, record } from "./_ratelimit.js";
import { checkWhatsAppCode, sameCode, sendWhatsAppCode, testCodeAllowed, whatsappOtpOn } from "./_whatsapp-otp.js";

// Phone sign-in. Each customer is a Supabase auth user with a hidden email + server-derived password,
// so the app gets a normal Supabase session and RLS works.
// The code goes by WhatsApp once the WhatsApp credentials are set (see _whatsapp-otp.ts); without them OTP_TEST_CODE works in development only (testCodeAllowed).

// App store review: one fixed number signs in with a fixed code and gets no WhatsApp message (reviewers have no UAE WhatsApp).
// Off unless both REVIEW_PHONE (e.g. +971500000000) and REVIEW_CODE are set. Outside development REVIEW_CODE must be random-looking: at least 12 characters with three kinds (lower case, upper case, digits, symbols) or at least 16 characters, and no year, word, name or sequence (see reviewCodeStrong)
// Otherwise the review sign-in is switched off (a guessable code on a live number would be a back door), a warning is logged, never the value.
// Make one with: openssl rand -base64 18 (run it again if it is refused)
const MIN_REVIEW_CODE = 12, LONG_REVIEW_CODE = 16;
// Obvious codes (one repeated character, 12345678, 87654321, "abcabcabc", "password") are refused the same way: they are the first guesses of anyone who finds the number.
const TRIVIAL = new Set(["password", "passw0rd", "qwertyui", "qwerty12", "qwerty123", "asdfghjk", "letmein1", "welcome1", "admin123", "12345678", "123456789", "1234567890"]);
// the letters of the code, with digits and symbols dropped, are only weak words ("Drivex123", "DriveX@2026", "review123", "Welcome123", "password1", "drivexreview", "qwertyuiop12")
const WEAK_WORDS = /^(?:drivex|drive|review|reviewer|apple|appstore|store|google|play|welcome|password|passw|pass|qwerty|qwertyuiop|asdfghjkl|zxcvbnm|admin|letmein|login|secret|test|demo|code|dubai|uae|abc|aaa|app)+$/;
const ROWS = "qwertyuiopasdfghjklzxcvbnm";
export const isTrivialCode = (c: string) => {
  const x = c.toLowerCase(), d = [...x].slice(1).map((ch, i) => ch.codePointAt(0)! - x.codePointAt(i)!), letters = x.replace(/[^a-z]/g, "");
  return TRIVIAL.has(x) || /^(.{1,4})\1+$/su.test(x) || (d.length > 0 && (d.every((n) => n === 1) || d.every((n) => n === -1)))
    || (letters.length > 0 && (WEAK_WORDS.test(letters) || (letters.length >= 4 && ROWS.includes(letters))));
};
// Words, names and years people build a code from ("MyDriveXApp2026", "P@ssw0rd2026!!", "Hossein2026Review"): the letters of the code, with look-alike digits and symbols read as letters (0 o, 1 i or l, 3 e, 4 a, 5 s, 7 t, @ a, $ s, ! i), must not contain one.
const CODE_WORDS = ["drivex", "drive", "review", "reviewer", "apple", "appstore", "store", "google", "play", "welcome", "password", "passw", "pass", "word", "qwert", "asdf", "zxcv", "admin", "letmein", "login", "secret", "test", "demo", "code", "account", "team", "user", "dubai", "emirates", "uae",
  "company", "ghcompany", "mobile", "ios", "android", "customer", "rental", "rent", "super", "master", "hello", "monkey", "dragon", "football", "summer", "winter", "spring", "autumn", "love", "hossein", "hosein", "kavand", "zakeri", "ahmad", "ahmed", "mohammad", "mohamed", "muhammad", "ali", "reza", "omar", "fatima", "sara", "john", "mike", "david", "app"];
const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" };
const hasWordOrYear = (c: string) => {
  const x = c.toLowerCase();
  if (/(?:19[5-9]\d|20[0-4]\d)/.test(x)) return true; // a year
  const read = (one: string) => [...x].map((ch) => (ch === "1" ? one : LEET[ch] ?? ch)).join("").replace(/[^a-z]/g, "");
  return [read("i"), read("l")].some((letters) => CODE_WORDS.some((w) => letters.includes(w)));
};
const sequential = (c: string) => /(?:0123|1234|2345|3456|4567|5678|6789|7890|9876|8765|7654|6543|5432|4321|3210|abcd|bcde|cdef|defg|qwer|wert|erty|asdf|sdfg|zxcv)/i.test(c) || /(.)\1{2,}/.test(c);
/** True when a REVIEW_CODE is good enough for production: at least 16 characters, or at least 12 with three of the four kinds (lower case, upper case, digits, symbols); in both cases at least 8 different characters, no year, no word, name or sequence from the lists above. */
export const reviewCodeStrong = (c: string) => {
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(c)).length;
  const long = c.length >= LONG_REVIEW_CODE || (c.length >= MIN_REVIEW_CODE && kinds >= 3);
  return long && new Set(c).size >= 8 && !isTrivialCode(c) && !sequential(c) && !hasWordOrYear(c);
};
const isReview = (phone: string) => {
  if (!process.env.REVIEW_PHONE || !process.env.REVIEW_CODE || normalizePhone(process.env.REVIEW_PHONE) !== phone) return false;
  if (!testCodeAllowed() && !reviewCodeStrong(process.env.REVIEW_CODE)) {
    console.warn(`[auth] REVIEW_CODE is too weak (needs ${LONG_REVIEW_CODE}+ characters, or ${MIN_REVIEW_CODE}+ with three kinds of characters, and no year, word, name or sequence; make one with: openssl rand -base64 18): the review sign-in is switched off`); // only on a try with the review number, never the value
    return false;
  }
  return true;
};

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
    if (!testCodeAllowed()) return fail("Sign-in codes are not available right now. Please try again later.", 503); // production without WhatsApp codes: never the test code
    return json({ ok: true, testMode: !process.env.SMS_PROVIDER });
  }

  if (action !== "verify") return fail("Unknown action");
  // Wrong guesses are limited, so a 6-digit code cannot be brute forced. WhatsApp codes count each try in the database before comparing (see checkWhatsAppCode). The review code has no
  // row to count on, so its try is written FIRST and then counted: parallel guesses all see each other and only the first five are compared.
  const review = isReview(phone);
  const reviewTry = review ? await record("verify_fail", who) : null;
  if (!(await allowed("verify_fail", who, review ? { phone: [6, 10], ip: [31, 60] } : { phone: [5, 10], ip: [30, 60] }))) return fail(TOO_MANY, 429);
  // An existing customer's code is used up the moment it is accepted (atomically). A new customer first has to give a name: that
  // step keeps the code, and the request that carries the name uses it up.
  const { data: existing } = await admin().from("customers").select("id").eq("tenant_id", TENANT_ID).eq("phone", phone).is("deleted_at", null).maybeSingle();
  const fullName = String(name || "").trim();
  const sent = String(code ?? "");
  // an empty code is always refused; the review number works in production whether or not WhatsApp codes are on
  const valid = !sent.trim() ? false
    : review ? sameCode(sent, process.env.REVIEW_CODE!)
    : whatsappOtpOn() ? await checkWhatsAppCode(phone, sent, !!existing || fullName.length >= 2)
    : testCodeAllowed() && !!process.env.OTP_TEST_CODE && sameCode(sent, process.env.OTP_TEST_CODE);
  if (!valid) {
    if (!review) await record("verify_fail", who);
    return fail("Wrong code. Please try again.", 401);
  }
  if (review) await forget(reviewTry); // the right review code is not a wrong guess: the reviewer can sign in as often as needed, wrong guesses keep their count

  // From here the code is used up. If a step fails, the code is NOT given back (simplest safe rule: a code never works twice): the customer is told to ask for a new one.
  const USED = "Your code was used but sign-in did not finish. Please request a new code and try again.";
  if (!existing) {
    if (fullName.length < 2) return json({ needName: true });
    const made = await createCustomer(phone, fullName, "website", "app");
    if (!made.ok) { console.error("[auth] account not created after the code was used", made.error); return fail(USED, 500); }
  }

  const { data, error } = await anonClient().auth.signInWithPassword({ email: emailFor(phone), password: passwordFor(phone) });
  if (error || !data.session) return fail(USED, 500);
  return json({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
}
