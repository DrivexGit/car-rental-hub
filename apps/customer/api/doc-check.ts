import { fail, getCustomer, json } from "./_lib.js";
import { checkDocument } from "./_doc-check.js";

// AI check of an uploaded document; the logic lives in _doc-check.ts (shared with the WhatsApp assistant).
export async function POST(req: Request) {
  const me = await getCustomer(req);
  if (!me) return fail("Please sign in again.", 401);
  const { documentId } = await req.json().catch(() => ({}));
  if (typeof documentId !== "string") return fail("Missing document.");
  const r = await checkDocument(me, documentId);
  if (r.error) return fail(r.error, r.code ?? 500);
  return json(r);
}
