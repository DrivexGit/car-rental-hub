import { fail, getCustomer, json } from "./_lib.js";
import { checkBookingInput, createBooking } from "./_booking.js";

// Creates a pending reservation + invoice. Price, discount and the actual car are decided in _booking.ts, never by the client.
export async function POST(req: Request) {
  const me = await getCustomer(req);
  if (!me) return fail("Please sign in again.", 401);
  const { modelId, period, qty, pickup, extras = [], terms } = await req.json().catch(() => ({}));
  const input = { modelId, period, qty, pickup, extras, source: "app" as const };
  const v = checkBookingInput(input);
  if (!v.ok) return fail(v.error, v.status);
  if (terms !== true) return fail("Please accept the Terms & Rental rules to book.");
  const r = await createBooking(me, input);
  if (!r.ok) return fail(r.error, r.status);
  return json({ reservationId: r.reservationId, invoiceId: r.invoiceId, total: r.total, payLater: r.payLater });
}
