import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DatePicker } from '@/components/ui/date-picker';
import { Pencil } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { aed, fdate } from '@/lib/format';

const initials = (name?: string) => (name || '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const Face = ({ c, className }: { c: any; className?: string }) => (
  <Avatar className={className}><AvatarImage src={c.avatar_url ?? undefined} alt="" className="object-cover" /><AvatarFallback>{initials(c.full_name)}</AvatarFallback></Avatar>
);

export default function Customers() {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null); // the customer list or the shared-phone list could not be read
  const [q, setQ] = useState('');
  const [archived, setArchived] = useState(false); // customers who deleted their account in the app (deleted_at set)
  const [dupes, setDupes] = useState<Set<string>>(new Set()); // customers with unresolved same-phone people from CRS
  const [params, setParams] = useSearchParams();
  const openId = params.get('id');

  useEffect(() => {
    setLoading(true);
    Promise.all([
      supabase.from('customers' as any).select('*, reservations(id, status, total_amount), invoices(amount, status)').order('created_at', { ascending: false }),
      supabase.from('customer_duplicates' as any).select('customer_id').is('resolved_at', null),
    ]).then(([c, d]) => {
      setLoadError(c.error?.message ?? d.error?.message ?? null);
      if (!c.error) setRows((c.data as any) || []);
      if (!d.error) setDupes(new Set(((d.data as any[]) || []).map((x) => x.customer_id)));
      setLoading(false);
    });
  }, [openId]);

  const filtered = rows.filter((r) => !!r.deleted_at === archived).filter((r) => !q || `${r.full_name} ${r.name_ar ?? ''} ${r.phone} ${r.email ?? ''} ${r.customer_no ?? ''} ${r.id_number ?? ''} ${r.license_number ?? ''}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div>
      <h1 className="mb-4 text-2xl font-semibold">App customers</h1>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Tabs value={archived ? 'archived' : 'active'} onValueChange={(v) => setArchived(v === 'archived')}>
          <TabsList><TabsTrigger value="active">Active</TabsTrigger><TabsTrigger value="archived">Archived ({rows.filter((r) => r.deleted_at).length})</TabsTrigger></TabsList>
        </Tabs>
        <Input placeholder="Search customers…" aria-label="Search customers" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
      </div>
      <Table>
        <TableHeader><TableRow><TableHead>No.</TableHead><TableHead>Name</TableHead><TableHead>Phone</TableHead><TableHead>{archived ? 'Deleted' : 'Joined'}</TableHead><TableHead className="text-right">Bookings</TableHead><TableHead className="text-right">Spent</TableHead><TableHead className="text-right">Unpaid</TableHead></TableRow></TableHeader>
        <TableBody>
          {filtered.map((r) => {
            const paid = (r.invoices || []).filter((i: any) => i.status === 'paid').reduce((a: number, i: any) => a + Number(i.amount), 0);
            const unpaid = (r.invoices || []).filter((i: any) => i.status === 'pending').reduce((a: number, i: any) => a + Number(i.amount), 0);
            return (
              <TableRow key={r.id} className="cursor-pointer" tabIndex={0} onClick={() => setParams({ id: r.id })}
                onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) setParams({ id: r.id }); }}>
                <TableCell className="font-mono text-xs text-muted-foreground">{r.customer_no ?? '—'}</TableCell>
                <TableCell className="font-medium">
                  <div className="flex items-center gap-3">
                    <Face c={r} className="h-9 w-9" />
                    <div>{r.full_name}{r.account_type === 'business' && <Badge variant="secondary" className="ml-2">Business</Badge>}{dupes.has(r.id) && <Badge variant="outline" title="Another person from the old system used this phone number. Open the customer to review." className="ml-2 border-amber-300 text-amber-700">Shared phone</Badge>}<div className="text-xs text-muted-foreground">{r.email}</div></div>
                  </div>
                </TableCell>
                <TableCell className="text-sm" dir="ltr">{r.phone}</TableCell>
                <TableCell className="text-xs">{fdate(archived ? r.deleted_at : r.created_at)}</TableCell>
                <TableCell className="text-right">{(r.reservations || []).length}</TableCell>
                <TableCell className="text-right">{aed(paid)}</TableCell>
                <TableCell className="text-right">{unpaid ? <span className="font-medium text-amber-700">{aed(unpaid)}</span> : '—'}</TableCell>
              </TableRow>
            );
          })}
          {loading && <TableRow><TableCell colSpan={7} className="py-10 text-center text-muted-foreground">Loading customers…</TableCell></TableRow>}
          {!loading && loadError && <TableRow><TableCell colSpan={7} className="py-10 text-center text-destructive">Could not load customers: {loadError}</TableCell></TableRow>}
          {!loading && !loadError && !filtered.length && <TableRow><TableCell colSpan={7} className="py-10 text-center text-muted-foreground">{q ? 'No customers match your search' : archived ? 'No deleted accounts' : 'No app customers yet'}</TableCell></TableRow>}
        </TableBody>
      </Table>
      <Sheet open={!!openId} onOpenChange={(o) => !o && setParams({})}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">{openId && <CustomerDetail id={openId} />}</SheetContent>
      </Sheet>
    </div>
  );
}

/** When on, the customer's bookings are confirmed without paying at checkout (the app skips the payment step). */
function PayMonthly({ c, onSaved }: { c: any; onSaved: (v: boolean) => void }) {
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  const change = async (v: boolean) => {
    setSaving(true);
    const { error } = await supabase.from('customers' as any).update({ pay_monthly: v }).eq('id', c.id);
    setSaving(false);
    if (error) { toast({ title: 'Could not save', description: error.message, variant: 'destructive' }); return; }
    onSaved(v);
  };
  return (
    <div className="flex items-center justify-between gap-4 rounded-md border p-3 text-sm">
      <div>
        <p className="font-medium">Pay at month end</p>
        <p className="text-xs text-muted-foreground">Bookings are confirmed without paying at checkout. The invoices are collected at month end.</p>
      </div>
      <Switch checked={!!c.pay_monthly} disabled={saving} onCheckedChange={change} aria-label="Pay at month end" />
    </div>
  );
}

function CustomerDetail({ id }: { id: string }) {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setD(null); setErr(null);
    Promise.all([
      supabase.from('customers' as any).select('*').eq('id', id).single(),
      supabase.from('reservations').select('*, vehicles(make, model, plate_number)').eq('customer_id' as any, id).order('start_datetime', { ascending: false }),
      supabase.from('invoices' as any).select('*').eq('customer_id', id).order('issued_at', { ascending: false }),
      supabase.from('fines' as any).select('*').eq('customer_id', id).order('occurred_at', { ascending: false }),
      supabase.from('customer_duplicates' as any).select('*').eq('customer_id', id).order('crs_added_at', { ascending: false }),
    ]).then(async ([c, r, i, f, dup]) => {
      const cust: any = c.data;
      const bad = c.error ?? dup.error ?? r.error ?? i.error ?? f.error;
      if (bad || !cust) { setErr(bad?.message ?? 'Customer not found'); return; }
      const docs = cust?.lead_id ? (await supabase.from('customer_documents').select('*').eq('lead_id', cust.lead_id)).data : [];
      setD({ c: cust, r: r.data || [], i: i.data || [], f: f.data || [], dup: dup.data || [], docs: docs || [] });
    });
  }, [id]);
  if (err) return <p className="text-destructive" role="alert">Could not load this customer: {err}</p>;
  if (!d?.c) return <p className="text-muted-foreground">Loading…</p>;
  return (
    <div className="space-y-6">
      <SheetHeader><SheetTitle className="flex items-center gap-3"><Face c={d.c} className="h-14 w-14" /><span>{d.c.full_name}{d.c.name_ar && <span className="block text-sm font-normal text-muted-foreground" dir="rtl">{d.c.name_ar}</span>}</span>{d.c.deleted_at && <Badge variant="outline" className="text-red-700">Account deleted {fdate(d.c.deleted_at)}</Badge>}</SheetTitle></SheetHeader>
      {!!d.dup.length && <Duplicates rows={d.dup} onChange={(dup) => setD({ ...d, dup })} />}
      <div className="grid grid-cols-2 gap-3 text-sm">
        <Info label="Phone" value={<a dir="ltr" className="underline" href={`tel:${d.c.phone}`}>{d.c.phone}</a>} />
        <Info label="Email" value={d.c.email || '—'} />
        <Info label="Joined" value={fdate(d.c.created_at)} />
        <Info label="WhatsApp" value={<a className="underline" target="_blank" rel="noreferrer" href={`https://wa.me/${d.c.phone.replace(/\D/g, '')}`}>Open chat</a>} />
      </div>
      <Profile c={d.c} canEdit={!d.c.deleted_at} onSaved={(c) => setD({ ...d, c: { ...d.c, ...c } })} />
      <PayMonthly c={d.c} onSaved={(v) => setD({ ...d, c: { ...d.c, pay_monthly: v } })} />
      <Section title={`Bookings (${d.r.length})`}>
        {d.r.map((r: any) => (
          <a key={r.id} href={`/reservations?id=${r.id}`} className="flex items-center justify-between rounded-md border p-3 text-sm hover:bg-muted/40">
            <span>{r.vehicles?.make} {r.vehicles?.model} · {r.vehicles?.plate_number}<span className="block text-xs text-muted-foreground">{fdate(r.start_datetime)} → {fdate(r.end_datetime)}</span></span>
            <span className="text-right"><Badge variant="outline">{r.status}</Badge><span className="block text-xs">{aed(r.total_amount)}</span></span>
          </a>
        ))}
      </Section>
      <Section title={`Invoices (${d.i.length})`}>
        {d.i.map((i: any) => (
          <div key={i.id} className="flex justify-between rounded-md border p-3 text-sm">
            <span>{i.number}<span className="block text-xs text-muted-foreground">{i.description}</span></span>
            <span className="text-right">{aed(i.amount)}<span className={`block text-xs ${i.status === 'pending' ? 'text-amber-700' : 'text-muted-foreground'}`}>{i.status === 'pending' ? 'unpaid' : i.status}</span></span>
          </div>
        ))}
      </Section>
      <Section title={`Fines & Salik (${d.f.length})`}>
        {d.f.map((f: any) => <div key={f.id} className="flex justify-between rounded-md border p-3 text-sm"><span>{f.type === 'salik' ? 'Salik' : 'Fine'} · {f.location}<span className="block text-xs text-muted-foreground">{fdate(f.occurred_at)}</span></span><span>{aed(f.amount)}</span></div>)}
      </Section>
      <Section title={`Documents (${d.docs.length})`}>
        {d.docs.map((x: any) => <div key={x.id} className="flex justify-between rounded-md border p-3 text-sm"><span>{x.document_type.replace('_', ' ')}<span className="block text-xs text-muted-foreground">{x.file_name}</span></span><Badge variant="outline">{x.verification_status}</Badge></div>)}
        {!!d.docs.length && <a href="/documents" className="text-xs underline">Review in Documents</a>}
      </Section>
    </div>
  );
}

