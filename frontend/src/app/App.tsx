import { lazy, Suspense, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { MessageCircle, UserRound, X } from "lucide-react";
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
const Assistant = lazy(() => import("./components/Assistant").then((m) => ({ default: m.Assistant })));

const TABS: { page: Route["page"]; label: string; to: Route }[] = [
  { page: "explore", label: "Explore", to: { page: "explore" } },
  { page: "judges", label: "Judges", to: { page: "judges" } },
  { page: "verify", label: "Verify", to: { page: "verify" } },
];

function Wordmark() {
  return (
    <a href={href({ page: "explore" })} className="flex items-center gap-2 text-white" aria-label="BailLens home">
      <img src="/logo.webp" alt="" className="size-9 drop-shadow-[0_2px_4px_rgba(0,0,0,.25)]" width={36} height={36} />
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
      <header data-intro-header className="sticky top-0 z-30 bg-[linear-gradient(100deg,#3d5684,#2e3c5a_55%,#283550)] shadow-[0_1px_0_rgba(255,255,255,.08),0_6px_18px_rgba(46,60,90,.18)]">
        <div className="mx-auto flex h-16 max-w-[1400px] items-center gap-6 px-4 md:px-8">
          <Wordmark />
          <nav className="flex h-full items-stretch" aria-label="Main">
            {TABS.map((t) => {
              const active = route.page === t.page;
              return (
                <a key={t.page} href={href(t.to)} aria-current={active ? "page" : undefined} className={`relative flex items-center px-3 text-sm font-semibold ${active ? "text-white" : "text-[#c5d4ec] hover:text-white"}`}>
                  {t.label}
                  {active && <motion.span layoutId="tab" className="absolute inset-x-3 bottom-0 h-[3px] rounded-t bg-[var(--bl-gold)]" />}
                </a>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-2">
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

      <footer className={`border-t border-[var(--bl-line)] bg-white ${route.page === "explore" ? "lg:hidden" : ""}`}>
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

      {/* the assistant: a round button in the lower right that opens a chat panel */}
      <Suspense fallback={null}>
        <AnimatePresence>{chatOpen && <Assistant onClose={() => setChatOpen(false)} />}</AnimatePresence>
      </Suspense>
      {!intro && (
        <motion.button
          type="button"
          onClick={() => setChatOpen((o) => !o)}
          initial={{ scale: 0, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          whileHover={{ scale: 1.06 }}
          whileTap={{ scale: 0.94 }}
          transition={{ type: "spring", stiffness: 420, damping: 26 }}
          className="group fixed bottom-5 right-4 z-40 grid size-14 place-items-center rounded-full bg-[linear-gradient(135deg,#4a6aa3,#2e3c5a)] text-white shadow-[0_10px_28px_rgba(46,60,90,.35)] ring-2 ring-white/70 md:right-6"
          aria-label={chatOpen ? "Close the assistant" : "Ask a question about the data"}
          aria-expanded={chatOpen}
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.span key={chatOpen ? "x" : "chat"} initial={{ rotate: -90, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} exit={{ rotate: 90, opacity: 0 }} transition={{ duration: 0.15 }}>
              {chatOpen ? <X className="size-6" aria-hidden /> : <MessageCircle className="size-6" aria-hidden />}
            </motion.span>
          </AnimatePresence>
          {!chatOpen && (
            <span className="pointer-events-none absolute right-full mr-3 whitespace-nowrap rounded-md bg-[var(--bl-navy)] px-2.5 py-1 text-xs font-semibold opacity-0 shadow transition-opacity group-hover:opacity-100">
              Ask a question
            </span>
          )}
        </motion.button>
      )}
    </div>
  );
}
