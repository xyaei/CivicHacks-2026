import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import QRCode from "qrcode";
import { Copy, Download, Eye, EyeOff, KeyRound, ShieldCheck } from "lucide-react";
import { auth, ApiError, type AuthConfig, type Me } from "../auth";
import { fetchJudges } from "../api";
import { JudgeProfile } from "./Judges";

type View =
  | { name: "loading" }
  | { name: "signin"; notice?: string }
  | { name: "signup" }
  | { name: "check_email"; email: string }
  | { name: "mfa_setup"; pending: string }
  | { name: "mfa_verify"; pending: string }
  | { name: "backup_codes"; codes: string[] }
  | { name: "dashboard"; me: Me };

const input = "w-full rounded-md border border-[var(--bl-line)] bg-white px-3 py-2.5 text-base focus:border-[var(--bl-blue)]";
const primary = "w-full rounded-md bg-[var(--bl-blue)] px-4 py-2.5 font-semibold text-white hover:bg-[var(--bl-navy)] disabled:opacity-50";
const link = "text-sm font-semibold text-[var(--bl-blue)] hover:underline";

// A sample dashboard anyone can open from the sign-in page. It uses one judge's public records only (the same data the
// Judges page shows) and no account, so it never touches the sign-in system.
const DEMO = { judge: "Maltby, Kevin", state: "MA" };

export function JudgePortal({ onSession, demo = false }: { onSession: (me: Me | null) => void; demo?: boolean }) {
  const [view, setView] = useState<View>({ name: "loading" });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("verify");
    if (token) {
      window.history.replaceState(null, "", window.location.pathname + window.location.hash);
      auth
        .verifyEmail(token)
        .then((r) =>
          setView({
            name: "signin",
            notice: r.needs_approval
              ? "Email confirmed. The BailLens team will approve your account, then you can sign in."
              : "Email confirmed. You can sign in now.",
          }),
        )
        .catch((e: ApiError) => setView({ name: "signin", notice: e.message }));
      return;
    }
    auth
      .me()
      .then((me) => {
        setView({ name: "dashboard", me });
        onSession(me);
      })
      .catch(() => setView({ name: "signin" }));
  }, []);

  const finish = async () => {
    const me = await auth.me();
    onSession(me);
    setView({ name: "dashboard", me });
  };

  if (demo) return <DemoDashboard />;

  if (view.name === "dashboard") {
    return (
      <Dashboard
        me={view.me}
        onSignOut={async () => {
          await auth.logout().catch(() => {});
          onSession(null);
          setView({ name: "signin", notice: "You are signed out." });
        }}
      />
    );
  }

  return (
    <div className="grid min-h-[calc(100dvh-4rem)] place-items-center px-4 py-8 md:px-8">
      <div className="grid w-full max-w-[880px] overflow-hidden rounded-2xl border border-[var(--bl-line)] bg-white shadow-[0_18px_50px_-24px_rgba(15,22,41,.35)] md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-[radial-gradient(ellipse_at_20%_0%,#22325a_0%,#0f1629_70%)] p-9 text-white md:flex">
        <svg className="pointer-events-none absolute -bottom-10 -right-10 h-72 w-72 text-white/[0.06]" viewBox="0 0 100 100" aria-hidden>
          <path d="M50 8 8 30h84L50 8Z M14 34h72v6H14z M20 44h8v34h-8z M38 44h8v34h-8z M56 44h8v34h-8z M74 44h8v34h-8z M10 82h80v8H10z" fill="currentColor" />
        </svg>
        <div className="relative">
          <img src="/intro/title-icon.webp" alt="" className="h-16 w-auto" />
          <h1 className="mt-6 text-3xl font-bold tracking-tight">For judges</h1>
          <p className="mt-3 max-w-xs leading-relaxed text-white/75">A private view of your bail decisions for professional review.</p>
        </div>
        <ul className="relative mt-10 space-y-3 text-sm text-white/80">
          <li className="flex gap-2.5"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-[#d9ab4e]" aria-hidden />Court email required. Accounts are reviewed before activation.</li>
          <li className="flex gap-2.5"><KeyRound className="mt-0.5 size-4 shrink-0 text-[#d9ab4e]" aria-hidden />Sign-in requires a password and an authenticator app.</li>
        </ul>
      </div>
      <div className="p-7 md:p-9">
        <AnimatePresence mode="wait">
          <motion.div key={view.name} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
            {view.name === "loading" && <p className="py-10 text-center text-sm text-[var(--bl-ink-2)]">Loading…</p>}
            {view.name === "signin" && (
              <SignIn
                notice={view.notice}
                onNext={(r) => setView(r.next === "mfa_setup" ? { name: "mfa_setup", pending: r.pending } : { name: "mfa_verify", pending: r.pending })}
                onSignUp={() => setView({ name: "signup" })}
              />
            )}
            {view.name === "signup" && <SignUp onDone={(email) => setView({ name: "check_email", email })} onSignIn={() => setView({ name: "signin" })} />}
            {view.name === "check_email" && (
              <div className="py-4">
                <h2 className="text-xl font-bold text-[var(--bl-navy)]">Check your email</h2>
                <p className="mt-2 text-sm text-[var(--bl-ink-2)]">
                  If {view.email} can sign up, a confirmation link is on its way. It works for 24 hours.
                </p>
                <button type="button" className={`${link} mt-6`} onClick={() => setView({ name: "signin" })}>Back to sign in</button>
              </div>
            )}
            {view.name === "mfa_setup" && <MfaSetup pending={view.pending} onDone={(codes) => setView({ name: "backup_codes", codes })} onExpired={() => setView({ name: "signin", notice: "That step expired. Sign in again." })} />}
            {view.name === "mfa_verify" && <MfaVerify pending={view.pending} onDone={finish} onExpired={(m) => setView({ name: "signin", notice: m })} />}
            {view.name === "backup_codes" && <BackupCodes codes={view.codes} onDone={finish} />}
          </motion.div>
        </AnimatePresence>
        {(view.name === "signin" || view.name === "signup") && (
          <p className="mt-6 border-t border-[#eee7dd] pt-4 text-center text-sm text-[var(--bl-ink-2)]">
            Want to look first? <a href="#/judge-portal/demo" className={link}>See a demo dashboard</a>
          </p>
        )}
      </div>
      </div>
    </div>
  );
}

