import { createHmac } from "node:crypto";
import { admin, anonClient, TENANT_ID, type Customer } from "./_lib.js";

// Customer accounts: a Supabase auth user with a hidden email + server-derived password, a `customers` row and its lead.
// Used by phone sign-in (api/auth.ts) and by the WhatsApp assistant, where the WhatsApp number itself proves the phone.

export const emailFor = (phone: string) => `c${phone.slice(1)}@customers.drivex.app`;
export const passwordFor = (phone: string) => createHmac("sha256", process.env.AUTH_SECRET!).update(phone).digest("hex");

/** "+<digits>" or null. With a + or 00 the number is international (UAE and Iran checked strictly);
 *  without one it is read as a UAE number, as the app sent before it had a country picker. */
export function normalizePhone(p: unknown): string | null {
  const ascii = String(p ?? "").trim().replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660));
  const intl = /^(\+|00)/.test(ascii);
  let d = ascii.replace(/\D/g, "");
  if (intl) d = d.replace(/^00/, "");
  else { d = d.replace(/^0/, ""); if (!d.startsWith("971")) d = `971${d}`; }
  if (d.startsWith("971")) return /^9715\d{8}$/.test(d) ? `+${d}` : null;
  if (d.startsWith("98")) return /^989\d{9}$/.test(d) ? `+${d}` : null;
  return /^[1-9]\d{7,14}$/.test(d) ? `+${d}` : null;
}

/** Creates the auth user, lead and customers row for a new phone. Reuses an auth user left by a half-finished sign-up. */
export async function createCustomer(phone: string, fullName: string, source: string, channel: string, existingLeadId?: string) {
  const db = admin();
  const created = await db.auth.admin.createUser({ email: emailFor(phone), password: passwordFor(phone), email_confirm: true, user_metadata: { phone, full_name: fullName, kind: "customer" } });
  let userId = created.data.user?.id;
  if (!userId) {
    const s = await anonClient().auth.signInWithPassword({ email: emailFor(phone), password: passwordFor(phone) });
    userId = s.data.user?.id;
  }
  if (!userId) return { ok: false as const, error: "Could not create your account." };
  // someone who already wrote on WhatsApp keeps that lead (and its chat history) when they sign up in the app
  const { data: known } = existingLeadId ? { data: { id: existingLeadId } } : await db.from("leads").select("id").eq("tenant_id", TENANT_ID)
    .eq("whatsapp_number", phone.slice(1)).order("created_at", { ascending: true }).limit(1).maybeSingle();
  const { data: lead } = known ? { data: known } : await db.from("leads").insert({
    tenant_id: TENANT_ID, full_name: fullName, whatsapp_number: phone.slice(1), source, primary_channel: channel, status: "new", current_stage: "new_lead",
  }).select("id").single();
  const { error } = await db.from("customers").insert({ id: userId, tenant_id: TENANT_ID, lead_id: lead?.id ?? null, phone, full_name: fullName });
  if (error) return { ok: false as const, error: error.message };
  return { ok: true as const, id: userId, leadId: (lead?.id ?? null) as string | null };
}

/** The customer for a WhatsApp number, or null. */
export async function customerByPhone(phone: string): Promise<Customer | null> {
  const { data } = await admin().from("customers").select("*").eq("tenant_id", TENANT_ID).eq("phone", phone).is("deleted_at", null).maybeSingle();
  return (data as Customer | null) ?? null;
}

/** Archives a customer ("delete my account"). Nothing is erased: the row, bookings and invoices stay, marked deleted_at.
 *  The auth user gets a new hidden email (so the phone can sign up again as a fresh account) and is banned, its sessions end,
 *  and its push devices are removed. */
export async function archiveCustomer(c: Pick<Customer, "id" | "phone">) {
  const db = admin();
  const at = new Date();
  const { error } = await db.from("customers").update({ deleted_at: at.toISOString() }).eq("id", c.id).is("deleted_at", null);
  if (error) return { ok: false as const, error: "Could not close your account. Please try again." };
  const email = emailFor(c.phone).replace("@", `.deleted-${at.getTime()}@`);
  const { error: authError } = await db.auth.admin.updateUserById(c.id, { email, email_confirm: true, ban_duration: "876000h" })
    .catch((e) => ({ error: e as Error }));
  if (authError) {
    await db.from("customers").update({ deleted_at: null }).eq("id", c.id); // undo, so the account is not left half closed
    return { ok: false as const, error: "Could not close your account. Please try again." };
  }
  await db.from("push_subscriptions").delete().eq("user_id", c.id);
  return { ok: true as const };
}
