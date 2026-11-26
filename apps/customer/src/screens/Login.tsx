import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Check, ChevronDown, Loader2 } from "lucide-react";
import { api, supabase } from "@/lib/supabase";
import { Button, Sheet } from "@/components/ui";
import { useI18n } from "@/lib/i18n";
import { formatPhone } from "@/lib/format";

type Step = "phone" | "code" | "name";

// UAE is the default; the rest are where Drivex customers usually come from. `ok` checks the number without the country code.
const COUNTRIES = [
  { code: "971", flag: "🇦🇪", name: "United Arab Emirates", hint: "50 123 4567", ok: /^5\d{8}$/ },
  { code: "98", flag: "🇮🇷", name: "Iran", hint: "912 345 6789", ok: /^9\d{9}$/ },
  { code: "968", flag: "🇴🇲", name: "Oman", hint: "9123 4567", ok: /^\d{8}$/ },
  { code: "966", flag: "🇸🇦", name: "Saudi Arabia", hint: "51 234 5678", ok: /^5\d{8}$/ },
  { code: "974", flag: "🇶🇦", name: "Qatar", hint: "3312 3456", ok: /^\d{8}$/ },
  { code: "973", flag: "🇧🇭", name: "Bahrain", hint: "3612 3456", ok: /^\d{8}$/ },
  { code: "965", flag: "🇰🇼", name: "Kuwait", hint: "500 12345", ok: /^\d{8}$/ },
  { code: "91", flag: "🇮🇳", name: "India", hint: "98765 43210", ok: /^\d{10}$/ },
  { code: "92", flag: "🇵🇰", name: "Pakistan", hint: "301 2345678", ok: /^3\d{9}$/ },
  { code: "44", flag: "🇬🇧", name: "United Kingdom", hint: "7400 123456", ok: /^7\d{9}$/ },
  { code: "7", flag: "🇷🇺", name: "Russia", hint: "912 345 6789", ok: /^9\d{9}$/ },
] as const;

