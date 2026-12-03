import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { admin } from "./_lib.js";

// One-time codes sent by WhatsApp (Cloud API, authentication template). Off until the WhatsApp credentials are set:
// WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_OTP_TEMPLATE (the approved template's name).
// Without them, sign-in uses OTP_TEST_CODE only where testCodeAllowed() says so (development); elsewhere sign-in codes are simply not available.

export const whatsappOtpOn = () => !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_OTP_TEMPLATE);

// OTP_TEST_CODE is for development only, and only where the environment says so: Vercel "development", or no Vercel at all, NODE_ENV not production AND ALLOW_TEST_OTP=1
// (a laptop, the e2e tests). A Vercel preview, production, a Vercel environment with VERCEL_ENV missing, or a self-hosted server that did not set ALLOW_TEST_OTP=1 never accepts it.
export const testCodeAllowed = () => process.env.VERCEL_ENV === "development" || (!process.env.VERCEL && process.env.NODE_ENV !== "production" && process.env.ALLOW_TEST_OTP === "1");
/** Compared by hash so the length of the right code does not leak and the comparison takes the same time. */
export const sameCode = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

const TTL_MS = 5 * 60_000;
const MAX_TRIES = 5;
const hash = (phone: string, code: string) => createHmac("sha256", process.env.AUTH_SECRET!).update(`${phone}:${code}`).digest("hex");

/** Makes a new 6-digit code, stores its hash (replacing older codes for this number) and sends it on WhatsApp. */
export async function sendWhatsAppCode(phone: string): Promise<boolean> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const db = admin();
  await db.from("otp_codes").delete().eq("phone", phone);
  const { error } = await db.from("otp_codes").insert({ phone, code_hash: hash(phone, code), expires_at: new Date(Date.now() + TTL_MS).toISOString() });
  if (error) throw error;
  const res = await fetch(`https://graph.facebook.com/v20.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: phone.replace(/^\+/, ""),
      type: "template",
      template: {
        name: process.env.WHATSAPP_OTP_TEMPLATE,
        language: { code: process.env.WHATSAPP_OTP_LANG || "en" },
        components: [
          { type: "body", parameters: [{ type: "text", text: code }] },
          { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] }, // the copy-code button of an authentication template
        ],
      },
    }),
  });
  return res.ok;
}

/** True when the code matches the latest unexpired code for this number. Every try is counted BEFORE it is compared, with a compare-and-swap UPDATE
 *  (it only applies if nobody else counted since this request read the row), so parallel guesses cannot all be checked against one count: a request that loses
 *  the race is simply refused. After five tries the code is dead.
 *  consume=true uses the code up in the same step (the delete returns the row only to the one request that really removed it, so two
 *  requests with the same code cannot both pass). consume=false keeps a right code for one more step (a new customer still has to give their name). */
export async function checkWhatsAppCode(phone: string, code: string, consume = true): Promise<boolean> {
  if (!String(code ?? "").trim()) return false;
  const db = admin();
  const { data: row } = await db.from("otp_codes").select("id,code_hash,attempts,expires_at").eq("phone", phone).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!row || new Date(row.expires_at).getTime() < Date.now() || row.attempts >= MAX_TRIES) return false;
  const { data: counted } = await db.from("otp_codes").update({ attempts: row.attempts + 1 }).eq("id", row.id).eq("attempts", row.attempts).select("id");
  if (!counted?.length) return false; // another request counted first (a parallel guess or a double tap): this one is not checked
  const a = Buffer.from(row.code_hash), b = Buffer.from(hash(phone, String(code)));
  if (!(a.length === b.length && timingSafeEqual(a, b))) return false;
  if (!consume) {
    // the right code only moves a new customer on to the name step: that step must not use up a second try, so the try is given back (only for the right code, so nothing leaks)
    await db.from("otp_codes").update({ attempts: row.attempts }).eq("id", row.id).eq("attempts", row.attempts + 1);
    return true;
  }
  const { data: gone } = await db.from("otp_codes").delete().eq("id", row.id).select("id");
  return !!gone?.length;
}