function ErrorText({ text }: { text: string | null }) {
  return text ? <p role="alert" className="rounded-md bg-[#fbeaea] px-3 py-2 text-sm text-[#a8403d]">{text}</p> : null;
}

function PasswordField({ value, onChange, label, autoComplete, id }: { value: string; onChange: (v: string) => void; label: string; autoComplete: string; id: string }) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      <div className="relative">
        <input id={id} type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} className={`${input} pr-11`} />
        <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-[var(--bl-ink-2)] hover:text-[var(--bl-ink)]" aria-label={show ? "Hide password" : "Show password"}>
          {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
    </div>
  );
}

function SignIn({ notice, onNext, onSignUp }: { notice?: string; onNext: (r: { next: string; pending: string }) => void; onSignUp: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          onNext(await auth.login(email, password));
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="text-xl font-bold text-[var(--bl-navy)]">Sign in</h2>
      {notice && <p className="rounded-md bg-[var(--bl-sky)] px-3 py-2 text-sm text-[var(--bl-navy)]">{notice}</p>}
      <div>
        <label htmlFor="si-email" className="mb-1 block text-sm font-medium">Court email</label>
        <input id="si-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" className={input} required />
      </div>
      <PasswordField id="si-pass" label="Password" value={password} onChange={setPassword} autoComplete="current-password" />
      <ErrorText text={error} />
      <button type="submit" className={primary} disabled={busy || !email || !password}>{busy ? "Signing in…" : "Continue"}</button>
      <p className="text-center text-sm text-[var(--bl-ink-2)]">
        New here? <button type="button" className={link} onClick={onSignUp}>Create a judge account</button>
      </p>
    </form>
  );
}

