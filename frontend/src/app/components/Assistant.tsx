import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { ArrowUp, Mic, Volume2, X } from "lucide-react";
import { fetchChat, playTts } from "../api";
import { useLanguage } from "../LanguageContext";

type Message = { role: "user" | "assistant"; content: string };

const SUGGESTIONS = [
  "What is the median bail in Massachusetts?",
  "Which charges get the highest bail in New York?",
  "How do I check that a record is real?",
];

// Browser speech recognition, where it exists (Chrome and Safari call it differently).
type Recognition = {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null; onerror: (() => void) | null;
  start(): void; stop(): void;
};
type RecognitionCtor = new () => Recognition;
const SpeechRecognitionAPI: RecognitionCtor | undefined =
  typeof window !== "undefined"
    ? (window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }).SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: RecognitionCtor }).webkitSpeechRecognition
    : undefined;

// The chat panel that opens from the round button in the lower right.
export function Assistant({ onClose }: { onClose: () => void }) {
  const { language } = useLanguage();
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [speaking, setSpeaking] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<Recognition | null>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, loading]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      try { recognitionRef.current?.stop(); } catch { /* already stopped */ }
    };
  }, [onClose]);

  const send = (text?: string, speakReply = false) => {
    const q = (text ?? question).trim();
    if (!q || loading) return;
    setQuestion("");
    setMessages((m) => [...m, { role: "user", content: q }]);
    setLoading(true);
    fetchChat(q, language)
      .then((r) => {
        const reply = r.response ?? "";
        setMessages((m) => [...m, { role: "assistant", content: reply || "I couldn't find an answer to that." }]);
        if (speakReply && reply) playTts(reply).catch(() => {});
      })
      .catch(() => setMessages((m) => [...m, { role: "assistant", content: "Something went wrong reaching the assistant. Try again in a moment." }]))
      .finally(() => setLoading(false));
  };

  const listen = () => {
    if (!SpeechRecognitionAPI || loading) return;
    if (listening) {
      try { recognitionRef.current?.stop(); } catch { /* already stopped */ }
      setListening(false);
      return;
    }
    const rec = new SpeechRecognitionAPI();
    rec.continuous = false;
    rec.interimResults = false;
    rec.lang = "en-US";
    rec.onresult = (e) => {
      const said = Array.from(e.results).map((r) => r[0].transcript).join(" ").trim();
      if (said) send(said, true);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recognitionRef.current = rec;
    rec.start();
    setListening(true);
  };

  return (
    <motion.div
      role="dialog"
      aria-label="Ask about the data"
      initial={{ opacity: 0, y: 16, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 16, scale: 0.96 }}
      transition={{ type: "spring", stiffness: 420, damping: 34 }}
      style={{ transformOrigin: "100% 100%" }}
      className="fixed bottom-24 right-4 z-40 flex h-[min(36rem,calc(100dvh-8rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-[var(--bl-line)] bg-white shadow-[0_24px_60px_rgba(46,60,90,.28)] md:right-6"
    >
      <div className="flex items-center gap-3 bg-[linear-gradient(100deg,#3d5684,#2e3c5a_60%,#283550)] px-4 py-3 text-white">
        <img src="/logo.webp" alt="" className="size-9 rounded-lg" />
        <div className="min-w-0 flex-1">
          <p className="font-bold leading-tight">Ask BailLens</p>
          <p className="text-xs text-[#c5d4ec]">Answers come from the court records on this site</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-md p-1.5 text-[#c5d4ec] hover:bg-white/10 hover:text-white" aria-label="Close">
          <X className="size-5" />
        </button>
      </div>

      <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-[var(--bl-paper)] px-4 py-4">
        {!messages.length && (
          <div className="my-auto">
            <p className="text-sm text-[var(--bl-ink-2)]">Ask about bail amounts, charges, courts or judges. Try one of these:</p>
            <div className="mt-3 flex flex-col gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => send(s)}
                  className="rounded-xl border border-[var(--bl-line)] bg-white px-3 py-2 text-left text-sm text-[var(--bl-navy)] transition-colors hover:border-[var(--bl-blue)] hover:bg-[var(--bl-sky)]"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <motion.div
            key={i}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className={`flex items-end gap-1.5 ${m.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${
                m.role === "user"
                  ? "rounded-br-md bg-[var(--bl-navy)] text-white"
                  : "rounded-bl-md border border-[var(--bl-line)] bg-white text-[var(--bl-ink)]"
              }`}
            >
              {m.content}
            </div>
            {m.role === "assistant" && (
              <button
                type="button"
                disabled={speaking !== null}
                onClick={() => { setSpeaking(i); playTts(m.content).finally(() => setSpeaking(null)); }}
                className="shrink-0 rounded-full p-1.5 text-[var(--bl-ink-2)] hover:bg-white hover:text-[var(--bl-navy)] disabled:opacity-40"
                aria-label="Read aloud"
              >
                <Volume2 className="size-4" />
              </button>
            )}
          </motion.div>
        ))}
        {loading && (
          <div className="flex w-fit gap-1 rounded-2xl rounded-bl-md border border-[var(--bl-line)] bg-white px-3.5 py-3" aria-label="Thinking">
            {[0, 1, 2].map((d) => (
              <motion.span
                key={d}
                className="size-1.5 rounded-full bg-[var(--bl-blue)]"
                animate={{ opacity: [0.3, 1, 0.3], y: [0, -2, 0] }}
                transition={{ duration: 0.9, repeat: Infinity, delay: d * 0.15 }}
              />
            ))}
          </div>
        )}
      </div>

      <form
        className="flex items-end gap-2 border-t border-[var(--bl-line)] bg-white p-3"
        onSubmit={(e) => { e.preventDefault(); send(); }}
      >
        <textarea
          ref={inputRef}
          rows={1}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder={listening ? "Listening…" : "Ask a question"}
          className="max-h-28 min-h-10 flex-1 resize-none rounded-xl border border-[var(--bl-line)] bg-[var(--bl-paper)] px-3 py-2 text-sm focus:border-[var(--bl-blue)] focus:bg-white focus:outline-none"
        />
        {SpeechRecognitionAPI && (
          <button
            type="button"
            onClick={listen}
            disabled={loading}
            className={`grid size-10 shrink-0 place-items-center rounded-xl ${listening ? "bg-[var(--bl-red)] text-white" : "bg-[var(--bl-sky)] text-[var(--bl-navy)] hover:bg-[#d3dff1]"} disabled:opacity-40`}
            aria-label={listening ? "Stop listening" : "Ask by voice"}
          >
            <Mic className="size-4" />
          </button>
        )}
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--bl-blue)] text-white hover:bg-[var(--bl-navy)] disabled:opacity-40"
          aria-label="Send"
        >
          <ArrowUp className="size-4" />
        </button>
      </form>
    </motion.div>
  );
}
