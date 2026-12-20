import { useEffect } from "react";

const VARIANTS = [
  { key: "G", name: "One-row civic bar" },
  { key: "H", name: "Two-row Carbon" },
  { key: "I", name: "Dark command console" },
] as const;

export type PrototypeVariant = (typeof VARIANTS)[number]["key"];

export function readVariant(): PrototypeVariant {
  const value = new URLSearchParams(window.location.search).get("variant");
  return value === "G" || value === "H" ? value : "I";
}

export function writeVariant(variant: PrototypeVariant) {
  const url = new URL(window.location.href);
  url.searchParams.set("variant", variant);
  window.history.replaceState({}, "", url);
}

export function PrototypeSwitcher({
  current,
  onChange,
  stateLabel,
}: {
  current: PrototypeVariant;
  onChange: (variant: PrototypeVariant) => void;
  stateLabel: string;
}) {
  const index = VARIANTS.findIndex((item) => item.key === current);
  const cycle = (delta: number) => {
    const next = VARIANTS[(index + delta + VARIANTS.length) % VARIANTS.length];
    onChange(next.key);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable || target.closest("[role='tablist']"))) {
        return;
      }
      if (event.key === "ArrowLeft") cycle(-1);
      if (event.key === "ArrowRight") cycle(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const currentMeta = VARIANTS[index] ?? VARIANTS[0];

  return (
    <div className="fixed bottom-3 left-1/2 z-[80] flex -translate-x-1/2 items-center gap-2 rounded-full border border-amber-300 bg-gray-950 px-2 py-1.5 text-white shadow-xl">
      <button type="button" onClick={() => cycle(-1)} className="whitespace-nowrap rounded-full px-2 py-1 text-sm font-semibold hover:bg-white/10" aria-label="Previous layout">
        ←
      </button>
      <div className="min-w-[220px] px-2 text-center">
        <div className="text-xs font-semibold tracking-wide">
          PROTOTYPE {currentMeta.key} · {currentMeta.name}
        </div>
        <div className="text-xs font-semibold text-amber-200">{stateLabel}</div>
      </div>
      <button type="button" onClick={() => cycle(1)} className="whitespace-nowrap rounded-full px-2 py-1 text-sm font-semibold hover:bg-white/10" aria-label="Next layout">
        →
      </button>
    </div>
  );
}