function strength(password: string, problems: string[] | null, min: number) {
  if (!password) return { level: 0, text: "" };
  if (password.length < min) return { level: 1, text: `Keep going: at least ${min} characters.` };
  if (problems === null) return { level: 2, text: "Checking…" };
  if (problems.length) return { level: 2, text: problems.join(" ") };
  return password.length >= 18 ? { level: 4, text: "Strong password." } : { level: 3, text: "Good password." };
}

function SignUp({ onDone, onSignIn }: { onDone: (email: string) => void; onSignIn: () => void }) {
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [email, setEmail] = useState("");
  const [state, setState] = useState("MA");
  const [judges, setJudges] = useState<string[]>([]);
  const [judge, setJudge] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [problems, setProblems] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => { auth.config().then(setCfg).catch(() => setCfg(null)); }, []);
  useEffect(() => { fetchJudges(state).then((j) => setJudges(Array.isArray(j) ? j : [])).catch(() => setJudges([])); }, [state]);
  useEffect(() => {
    setProblems(null);
    window.clearTimeout(timer.current);
    if (password.length < (cfg?.min_password_length ?? 12)) return;
    timer.current = window.setTimeout(() => {
      auth.passwordCheck(password, email, judge).then((r) => setProblems(r.problems)).catch(() => setProblems([]));
    }, 350);
  }, [password, email, judge, cfg]);

  const min = cfg?.min_password_length ?? 12;
  const s = strength(password, problems, min);
  // a court address only counts for its own state's judges
  const domains = cfg ? cfg.state_domains?.[state] ?? cfg.email_domains : [];
  const domainOk = !cfg || domains.some((d) => email.trim().toLowerCase().endsWith("@" + d));
  const judgeOk = judges.includes(judge);
  const ready = email && domainOk && judgeOk && s.level >= 3 && password === confirm;
  const colors = ["#e6ded3", "#b9473f", "#c89460", "#5f83bd", "#3f8f5a"];

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await auth.signup(email, password, judge, state);
          onDone(email);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="text-xl font-bold text-[var(--bl-navy)]">Create a judge account</h2>
      <div>
        <label htmlFor="su-email" className="mb-1 block text-sm font-medium">Court email</label>
        <input id="su-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" className={input} required />
        {cfg && <p className={`mt-1 text-xs ${email && !domainOk ? "text-[#a8403d]" : "text-[var(--bl-ink-2)]"}`}>Use your {state} court address, ending in {domains.map((d) => "@" + d).join(" or ")}.</p>}
      </div>
      <div className="grid grid-cols-[7rem_1fr] gap-2">
        <div>
          <label htmlFor="su-state" className="mb-1 block text-sm font-medium">State</label>
          <select id="su-state" value={state} onChange={(e) => { setState(e.target.value); setJudge(""); }} className={input}>
            <option value="MA">MA</option>
            <option value="NY">NY</option>
          </select>
        </div>
        <div>
          <label htmlFor="su-judge" className="mb-1 block text-sm font-medium">Your name as it appears in court records</label>
          <input id="su-judge" list="judge-names" value={judge} onChange={(e) => setJudge(e.target.value)} className={input} autoComplete="off" placeholder="Start typing" />
          <datalist id="judge-names">{judges.map((j) => <option key={j} value={j} />)}</datalist>
          {judge && !judgeOk && <p className="mt-1 text-xs text-[#a8403d]">Pick your name from the suggestions.</p>}
        </div>
      </div>
      <div>
        <PasswordField id="su-pass" label="Password" value={password} onChange={setPassword} autoComplete="new-password" />
        <div className="mt-2 flex gap-1" aria-hidden>
          {[1, 2, 3, 4].map((i) => (
            <motion.span key={i} className="h-1.5 flex-1 rounded-full" animate={{ backgroundColor: s.level >= i ? colors[s.level] : colors[0] }} />
          ))}
        </div>
        <p className="mt-1 min-h-5 text-xs text-[var(--bl-ink-2)]" aria-live="polite">{s.text || `At least ${min} characters.`}</p>
      </div>
      <div>
        <PasswordField id="su-confirm" label="Type it again" value={confirm} onChange={setConfirm} autoComplete="new-password" />
        {confirm && confirm !== password && <p className="mt-1 text-xs text-[#a8403d]">The passwords don't match.</p>}
      </div>
      <ErrorText text={error} />
      <button type="submit" className={primary} disabled={!ready || busy}>{busy ? "Creating account…" : "Create account"}</button>
      <p className="text-center text-sm text-[var(--bl-ink-2)]">
        Have an account? <button type="button" className={link} onClick={onSignIn}>Sign in</button>
      </p>
    </form>
  );
}

