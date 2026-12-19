import { lazy, Suspense, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { Navigation } from "./components/Navigation";
import { MetricsBar } from "./components/MetricsBar";
import { FilterBar } from "./components/FilterBar";
import { BailHeatmap } from "./components/BailHeatmap";
import { BailDistribution } from "./components/BailDistribution";
import { JudgesSection } from "./components/JudgesSection";
import { SolanaAuditFeed } from "./components/SolanaAuditFeed";
import { useLanguage } from "./LanguageContext";

const GeminiChat = lazy(() => import("./components/GeminiChat").then((m) => ({ default: m.GeminiChat })));
const JudgeLogin = lazy(() => import("./components/JudgeLogin").then((m) => ({ default: m.JudgeLogin })));
const JudgeDashboard = lazy(() => import("./components/JudgeDashboard").then((m) => ({ default: m.JudgeDashboard })));

const FADE_IN = { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.18, ease: "easeOut" as const } };

function FadeIn({ delay = 0, className, children }: { delay?: number; className?: string; children: ReactNode }) {
  return (
    <motion.div className={className} {...FADE_IN} transition={{ ...FADE_IN.transition, delay }}>
      {children}
    </motion.div>
  );
}

function ViewFallback() {
  return <div className="min-h-screen bg-gray-100" />;
}

export default function App() {
  const { t } = useLanguage();
  const [dateRange, setDateRange] = useState("all");
  const [region, setRegion] = useState<"massachusetts" | "boston">("massachusetts");
  const [showLogin, setShowLogin] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [loggedInJudge, setLoggedInJudge] = useState("");
  const [chatOpen, setChatOpen] = useState(false);

  const handleLogout = () => {
    setIsLoggedIn(false);
    setShowLogin(false);
    setLoggedInJudge("");
  };
  const handleLogin = (name: string) => {
    setLoggedInJudge(name);
    setIsLoggedIn(true);
  };

  if (isLoggedIn && loggedInJudge) {
    return (
      <Suspense fallback={<ViewFallback />}>
        <JudgeDashboard judgeName={loggedInJudge} onLogout={handleLogout} />
      </Suspense>
    );
  }
  if (showLogin) {
    return (
      <Suspense fallback={<ViewFallback />}>
        <JudgeLogin onBack={() => setShowLogin(false)} onLogin={handleLogin} />
      </Suspense>
    );
  }

  const regionTab = (r: "massachusetts" | "boston") =>
    region === r ? "bg-gray-900 text-white" : "bg-white text-gray-700 hover:bg-gray-50";

  return (
    <motion.div
      className="min-h-screen bg-gray-100"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
    >
      <Navigation onJudgeLoginClick={() => setShowLogin(true)} onChatClick={() => setChatOpen(true)} />
      {chatOpen && (
        <Suspense fallback={null}>
          <GeminiChat open={chatOpen} onOpenChange={setChatOpen} />
        </Suspense>
      )}

      <div className="mx-auto max-w-[1440px] px-4 py-6 md:px-8 md:py-8">
        <div className="flex flex-col gap-6 lg:flex-row">
          <div className="min-w-0 flex-1">
            <FadeIn className="mb-6">
              <div className="mb-4">
                <h1 className="mb-2 text-2xl font-semibold tracking-tight text-gray-900 md:text-3xl">
                  {t("app_title")}
                </h1>
                <p className="text-gray-600">
                  {t("app_subtitle")}
                </p>
              </div>
            </FadeIn>

            <FadeIn delay={0.04}>
              <FilterBar dateRange={dateRange} onDateRangeChange={setDateRange} />
            </FadeIn>

            <FadeIn delay={0.06}>
              <MetricsBar dateRange={dateRange} />
            </FadeIn>

            <FadeIn delay={0.08} className="mb-6">
              <div className="inline-flex overflow-hidden rounded-sm border border-gray-300 shadow-sm">
                <button
                  onClick={() => setRegion("massachusetts")}
                  className={`border-r border-gray-300 px-6 py-2.5 text-sm font-medium transition-colors ${regionTab("massachusetts")}`}
                >
                  {t("app_massachusetts")}
                </button>
                <button
                  onClick={() => setRegion("boston")}
                  className={`px-6 py-2.5 text-sm font-medium transition-colors ${regionTab("boston")}`}
                >
                  {t("app_boston")}
                </button>
              </div>
            </FadeIn>

            <FadeIn delay={0.1} className="mb-6">
              <BailHeatmap region={region} dateRange={dateRange} />
            </FadeIn>

            <FadeIn delay={0.12} className="min-h-[400px]">
              <BailDistribution dateRange={dateRange} />
            </FadeIn>

            <FadeIn delay={0.14} className="mt-6">
              <JudgesSection />
            </FadeIn>
          </div>

          <FadeIn delay={0.06} className="w-full shrink-0 lg:w-72">
            <SolanaAuditFeed />
          </FadeIn>
        </div>
      </div>
    </motion.div>
  );
}
