-- In-app account deletion = archive. Nothing is erased: the customers row, bookings, invoices and documents stay,
-- the row is marked deleted_at and the auth user is renamed + banned by api/auth.ts (action "delete").
-- The same phone can then sign up again as a fresh customer, so the phone is unique only among live rows.
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_tenant_id_phone_key;
CREATE UNIQUE INDEX IF NOT EXISTS customers_tenant_phone_live_key ON public.customers (tenant_id, phone) WHERE deleted_at IS NULL;

-- A customer may not archive or un-archive themselves through PostgREST; only the server (service role) or staff.
CREATE OR REPLACE FUNCTION public.customers_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF auth.uid() = OLD.id AND NOT public.is_active_staff()
     AND (NEW.phone <> OLD.phone OR NEW.tenant_id <> OLD.tenant_id OR NEW.lead_id IS DISTINCT FROM OLD.lead_id
          OR NEW.pay_monthly IS DISTINCT FROM OLD.pay_monthly OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at) THEN
    RAISE EXCEPTION 'not allowed';
  END IF;
  RETURN NEW;
END $$;