function CodeInput({ value, onChange, backup }: { value: string; onChange: (v: string) => void; backup?: boolean }) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(backup ? e.target.value : e.target.value.replace(/\D/g, "").slice(0, 6))}
      inputMode={backup ? "text" : "numeric"}
      autoComplete="one-time-code"
      placeholder={backup ? "xxxxx-xxxxx" : "123456"}
      aria-label={backup ? "Backup code" : "6-digit code"}
      className={`${input} text-center text-2xl font-semibold tracking-[0.3em] tabular-nums`}
      autoFocus
    />
  );
}

function MfaSetup({ pending, onDone, onExpired }: { pending: string; onDone: (codes: string[]) => void; onExpired: () => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    auth
      .mfaSetup(pending)
      .then(async (r) => {
        setSecret(r.secret);
        // drawn here in the browser: the secret is never sent to a QR service
        setQr(await QRCode.toDataURL(r.otpauth_uri, { margin: 1, width: 220, color: { dark: "#2e3c5a", light: "#ffffff" } }));
      })
      .catch(onExpired);
  }, [pending]);
  const grouped = useMemo(() => secret.replace(/(.{4})/g, "$1 ").trim(), [secret]);
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        try {
          onDone((await auth.mfaConfirm(pending, code)).backup_codes);
        } catch (err) {
          if ((err as ApiError).status === 401) onExpired();
          else setError((err as Error).message);
        }
      }}
    >
      <h2 className="text-xl font-bold text-[var(--bl-navy)]">Set up your authenticator</h2>
      <p className="text-sm text-[var(--bl-ink-2)]">Scan this with Google Authenticator, Microsoft Authenticator, 1Password or a similar app. You'll need a code from it each time you sign in.</p>
      <div className="grid place-items-center rounded-md bg-[#f6f1ea] p-4">
        {qr ? <img src={qr} alt="QR code for your authenticator app" width={220} height={220} /> : <div className="size-[220px] animate-pulse rounded bg-[#ebe5dc]" />}
      </div>
      {secret && (
        <details className="text-sm">
          <summary className="cursor-pointer text-[var(--bl-blue)]">Can't scan? Enter this key instead</summary>
          <p className="mt-2 break-all rounded bg-[#f6f1ea] p-2 text-center font-semibold tracking-wider">{grouped}</p>
        </details>
      )}
      <div>
        <p className="mb-1 text-sm font-medium">Enter the 6-digit code the app shows</p>
        <CodeInput value={code} onChange={setCode} />
      </div>
      <ErrorText text={error} />
      <button type="submit" className={primary} disabled={code.length !== 6}>Turn on two-step sign-in</button>
    </form>
  );
}

