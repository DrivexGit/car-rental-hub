import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Trash2 } from "lucide-react";
import { motion } from "framer-motion";
import { useStore } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import { LangSelect } from "@/components/LangSelect";
import { COMPANY } from "@/config";
import { LEGAL, type DocId } from "@/content/legal";
import { BackBar, Button, Logo, Screen, Sheet } from "@/components/ui";
import { api } from "@/lib/supabase";

// Terms, privacy policy and account deletion. They are public (no sign-in needed) so they can be linked from the app stores and the website.

const LINKS: { id: DocId; to: string; label: string }[] = [
  { id: "terms", to: "/terms", label: "Terms & conditions" },
  { id: "privacy", to: "/privacy", label: "Privacy policy" },
  { id: "delete", to: "/delete-account", label: "Delete my account" },
];

/** Signed-in users get the normal app page; visitors get a plain page with the logo and the same links. */
function Frame({ title, children }: { title: string; children: ReactNode }) {
  const { user } = useStore();
  const { t, lang } = useI18n();
  if (user) return <Screen tabs={false}><BackBar title={title} />{children}</Screen>;
  return (
    <div className="min-h-full bg-bg">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-5 py-5">
        <Link to="/" aria-label="Drivex"><Logo className="text-[28px]" /></Link>
        <div className="flex items-center gap-3">
          <LangSelect />
          <Link to="/" className="text-sm font-semibold text-brand">{t("Back to the app")}</Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 pb-16">
        <h1 className="mb-4 font-display text-3xl font-extrabold tracking-tight">{title}</h1>
        {children}
      </main>
      <footer className="border-t border-line py-6 text-center text-sm text-ink-muted">
        <nav className="flex flex-wrap justify-center gap-x-6 gap-y-2" aria-label="Legal">
          {LINKS.map((l) => <Link key={l.id} to={l.to} className="hover:text-ink hover:underline">{t(l.label)}</Link>)}
        </nav>
        <p className="mt-3">© {new Date().getFullYear()} {COMPANY.name}</p>
      </footer>
    </div>
  );
}

function DocBody({ id }: { id: DocId }) {
  const { lang } = useI18n();
  const doc = LEGAL[id][lang] ?? LEGAL[id].en;
  return (
    <motion.article initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="space-y-6 text-[15px] leading-relaxed">
      <p className="text-sm text-ink-faint">{doc.updated}</p>
      <p>{doc.intro}</p>
      {doc.sections.map((s) => (
        <section key={s.h}>
          <h2 className="mb-2 text-lg font-semibold">{s.h}</h2>
          <div className="space-y-2 text-ink-muted">
            {s.p.map((line) => line.startsWith("• ")
              ? <p key={line} className="flex gap-2"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" /><span>{line.slice(2)}</span></p>
              : <p key={line}>{line}</p>)}
          </div>
        </section>
      ))}
    </motion.article>
  );
}

function Page({ id, children }: { id: DocId; children?: ReactNode }) {
  const { lang } = useI18n();
  return <Frame title={(LEGAL[id][lang] ?? LEGAL[id].en).title}><DocBody id={id} />{children}</Frame>;
}

export const Terms = () => <Page id="terms" />;
export const Privacy = () => <Page id="privacy" />;

export function DeleteAccount() {
  const { t } = useI18n();
  const { user, signOut } = useStore();
  const [sure, setSure] = useState(false);
  const [asking, setAsking] = useState(false); // second confirmation
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const start = () => { if (!sure) { setError(t("Please confirm that you understand.")); return; } setError(""); setAsking(true); };
  const remove = async () => {
    setBusy(true); setError("");
    try { await api("auth", { action: "delete" }); setAsking(false); await signOut(); }
    catch (e) { setError((e as Error).message); setBusy(false); setAsking(false); }
  };

  return (
    <Page id="delete">
      {user ? (
        <div className="mt-8 space-y-3 rounded-card border border-line bg-white p-5 shadow-card">
          <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 accent-[rgb(var(--brand))]" checked={sure} onChange={(e) => setSure(e.target.checked)} />{t("I understand that deleting my account is permanent.")}</label>
          {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
          <Button size="lg" variant="danger" className="w-full" onClick={start}><Trash2 className="h-5 w-5" /> {t("Delete my account")}</Button>
        </div>
      ) : (
        <p className="mt-8 rounded-card border border-line bg-white p-5 text-sm shadow-card">{t("Sign in to the app with your mobile number, then open this page to delete your account.")}</p>
      )}
      <Sheet open={asking} onClose={() => !busy && setAsking(false)} title={t("Delete my account?")}>
        <p className="text-sm text-ink-muted">{t("Your account will be closed now and you will not be able to sign in with it again.")}</p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <Button size="lg" variant="danger" disabled={busy} onClick={remove}>{busy ? t("Deleting…") : t("Yes, delete my account")}</Button>
          <Button size="lg" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>{t("Keep my account")}</Button>
        </div>
      </Sheet>
    </Page>
  );
}
