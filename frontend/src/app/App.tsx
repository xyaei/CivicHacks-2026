import { lazy, Suspense, useEffect, useState } from "react";
import { motion } from "motion/react";
import { MessageCircle, UserRound } from "lucide-react";
import { href, useRoute, type Route } from "./route";
import { auth, type Me } from "./auth";
import { Explore } from "./pages/Explore";
import { Judges } from "./pages/Judges";
import { Verify } from "./pages/Verify";
import { Intro } from "./pages/Intro";

// The intro plays once per visit, never for people who ask for reduced motion, and can be
// replayed with #intro.
function shouldShowIntro(): boolean {
  if (window.location.hash === "#intro") return true;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
  if (new URLSearchParams(window.location.search).has("verify")) return false;
  try {
    return !sessionStorage.getItem("bl_intro_seen");
  } catch {
    return true;
  }
}

const JudgePortal = lazy(() => import("./pages/JudgePortal").then((m) => ({ default: m.JudgePortal })));
const GeminiChat = lazy(() => import("./components/GeminiChat").then((m) => ({ default: m.GeminiChat })));

const TABS: { page: Route["page"]; label: string; to: Route }[] = [
  { page: "explore", label: "Explore", to: { page: "explore" } },
  { page: "judges", label: "Judges", to: { page: "judges" } },
  { page: "verify", label: "Verify", to: { page: "verify" } },
];

function Wordmark() {
  return (
    <a href={href({ page: "explore" })} className="flex items-center gap-2 text-white" aria-label="BailLens home">
      <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
        <circle cx="13" cy="13" r="9" fill="none" stroke="#73b3e7" strokeWidth="3" />
        <path d="M8.5 15.5l3 3 6-7" fill="none" stroke="#ffbe2e" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M20 20l7 7" stroke="#73b3e7" strokeWidth="3.4" strokeLinecap="round" />
      </svg>
      <span className="text-lg font-extrabold tracking-tight">BailLens</span>
    </a>
  );
}

export default function App() {
  const route = useRoute();
  const [chatOpen, setChatOpen] = useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const [intro, setIntro] = useState(shouldShowIntro);

  useEffect(() => {
    auth.me().then(setMe).catch(() => setMe(null));
  }, []);
  // An email confirmation link lands on /?verify=…; send it to the judge portal.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("verify") && route.page !== "portal") window.location.hash = "#/judge-portal";
  }, []);

  return (
    <div className="min-h-screen">
      <header data-intro-header className="sticky top-0 z-30 bg-[var(--bl-navy)] shadow-[0_1px_0_rgba(255,255,255,.08)]">
        <div className="mx-auto flex h-16 max-w-[1400px] items-center gap-6 px-4 md:px-8">
          <Wordmark />
          <nav className="flex h-full items-stretch" aria-label="Main">
            {TABS.map((t) => {
              const active = route.page === t.page;
              return (
                <a key={t.page} href={href(t.to)} aria-current={active ? "page" : undefined} className={`relative flex items-center px-3 text-sm font-semibold ${active ? "text-white" : "text-[#aacdec] hover:text-white"}`}>
                  {t.label}
                  {active && <motion.span layoutId="tab" className="absolute inset-x-3 bottom-0 h-[3px] rounded-t bg-[var(--bl-gold)]" />}
                </a>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <button type="button" onClick={() => setChatOpen(true)} className="hidden items-center gap-1.5 rounded-md px-3 py-2 text-sm font-semibold text-[#aacdec] hover:text-white sm:flex">
              <MessageCircle className="size-4" aria-hidden />
              Ask a question
            </button>
            <a href={href({ page: "portal" })} className="flex items-center gap-1.5 rounded-md border border-white/25 px-3 py-1.5 text-sm font-semibold text-white hover:bg-white/10">
              <UserRound className="size-4" aria-hidden />
              {me ? me.judge_name : "Judge sign in"}
            </a>
          </div>
        </div>
      </header>

      <main>
        {route.page === "explore" && <Explore />}
        {route.page === "judges" && <Judges state={route.state} judge={route.judge} />}
        {route.page === "verify" && <Verify recordId={route.recordId} />}
        {route.page === "portal" && (
          <Suspense fallback={<p className="p-10 text-center text-sm text-[var(--bl-ink-2)]">Loading…</p>}>
            <JudgePortal onSession={setMe} />
          </Suspense>
        )}
      </main>

      <footer className="border-t border-[var(--bl-line)] bg-white">
        <div className="mx-auto flex max-w-[1400px] flex-wrap justify-between gap-4 px-4 py-6 text-sm text-[var(--bl-ink-2)] md:px-8">
          <p>BailLens shows public court records. Defendant names are never shown.</p>
          <a href="https://github.com/xyaei/CivicHacks-2026" className="text-[var(--bl-blue)] hover:underline">Source code</a>
        </div>
      </footer>

      {intro && (
        <Intro
          onDone={() => {
            setIntro(false);
            if (window.location.hash === "#intro") window.location.hash = "#/explore";
          }}
        />
      )}

      {chatOpen && (
        <Suspense fallback={null}>
          <GeminiChat open={chatOpen} onOpenChange={setChatOpen} />
        </Suspense>
      )}
    </div>
  );
}