function MfaVerify({ pending, onDone, onExpired }: { pending: string; onDone: () => void; onExpired: (m: string) => void }) {
  const [code, setCode] = useState("");
  const [backup, setBackup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await auth.mfaVerify(pending, code);
          await onDone();
        } catch (err) {
          if ((err as ApiError).status === 401) onExpired((err as Error).message);
          else setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="text-xl font-bold text-[var(--bl-navy)]">{backup ? "Use a backup code" : "Enter your code"}</h2>
      <p className="text-sm text-[var(--bl-ink-2)]">{backup ? "Each backup code works once." : "Open your authenticator app and enter the 6-digit code for BailLens."}</p>
      <CodeInput key={String(backup)} value={code} onChange={setCode} backup={backup} />
      <ErrorText text={error} />
      <button type="submit" className={primary} disabled={busy || (backup ? code.replace(/[^a-z0-9]/gi, "").length !== 10 : code.length !== 6)}>{busy ? "Checking…" : "Sign in"}</button>
      <button type="button" className={`${link} block w-full text-center`} onClick={() => { setBackup((b) => !b); setCode(""); setError(null); }}>
        {backup ? "Use my authenticator app" : "I don't have my phone"}
      </button>
    </form>
  );
}

function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = `BailLens backup codes. Each works once.\n\n${codes.join("\n")}\n`;
  return (
    <div className="space-y-4">
      <h2 className="text-xl font-bold text-[var(--bl-navy)]">Save your backup codes</h2>
      <p className="text-sm text-[var(--bl-ink-2)]">If you lose your phone, sign in with one of these. Each works once. They won't be shown again.</p>
      <ul className="grid grid-cols-2 gap-2 rounded-md bg-[#f6f1ea] p-4 text-center font-semibold tracking-wide tabular-nums">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <div className="flex gap-2">
        <button type="button" onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true))} className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-[var(--bl-line)] px-3 py-2 text-sm hover:border-[var(--bl-blue)]">
          <Copy className="size-4" aria-hidden />{copied ? "Copied" : "Copy"}
        </button>
        <a href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`} download="baillens-backup-codes.txt" className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-[var(--bl-line)] px-3 py-2 text-sm hover:border-[var(--bl-blue)]">
          <Download className="size-4" aria-hidden />Download
        </a>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="size-4" />
        I saved these codes somewhere safe
      </label>
      <button type="button" className={primary} disabled={!saved} onClick={onDone}>Continue to my dashboard</button>
    </div>
  );
}

function DemoDashboard() {
  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-16 md:px-8">
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#fff6e3] px-4 py-2.5 text-sm text-[#7a5520]">
        <span>Demo dashboard. It shows one Massachusetts judge's public records; no account is signed in.</span>
        <a href="#/judge-portal" className="font-semibold underline-offset-2 hover:underline">Back to sign in</a>
      </div>
      <div className="pb-5 pt-5">
        <h1 className="text-3xl font-bold tracking-tight text-[var(--bl-navy)]">Your bail decisions</h1>
      </div>
      <JudgeProfile judge={DEMO.judge} state={DEMO.state} framing="self" />
    </div>
  );
}

function Dashboard({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-16 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-6 pt-8">
        <div>
          <p className="text-sm text-[var(--bl-ink-2)]">Signed in as {me.email}</p>
          <h1 className="text-3xl font-bold tracking-tight text-[var(--bl-navy)]">Your bail decisions</h1>
          <p className="mt-2 max-w-2xl text-[var(--bl-ink-2)]">A view for your own review: how your bail compares with other judges in your state on the same charges.</p>
        </div>
        <button type="button" onClick={onSignOut} className="rounded-md border border-[var(--bl-line)] bg-white px-4 py-2 text-sm font-semibold hover:border-[var(--bl-blue)]">Sign out</button>
      </div>
      {me.backup_codes_left <= 3 && (
        <p className="mb-4 rounded-md bg-[#f6ecdf] px-4 py-3 text-sm text-[#8a5f2f]">
          You have {me.backup_codes_left} backup codes left. Ask the BailLens team to reset your two-step sign-in to get new ones.
        </p>
      )}
      <JudgeProfile judge={me.judge_name} state={me.state} framing="self" />
    </div>
  );
}
