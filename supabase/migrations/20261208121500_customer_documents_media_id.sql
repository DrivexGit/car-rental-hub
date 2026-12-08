-- The WhatsApp assistant's in-memory "already saved" guard (conversation_states) only protects a single
-- function run: two near-simultaneous webhook calls for the same lead (a Meta retry, or two messages in
-- one batch) can both read the state before either writes it back, so the same photo gets saved twice as
-- two separate customer_documents rows. Store the WhatsApp media id and let the database itself reject a
-- second insert for the same (lead, media), instead of only trusting the in-memory check.

ALTER TABLE public.customer_documents ADD COLUMN IF NOT EXISTS wa_media_id text;
CREATE UNIQUE INDEX IF NOT EXISTS customer_documents_lead_wa_media_id
  ON public.customer_documents (lead_id, wa_media_id) WHERE wa_media_id IS NOT NULL;