/** Other people who used this mobile number in the old system (CRS); the account went to the newest one. */
function Duplicates({ rows, onChange }: { rows: any[]; onChange: (rows: any[]) => void }) {
  const { toast } = useToast();
  const resolve = async (x: any) => {
    const resolved_at = new Date().toISOString();
    const { error } = await supabase.from('customer_duplicates' as any).update({ resolved_at }).eq('id', x.id);
    if (error) { toast({ title: 'Could not save', description: error.message, variant: 'destructive' }); return; }
    onChange(rows.map((y) => (y.id === x.id ? { ...y, resolved_at } : y)));
  };
  return (
    <Section title={`Same phone in old system (${rows.filter((x) => !x.resolved_at).length})`}>
      <p className="-mt-1 text-xs text-muted-foreground">Other people who used this number in the old system. Mark resolved once you have checked them; nothing is deleted.</p>
      {rows.map((x) => (
        <div key={x.id} className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
          <span>{x.full_name}{x.customer_no != null && <span className="ml-2 font-mono text-xs text-muted-foreground">#{x.customer_no}</span>}
            <span className="block text-xs text-muted-foreground">ID {x.id_number || '—'} · Licence {x.license_number || '—'} · Added {fdate(x.crs_added_at)}</span></span>
          {x.resolved_at ? <Badge variant="outline">Resolved {fdate(x.resolved_at)}</Badge> : <Button size="sm" variant="outline" onClick={() => resolve(x)}>Mark resolved</Button>}
        </div>
      ))}
    </Section>
  );
}

type ProfileForm = { customer_no: string; nationality: string; name_ar: string; gender: string; date_of_birth: string; account_type: string; id_number: string; license_number: string; license_expiry: string; license_issued_by: string; trn: string; other_phones: string };
const toForm = (c: any): ProfileForm => ({
  customer_no: c.customer_no != null ? String(c.customer_no) : '', nationality: c.nationality ?? '', name_ar: c.name_ar ?? '', gender: c.gender ?? '',
  date_of_birth: c.date_of_birth ?? '', account_type: c.account_type ?? 'individual', id_number: c.id_number ?? '', license_number: c.license_number ?? '',
  license_expiry: c.license_expiry ?? '', license_issued_by: c.license_issued_by ?? '', trn: c.trn ?? '', other_phones: (c.other_phones ?? []).join(', '),
});

/** Personal details, ID and driving licence (many came from the old rental system); staff can correct them here. */
function Profile({ c, canEdit, onSaved }: { c: any; canEdit: boolean; onSaved: (c: any) => void }) {
  const [f, setF] = useState<ProfileForm | null>(null);
  const [noError, setNoError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  const set = (p: Partial<ProfileForm>) => setF((x) => (x ? { ...x, ...p } : x));
  const expired = c.license_expiry && c.license_expiry < new Date().toISOString().slice(0, 10);
  const save = async () => {
    if (!f) return;
    const no = f.customer_no.trim();
    if (no && !/^\d+$/.test(no)) { setNoError('Digits only, or leave empty'); return; }
    setNoError(null);
    const t = (v: string) => v.trim() || null;
    const row = {
      customer_no: no ? Number(no) : null, nationality: t(f.nationality), name_ar: t(f.name_ar), gender: f.gender || null, date_of_birth: f.date_of_birth || null,
      account_type: f.account_type, id_number: t(f.id_number), license_number: t(f.license_number), license_expiry: f.license_expiry || null,
      license_issued_by: t(f.license_issued_by), trn: t(f.trn), other_phones: f.other_phones.split(',').map((x) => x.trim()).filter(Boolean),
    };
    setSaving(true);
    const { error } = await supabase.from('customers' as any).update(row).eq('id', c.id);
    setSaving(false);
    if (error) { toast({ title: 'Could not save', description: error.code === '23505' ? 'Another customer already has this number.' : error.message, variant: 'destructive' });
      if (error.code === '23505') setNoError('Another customer already has this number'); return; }
    toast({ title: 'Details saved' }); onSaved(row); setF(null);
  };
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold">Details</h3>
        {canEdit && <Button size="sm" variant="ghost" onClick={() => { setNoError(null); setF(toForm(c)); }}><Pencil className="mr-2 h-3.5 w-3.5" />Edit</Button>}
      </div>
      <div className="grid grid-cols-2 gap-3 text-sm">
        <Info label="Customer no." value={<span dir="ltr">{c.customer_no ?? '—'}</span>} />
        <Info label="Account" value={c.account_type === 'business' ? 'Business' : 'Individual'} />
        <Info label="Nationality" value={c.nationality || '—'} />
        <Info label="Gender" value={c.gender ? c.gender[0].toUpperCase() + c.gender.slice(1) : '—'} />
        <Info label="Date of birth" value={fdate(c.date_of_birth)} />
        <Info label="ID number" value={c.id_number || '—'} />
        <Info label="Driving licence" value={c.license_number ? `${c.license_number}${c.license_issued_by ? ` · ${c.license_issued_by}` : ''}` : '—'} />
        <Info label="Licence expiry" value={<span className={expired ? 'text-destructive' : undefined}>{fdate(c.license_expiry)}{expired ? ' (expired)' : ''}</span>} />
        {c.trn && <Info label="TRN" value={c.trn} />}
        {!!c.other_phones?.length && <Info label="Other phones" value={c.other_phones.join(', ')} />}
      </div>
      <Dialog open={!!f} onOpenChange={(o) => !o && setF(null)}>
        <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
          <DialogHeader><DialogTitle>Edit details</DialogTitle></DialogHeader>
          {f && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div><Label htmlFor="cf-no">Customer no.</Label><Input id="cf-no" dir="ltr" inputMode="numeric" value={f.customer_no} aria-invalid={!!noError} aria-describedby={noError ? 'cf-no-err' : undefined} onChange={(e) => { setNoError(null); set({ customer_no: e.target.value }); }} />
                  {noError && <p id="cf-no-err" className="mt-1 text-xs text-destructive" role="alert">{noError}</p>}</div>
                <div><Label htmlFor="cf-account">Account</Label>
                  <Select value={f.account_type} onValueChange={(v) => set({ account_type: v })}>
                    <SelectTrigger id="cf-account"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="individual">Individual</SelectItem><SelectItem value="business">Business</SelectItem></SelectContent>
                  </Select>
                </div>
              </div>
              <div><Label htmlFor="cf-name-ar">Name in Arabic</Label><Input id="cf-name-ar" dir="auto" value={f.name_ar} onChange={(e) => set({ name_ar: e.target.value })} /></div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div><Label htmlFor="cf-nat">Nationality</Label><Input id="cf-nat" value={f.nationality} onChange={(e) => set({ nationality: e.target.value })} /></div>
                <div><Label htmlFor="cf-gender">Gender</Label>
                  <Select value={f.gender || 'none'} onValueChange={(v) => set({ gender: v === 'none' ? '' : v })}>
                    <SelectTrigger id="cf-gender"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">—</SelectItem><SelectItem value="male">Male</SelectItem><SelectItem value="female">Female</SelectItem></SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div><Label htmlFor="cf-dob">Date of birth</Label><DatePicker id="cf-dob" aria-label="Date of birth" value={f.date_of_birth} onChange={(v) => set({ date_of_birth: v })} fromYear={1930} toYear={new Date().getFullYear()} defaultMonth={new Date(1990, 0)} /></div>
                <div><Label htmlFor="cf-id">ID number</Label><Input id="cf-id" value={f.id_number} onChange={(e) => set({ id_number: e.target.value })} /></div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div><Label htmlFor="cf-lic">Licence number</Label><Input id="cf-lic" value={f.license_number} onChange={(e) => set({ license_number: e.target.value })} /></div>
                <div><Label htmlFor="cf-issued">Issued by</Label><Input id="cf-issued" placeholder="e.g. UAE" value={f.license_issued_by} onChange={(e) => set({ license_issued_by: e.target.value })} /></div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div><Label htmlFor="cf-exp">Licence expiry</Label><DatePicker id="cf-exp" aria-label="Licence expiry" value={f.license_expiry} onChange={(v) => set({ license_expiry: v })} fromYear={new Date().getFullYear() - 10} toYear={new Date().getFullYear() + 15} /></div>
                {f.account_type === 'business' && <div><Label htmlFor="cf-trn">TRN</Label><Input id="cf-trn" dir="ltr" value={f.trn} onChange={(e) => set({ trn: e.target.value })} /></div>}
              </div>
              <div><Label htmlFor="cf-phones">Other phones</Label><Input id="cf-phones" dir="ltr" placeholder="Separate with commas" value={f.other_phones} onChange={(e) => set({ other_phones: e.target.value })} /></div>
            </div>
          )}
          <DialogFooter className="sticky bottom-0 -mx-6 -mb-6 gap-2 border-t bg-background px-6 py-3"><Button variant="outline" onClick={() => setF(null)} disabled={saving}>Cancel</Button><Button onClick={save} disabled={saving}>Save</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const Info = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="rounded-md bg-muted/40 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="font-medium">{value}</p></div>
);
const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div><h3 className="mb-2 text-sm font-semibold">{title}</h3><div className="space-y-2">{children}</div></div>
);