export default function Login() {
  const { t } = useI18n();
  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [timer, setTimer] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [testMode, setTestMode] = useState(false);
  const [country, setCountry] = useState<(typeof COUNTRIES)[number]>(COUNTRIES[0]);
  const [picking, setPicking] = useState(false);
  // Persian/Arabic-Indic digits are converted so a Farsi keyboard still works.
  const asciiPhone = phone.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  const codeHint = t("Use code {code}", { code: "@@" }).split("@@");
  // A pasted "+971…" / "00971…" or a leading 0 is dropped, so only the national number is left.
  // The code is only taken off when the number is long enough to hold it (India's 91 can start a national number).
  const digits = asciiPhone.replace(/\D/g, "").replace(new RegExp(`^00(?=${country.code})`), "");
  const expected = country.hint.replace(/\D/g, "").length;
  const national = (digits.startsWith(country.code) && digits.length >= country.code.length + expected ? digits.slice(country.code.length) : digits).replace(/^0/, "");
  const full = `+${country.code}${national}`;
  const phoneOk = country.ok.test(national);
  // Only warn once the number clearly cannot be right, not while the user is still typing.
  const phoneHint = national && !phoneOk && national.length >= expected ? t("Check the number, e.g. {hint}.", { hint: country.hint }) : "";

  useEffect(() => {
    if (!timer) return;
    const id = setTimeout(() => setTimer(timer - 1), 1000);
    return () => clearTimeout(id);
  }, [timer]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const sendCode = () => run(async () => {
    const r = await api<{ testMode: boolean }>("auth", { action: "send", phone: full });
    setTestMode(r.testMode); setStep("code"); setCode(""); setTimer(45);
  });

  const verify = (c: string, fullName?: string) => run(async () => {
    const r = await api<{ needName?: boolean; access_token?: string; refresh_token?: string }>("auth", { action: "verify", phone: full, code: c, name: fullName });
    if (r.needName) { setStep("name"); return; }
    await supabase.auth.setSession({ access_token: r.access_token!, refresh_token: r.refresh_token! });
  });

  return (
    <main className="relative min-h-full overflow-hidden bg-night text-white">
      {/* Desktop: the photo fills one half of the screen and the form sits in the other. */}
      <img src="/img/login-bg.webp" alt="" className="absolute inset-x-0 top-0 h-[70vh] w-full object-cover object-top lg:inset-y-0 lg:end-auto lg:start-0 lg:h-full lg:w-1/2 lg:object-center" />
      <div className="absolute inset-x-0 top-0 h-[70vh] bg-gradient-to-b from-black/30 via-transparent to-night lg:inset-y-0 lg:end-auto lg:start-0 lg:h-full lg:w-1/2 lg:bg-gradient-to-r lg:from-black/10 lg:to-night rtl:lg:bg-gradient-to-l" />
      <div className="pt-safe pb-safe relative mx-auto flex min-h-[100dvh] max-w-[480px] flex-col px-6 lg:ms-auto lg:me-0 lg:w-1/2 lg:max-w-none lg:px-24">
      <div className="flex h-16 items-center">
        {step !== "phone" ? (
          <button onClick={() => { setError(""); setStep(step === "name" ? "code" : "phone"); }} className="grid h-10 w-10 place-items-center rounded-full border border-white/20 bg-white/10 backdrop-blur" aria-label={t("Back")}>
            <ArrowLeft className="h-5 w-5 rtl:-scale-x-100" />
          </button>
        ) : <img src="/logo.png" alt="Drivex" className="h-8" />}
      </div>
      <div className="flex-1 lg:h-[10vh] lg:flex-none" />

      {step === "phone" && (
        <Panel title={t("Welcome to Drivex")} sub={t("Enter your mobile number to sign in or create your account.")}>
          <label className="mb-2 block text-sm font-medium text-white/70">{t("Mobile number")}</label>
          <div dir="ltr" className="flex h-14 items-center rounded-xl border border-line bg-white px-4 text-ink focus-within:border-brand">
            <button type="button" onClick={() => setPicking(true)} aria-label={t("Country code")}
              className="me-3 flex h-full shrink-0 items-center gap-1 whitespace-nowrap border-e border-line pe-3 font-semibold">
              {country.flag} +{country.code}<ChevronDown className="h-4 w-4 text-ink-faint" />
            </button>
            <input dir="ltr" autoFocus inputMode="tel" placeholder={country.hint} value={phone} onChange={(e) => setPhone(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && phoneOk && sendCode()}
              className="h-full flex-1 bg-transparent text-lg tracking-wide outline-none placeholder:text-ink-faint" />
          </div>
          <Err msg={error || phoneHint} />
          <Button size="lg" className="mt-6" disabled={!phoneOk || busy} onClick={sendCode}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : t("Send code")}</Button>
          <Sheet open={picking} onClose={() => setPicking(false)} title={t("Country code")}>
            <ul className="text-ink">
              {COUNTRIES.map((c) => (
                <li key={c.code}>
                  <button type="button" onClick={() => { setCountry(c); setPicking(false); setError(""); }}
                    className="flex h-12 w-full items-center gap-3 rounded-xl px-2 text-start hover:bg-bg">
                    <span className="text-xl">{c.flag}</span>
                    <span className="flex-1">{t(c.name)}</span>
                    <span dir="ltr" className="font-semibold text-ink-muted">+{c.code}</span>
                    {c.code === country.code && <Check className="h-5 w-5 text-brand" />}
                  </button>
                </li>
              ))}
            </ul>
          </Sheet>
          <p className="mt-4 text-center text-xs text-white/50">{t("By continuing you agree to our Terms and Privacy Policy.")}</p>
          <p className="mt-2 flex justify-center gap-4 text-xs text-white/60"><Link to="/terms" className="underline-offset-4 hover:text-white hover:underline">{t("Terms & conditions")}</Link><Link to="/privacy" className="underline-offset-4 hover:text-white hover:underline">{t("Privacy policy")}</Link></p>
        </Panel>
      )}

      {step === "code" && (
        <Panel title={t("Enter the code")} sub={<>{t("We sent a 6-digit code on WhatsApp to")} <b dir="ltr" className="text-white">{formatPhone(full)}</b></>}>
          <CodeInput value={code} onChange={(v) => { setCode(v); if (v.length === 6) verify(v); }} />
          {testMode && <p className="mt-3 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn-text">{t("Test mode: SMS is not connected yet.")} {codeHint[0]}<b>123456</b>{codeHint[1]}</p>}
          <Err msg={error} />
          <Button size="lg" className="mt-6" disabled={code.length < 6 || busy} onClick={() => verify(code)}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : t("Continue")}</Button>
          <button disabled={timer > 0 || busy} onClick={sendCode} className="mt-4 w-full text-center text-sm font-medium text-white disabled:text-white/40">
            {timer ? t("Resend code in {n}s", { n: timer }) : t("Resend code")}
          </button>
        </Panel>
      )}

      {step === "name" && (
        <Panel title={t("What's your name?")} sub={t("So we know how to greet you. You only do this once.")}>
          <input autoFocus placeholder={t("Full name")} value={name} onChange={(e) => setName(e.target.value)}
            className="h-14 w-full rounded-xl border border-line bg-white px-4 text-lg text-ink outline-none focus:border-brand" />
          <Err msg={error} />
          <Button size="lg" className="mt-6" disabled={name.trim().length < 2 || busy} onClick={() => verify(code, name.trim())}>
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : t("Get started")}
          </Button>
        </Panel>
      )}
      </div>
    </main>
  );
}

const Err = ({ msg }: { msg: string }) => (msg ? <p className="mt-3 text-sm font-medium text-red-300">{msg}</p> : null);

const Panel = ({ title, sub, children }: { title: string; sub: React.ReactNode; children: React.ReactNode }) => (
  <section className="pb-10">
    <h1 className="font-display text-[34px] font-extrabold leading-tight tracking-tight">{title}</h1>
    <p className="mb-7 mt-2 text-[15px] text-white/75">{sub}</p>
    {children}
  </section>
);

function CodeInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useI18n();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div dir="ltr" className="relative" onClick={() => ref.current?.focus()}>
      <input ref={ref} dir="ltr" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        className="absolute inset-0 opacity-0" aria-label={t("Verification code")} />
      <div className="grid grid-cols-6 gap-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className={`grid h-14 place-items-center rounded-xl border bg-white text-2xl font-bold text-ink ${i === value.length ? "border-brand" : "border-line"}`}>
            {value[i] ?? ""}
          </div>
        ))}
      </div>
    </div>
  );
}
