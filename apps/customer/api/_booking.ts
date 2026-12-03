import { admin, busyIds, PERIOD_DAYS, slug, type Customer, type Period } from "./_lib.js";
import { EXTRA_LABELS, EXTRA_LINE, extraCost, isExtra, priceWithVat } from "../src/data/pricing.js";
import { missingDocuments } from "../src/data/documents.js";
import { uaeToday } from "./_billing.js";
import { TERMS_VERSION } from "../src/data/terms.js";

// One booking path for the app (api/book.ts) and the WhatsApp assistant (api/_wa-agent.ts):
// price, discount, availability and the actual car are decided here, never by the client or the AI.

export type BookingInput = {
  modelId: string; period: string; qty: number | string; pickup: string; extras?: unknown;
  pickupTime?: string; pickupLocation?: string; returnLocation?: string; source?: "app" | "whatsapp";
};
type Fail = { ok: false; error: string; status: number };
export type Quote = {
  ok: true; modelId: string; car: { id: string; make: string; model: string }; period: Period; qty: number; days: number;
  start: string; end: string; extras: string[]; unit: number; discountPct: number; base: number; vat: number; total: number;
  lines: { description: string; amount: number }[];
};

const no = (error: string, status = 400): Fail => ({ ok: false, error, status });

/** 31 to 59 days is neither a month nor a whole number of months: the price is given by a colleague, never rounded by the assistant. */
export const isLongStay = (days: number) => days > 30 && days < 60;
export const LONG_STAY_ERROR = "Rentals of 31 to 59 days are priced by a colleague.";

/** Checks period, length and pickup date without reading anything. */
export function checkBookingInput(input: BookingInput) {
  const { period, qty, pickup, extras = [], pickupTime } = input;
  if (!(period in PERIOD_DAYS)) return no("Choose daily, weekly or monthly.");
  const n = Number(qty);
  if (!Number.isInteger(n) || n < 1 || n > (period === "daily" ? 29 : 12)) return no("Invalid rental length.");
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(pickupTime ?? "") ? pickupTime : "10:00";
  const start = new Date(`${pickup}T${time}:00+04:00`);
  if (isNaN(+start) || start.getTime() < Date.now() - 86400000) return no("Choose a pickup date from today.");
  const days = PERIOD_DAYS[period as Period] * n;
  if (input.source === "whatsapp" && isLongStay(days)) return no(LONG_STAY_ERROR, 409); // the app shows its own price; the assistant must not quote it
  const end = new Date(start.getTime() + days * 86400000);
  const ex = [...new Set(Array.isArray(extras) ? (extras as unknown[]).filter((e): e is string => typeof e === "string" && isExtra(e)) : [])];
  return { ok: true as const, n, start, end, days, ex };
}

