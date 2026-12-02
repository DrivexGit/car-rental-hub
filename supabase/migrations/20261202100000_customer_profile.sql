-- Runs after 20261201100000_customer_archive; safe to run more than once. Its own trigger sits beside customers_guard
-- (customers_guard covers phone/tenant/lead/pay_monthly/deleted_at, this one the CRS details), so the two do not overlap.
-- Customer profile details kept by the old rental system (CRS): Arabic name, gender, date of birth, ID and driving
-- licence, business accounts. Filled by scripts/import-customers.mjs and edited by staff in the panel (App customers).
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS name_ar text,
  ADD COLUMN IF NOT EXISTS gender text CHECK (gender IN ('male', 'female')),
  ADD COLUMN IF NOT EXISTS date_of_birth date,
  ADD COLUMN IF NOT EXISTS id_number text,
  ADD COLUMN IF NOT EXISTS license_number text,
  ADD COLUMN IF NOT EXISTS license_expiry date,
  ADD COLUMN IF NOT EXISTS license_issued_by text,
  ADD COLUMN IF NOT EXISTS account_type text NOT NULL DEFAULT 'individual' CHECK (account_type IN ('individual', 'business')),
  ADD COLUMN IF NOT EXISTS trn text,
  ADD COLUMN IF NOT EXISTS other_phones text[] NOT NULL DEFAULT '{}';

-- A customer may still update their own row (name, email, alerts, photo), but only staff change these details.
CREATE OR REPLACE FUNCTION public.customers_staff_fields_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() = OLD.id AND NOT is_active_staff() AND (
       NEW.name_ar IS DISTINCT FROM OLD.name_ar OR NEW.gender IS DISTINCT FROM OLD.gender
    OR NEW.date_of_birth IS DISTINCT FROM OLD.date_of_birth OR NEW.id_number IS DISTINCT FROM OLD.id_number
    OR NEW.license_number IS DISTINCT FROM OLD.license_number OR NEW.license_expiry IS DISTINCT FROM OLD.license_expiry
    OR NEW.license_issued_by IS DISTINCT FROM OLD.license_issued_by OR NEW.account_type IS DISTINCT FROM OLD.account_type
    OR NEW.trn IS DISTINCT FROM OLD.trn OR NEW.other_phones IS DISTINCT FROM OLD.other_phones
    OR NEW.customer_no IS DISTINCT FROM OLD.customer_no) THEN
    RAISE EXCEPTION 'Only staff can change these details';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS customers_staff_fields_guard ON public.customers;
CREATE TRIGGER customers_staff_fields_guard BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.customers_staff_fields_guard();

-- People of the old system who shared a mobile number with someone else. The app has one account per number (the
-- newest person in CRS keeps it); the others are kept here so staff can sort them out from the customer's page.
CREATE TABLE IF NOT EXISTS public.customer_duplicates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  phone text NOT NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_no bigint,
  full_name text, name_ar text, email text, nationality text, gender text, date_of_birth date,
  id_number text, license_number text, license_expiry date, license_issued_by text, account_type text, trn text,
  other_phones text[] NOT NULL DEFAULT '{}',
  crs_added_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_duplicates_tenant_phone_idx ON public.customer_duplicates (tenant_id, phone);
CREATE INDEX IF NOT EXISTS customer_duplicates_customer_idx ON public.customer_duplicates (customer_id);
ALTER TABLE public.customer_duplicates ENABLE ROW LEVEL SECURITY;
-- The import re-run must not store a person twice (NULLS NOT DISTINCT: a row without a CRS number counts too; Postgres 15+).
CREATE UNIQUE INDEX IF NOT EXISTS customer_duplicates_person_uniq ON public.customer_duplicates (tenant_id, phone, customer_no) NULLS NOT DISTINCT;
-- Staff see and change only their own tenant's rows.
DROP POLICY IF EXISTS "Staff can read customer_duplicates" ON public.customer_duplicates;
DROP POLICY IF EXISTS "Staff can insert customer_duplicates" ON public.customer_duplicates;
DROP POLICY IF EXISTS "Staff can update customer_duplicates" ON public.customer_duplicates;
DROP POLICY IF EXISTS "Staff can delete customer_duplicates" ON public.customer_duplicates;
CREATE POLICY "Staff can read customer_duplicates" ON public.customer_duplicates FOR SELECT TO authenticated
  USING (public.is_active_staff() AND tenant_id = get_user_tenant_id());
CREATE POLICY "Staff can insert customer_duplicates" ON public.customer_duplicates FOR INSERT TO authenticated
  WITH CHECK (public.is_active_staff() AND tenant_id = get_user_tenant_id());
CREATE POLICY "Staff can update customer_duplicates" ON public.customer_duplicates FOR UPDATE TO authenticated
  USING (public.is_active_staff() AND tenant_id = get_user_tenant_id()) WITH CHECK (public.is_active_staff() AND tenant_id = get_user_tenant_id());
CREATE POLICY "Staff can delete customer_duplicates" ON public.customer_duplicates FOR DELETE TO authenticated
  USING (public.is_active_staff() AND tenant_id = get_user_tenant_id());
