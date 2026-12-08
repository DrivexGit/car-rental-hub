-- Staff could not notify a customer (approving/rejecting a document, or any future staff-initiated
-- customer notification): there was no INSERT policy for audience = 'customer' rows, only for 'staff'.
-- The admin panel's Documents page (src/pages/Documents.tsx) hit this directly: "new row violates
-- row-level security policy for table notifications" when a staff member clicked Approve or Reject.

CREATE POLICY "Staff notifies a customer" ON public.notifications FOR INSERT TO authenticated
  WITH CHECK (audience = 'customer' AND tenant_id = get_user_tenant_id());