/** Validates the request and prices it against a free unit of that model. Reads only. */
export async function quoteBooking(tenantId: string, input: BookingInput): Promise<Quote | Fail> {
  const v = checkBookingInput(input);
  if (!v.ok) return v;
  const { n, start, end, days, ex } = v;
  const { modelId, period } = input;

  const db = admin();
  const { data: cars } = await db.from("vehicles").select("id,make,model,plate_number,daily_price,weekly_price,monthly_price,status")
    .eq("tenant_id", tenantId).eq("is_active", true).not("status", "in", "(maintenance,unavailable)");
  // the app sends the model's id (toyota-fortuner); the WhatsApp assistant sometimes sends its name (Toyota Fortuner)
  const asId = String(modelId ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  let units = (cars ?? []).filter((c) => slug(c.make, c.model) === modelId || slug(c.make, c.model) === asId);
  if (!units.length) { // "fortuner": the model alone, when only one make has it
    const byModel = (cars ?? []).filter((c) => slug("", c.model) === asId);
    if (new Set(byModel.map((c) => slug(c.make, c.model))).size === 1) units = byModel;
  }
  if (!units.length) return no(input.source === "whatsapp" ? `Unknown car "${modelId}". Use a modelId exactly as search_cars returns it (e.g. toyota-fortuner).` : "This car is no longer available.");
  const busy = await busyIds(start.toISOString(), end.toISOString());
  const car = units.find((c) => !busy.has(c.id));
  if (!car) return no("This car is booked for those dates. Please pick other dates.", 409);

  const unit = Number(period === "daily" ? car.daily_price : period === "weekly" ? car.weekly_price : car.monthly_price);
  const { data: offer } = await db.from("offers").select("discount_pct").eq("tenant_id", tenantId).eq("kind", "car")
    .eq("is_active", true).ilike("title", `${car.make} ${car.model}`).maybeSingle();
  const off = offer?.discount_pct ?? 0;
  const base = Math.round(unit * n * (1 - off / 100));
  // prices include VAT; each row carries its own VAT rate (see priceWithVat)
  const price = priceWithVat(base, ex, { base, period: period as Period, qty: n });
  const lines = [
    { description: `${car.make} ${car.model} · ${n} ${period}${off ? ` (−${off}%)` : ""}`, amount: base },
    ...ex.map((id) => ({ description: EXTRA_LABELS[id], amount: extraCost(id, { base, period: period as Period, qty: n }) })),
  ];
  return {
    ok: true, modelId: slug(car.make, car.model), car: { id: car.id, make: car.make, model: car.model }, period: period as Period, qty: n, days,
    start: start.toISOString(), end: end.toISOString(), extras: ex, unit, discountPct: off, base, vat: price.vat, total: price.total, lines,
  };
}

/** Creates a reservation and its invoice for a signed-in (app) or WhatsApp-verified customer. The caller has the terms accepted. */
export async function createBooking(me: Customer, input: BookingInput) {
  // The app already asks for the documents first; this keeps the rule even if someone calls the API directly.
  // A customer without a lead cannot upload documents (customer_documents.lead_id is required), so this is a set-up problem, not "no documents".
  if (!me.lead_id) return no("Your account is not fully set up. Please contact support.", 409);
  if (!me.email?.trim()) return no("Please add your email in your profile first.", 409);
  const db = admin();
  const { data: docRows, error: docErr } = await db.from("customer_documents").select("document_type,verification_status")
    .eq("lead_id", me.lead_id).eq("tenant_id", me.tenant_id);
  if (docErr) return no(docErr.message, 500);
  if (missingDocuments((docRows ?? []).map((d) => ({ type: d.document_type, status: d.verification_status }))).length)
    return no("Please upload your Emirates ID or passport and your driving licence first (Profile > Documents).", 403);

  const q = await quoteBooking(me.tenant_id, input);
  if (!q.ok) return q;
  // Customers on "pay at month end" are confirmed now and pay later (the invoice stays open until it is collected).
  const payLater = !!me.pay_monthly;
  const place = (s?: string) => String(s ?? "").trim().slice(0, 200) || "Drivex, Dubai";

  const { data: r, error } = await db.from("reservations").insert({
    tenant_id: me.tenant_id, vehicle_id: q.car.id, lead_id: me.lead_id, customer_id: me.id, source: input.source ?? "app",
    terms_accepted_at: new Date().toISOString(), terms_version: TERMS_VERSION,
    status: payLater ? "confirmed" : "pending", reservation_type: "booking", start_datetime: q.start, end_datetime: q.end,
    pickup_location: place(input.pickupLocation), return_location: place(input.returnLocation), customer_name_snapshot: me.full_name,
    customer_phone_snapshot: me.phone, rental_period: q.period, extras: q.extras, total_amount: q.total,
    price_note: `${q.qty} × ${q.period} @ ${q.unit}${q.discountPct ? ` −${q.discountPct}%` : ""} + extras ${q.total - q.base} (VAT ${q.vat} included)`,
  }).select("id").single();
  if (error) return no(error.message, 500);

  const { data: inv, error: invErr } = await db.from("invoices").insert({
    tenant_id: me.tenant_id, customer_id: me.id, reservation_id: r.id, amount: q.total, due_date: uaeToday(), // a booking is paid at once
    description: `Rental ${q.car.make} ${q.car.model} (${q.qty} ${q.period})`,
  }).select("id,number").single();
  if (invErr) return no(invErr.message, 500);
  // One row per charge, each with its own VAT rate (see EXTRA_LINE). The rows add up to the total.
  const input0 = { base: q.base, period: q.period, qty: q.qty };
  const rows = [
    { description: `${q.car.make} ${q.car.model} · ${q.qty} ${q.period}`, category: "rental", amount: q.base, discount: q.unit * q.qty - q.base, vat_rate: 0.05 },
    ...q.extras.map((id) => ({ description: EXTRA_LABELS[id], category: EXTRA_LINE[id].category, amount: extraCost(id, input0), discount: 0, vat_rate: EXTRA_LINE[id].vatRate })),
  ].map((row, sort) => ({ ...row, sort, tenant_id: me.tenant_id, invoice_id: inv!.id }));
  const { error: itemErr } = await db.from("invoice_items").insert(rows);
  if (itemErr) return no(itemErr.message, 500);
  return { ok: true as const, reservationId: r.id as string, invoiceId: inv!.id as string, invoiceNumber: inv!.number as string, total: q.total, payLater, quote: q };
}
