import { ArrowRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { motion, useAnimate, useMotionValue, useSpring, useTransform, type MotionValue } from "motion/react";
import type { IntroWorld, Rect } from "../intro/world";

// The hand holding the glass (2180 x 1854 px, arm off to the bottom right) and its lens.
const HAND = { w: 2180, h: 1854, cx: 212, cy: 217, r: 181 };

type Phase = "loading" | "idle" | "walking" | "inside" | "leaving";

function useViewport() {
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return vp;
}

export function Intro({ onDone }: { onDone: () => void }) {
  const vp = useViewport();
  const [phase, setPhase] = useState<Phase>("loading");
  const [scope, animate] = useAnimate();
  const canvas = useRef<HTMLCanvasElement>(null);
  const world = useRef<IntroWorld | null>(null);
  const started = useRef(false);
  const [rects, setRects] = useState<Rect[] | null>(null);

  const finish = useCallback(() => {
    try { sessionStorage.setItem("bl_intro_seen", "1"); } catch { /* storage can be blocked */ }
    onDone();
  }, [onDone]);

  // Build the 3D scene. If WebGL is not available, go straight to the site.
  useEffect(() => {
    let alive = true;
    import("../intro/world")
      .then(async ({ IntroWorld }) => {
        if (!alive || !canvas.current) return;
        const w = new IntroWorld(canvas.current);
        world.current = w;
        w.setSize(window.innerWidth, window.innerHeight);
        w.setHolograms({ map: drawMassachusetts });
        maReady.then(() => w.setHolograms({ map: drawMassachusetts }));
        await w.ready;
        if (!alive) return;
        w.start();
        setPhase("idle");
      })
      .catch(() => alive && finish());
    return () => { alive = false; world.current?.dispose(); world.current = null; };
  }, [finish]);
  useEffect(() => { world.current?.setSize(vp.w, vp.h); }, [vp]);

  // Looking around: the view turns toward the pointer; the hand only drifts and tilts.
  const nx = useMotionValue(0);
  const ny = useMotionValue(0);
  const snx = useSpring(nx, { stiffness: 140, damping: 22, mass: 0.8 });
  const sny = useSpring(ny, { stiffness: 140, damping: 22, mass: 0.8 });
  const lensR = Math.max(60, Math.min(130, vp.w * 0.08));
  const hs = lensR / HAND.r;
  const hx = useTransform(snx, (v) => vp.w * 0.6 + v * vp.w * 0.08);
  const hy = useTransform(sny, (v) => vp.h * 0.52 + v * vp.h * 0.07);
  const tilt = useTransform(snx, (v) => v * 6);
  const handX = useOffset(hx, HAND.cx * hs);
  const handY = useOffset(hy, HAND.cy * hs);
  useEffect(() => {
    const sync = () => world.current?.setLens(phase === "idle", hx.get(), hy.get(), lensR);
    const offs = [hx.on("change", sync), hy.on("change", sync)];
    sync();
    return () => offs.forEach((f) => f());
  }, [hx, hy, lensR, phase]);
  useEffect(() => {
    const ux = nx.on("change", (v) => { if (world.current) world.current.look.x = v; });
    const uy = ny.on("change", (v) => { if (world.current) world.current.look.y = v; });
    return () => { ux(); uy(); };
  }, [nx, ny]);

  const skip = useCallback(async () => {
    if (phase === "leaving") return;
    setPhase("leaving");
    await animate(scope.current, { opacity: 0 }, { duration: 0.35 });
    finish();
  }, [phase, animate, scope, finish]);

  const go = useCallback(async () => {
    const w = world.current;
    if (started.current || !w) return;
    started.current = true;
    nx.set(0); ny.set(0);
    setPhase("walking");
    w.setLens(false);
    animate("[data-hand]", { y: vp.h * 0.9, rotate: 18, opacity: 0 }, { duration: 0.7, ease: "easeIn" });

    await w.climb();
    // a short burst of light as the doors swing open, gone before you walk in
    animate("[data-exposure]", { opacity: [0, 0.45, 0] }, { duration: 1.3, times: [0, 0.4, 1], ease: "easeInOut" });
    await w.openDoors();
    await w.enter();
    setPhase("inside");

    // your hand comes up and presses the button
    await w.reach();
    await w.press();
    await w.retract();

    // the holograms leave the hall and become the page's panels
    setRects(w.panelRects());
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    w.hideHolograms();
    await animate("[data-hold]", { opacity: 1 }, { duration: 0.35 });
    animate("[data-canvas]", { opacity: 0 }, { duration: 1.0, ease: "easeInOut" });
    animate("[data-paper]", { opacity: 1 }, { duration: 1.0, ease: "easeInOut" });
    const realHeader = document.querySelector<HTMLElement>("[data-intro-header]");
    const hh = realHeader ? realHeader.getBoundingClientRect().height : 64;
    animate("[data-header]", { y: 0, height: hh }, { duration: 0.6, delay: 0.25, ease: "easeOut" });
    const layout = [0, 1, 2].map((i) => {
      const r = document.querySelector<HTMLElement>(`[data-intro-target="${i}"]`)?.getBoundingClientRect();
      return r && r.width > 0 && r.top < vp.h ? { left: r.left, top: r.top, width: r.width, height: r.height } : { left: vp.w * 0.04, top: vp.h * (0.25 + i * 0.2), width: vp.w * 0.3, height: vp.h * 0.16 };
    });
    animate("[data-panel-art]", { opacity: 0 }, { duration: 0.45, delay: 0.85 });
    await Promise.all(
      layout.map((l, i) =>
        animate(`[data-panel="${i}"]`, { ...l, borderColor: "#e6ded3", backgroundColor: "#ffffff", boxShadow: "0 0 0 rgba(0,0,0,0)" }, { duration: 1.2, ease: [0.65, 0, 0.35, 1], delay: i * 0.08 }),
      ),
    );
    setPhase("leaving");
    await animate(scope.current, { opacity: 0 }, { duration: 0.45, ease: "easeOut" });
    finish();
  }, [animate, vp, finish, scope, nx, ny]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") skip();
      else if ((e.key === "Enter" || e.key === " ") && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        go();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, skip]);

  const idle = phase === "idle";

  return (
    <div
      ref={scope}
      className="fixed inset-0 z-[100] overflow-hidden bg-[#9cc1ea]"
      style={{ cursor: idle ? "pointer" : "default" }}
      onPointerMove={(e) => { if (idle) { nx.set((e.clientX / vp.w) * 2 - 1); ny.set((e.clientY / vp.h) * 2 - 1); } }}
      onClick={() => idle && go()}
      role="dialog"
      aria-label="BailLens intro. Press Enter to start or Escape to skip."
    >
      <canvas ref={canvas} data-canvas className="absolute inset-0 h-full w-full" />
      <motion.div data-paper initial={{ opacity: 0 }} className="pointer-events-none absolute inset-0 bg-[#f7f2ec]" />

      {/* brightness that blooms as the doors open and as you walk through */}
      <motion.div data-exposure initial={{ opacity: 0 }} className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(circle at 50% 45%, #ffffff 0%, #fff6e2 40%, rgba(255,240,210,.75) 100%)" }} />

      {/* the holograms, now on the page, moving into the dashboard */}
      <motion.div data-header initial={{ y: -90 }} className="absolute inset-x-0 top-0 flex h-16 items-center gap-2 px-[3.6%] text-lg font-bold text-white" style={{ background: "var(--bl-header)" }}>
        <img src="/logo.webp" alt="" className="size-9" />
        BailLens
      </motion.div>
      {rects?.map((r, i) => (
        <motion.div
          key={i}
          data-panel={i}
          initial={false}
          className="absolute overflow-hidden rounded-lg border p-[0.6%]"
          style={{ ...r, borderColor: "rgba(205,225,255,.95)", backgroundColor: "rgba(190,210,245,.25)", boxShadow: "0 0 26px rgba(120,170,255,.75)" }}
        >
          <motion.div data-hold data-panel-art className="h-full w-full" initial={{ opacity: 1 }}>
            {i === 0 && <MaShape />}
            {i === 1 && (
              <div className="flex h-full items-end gap-[6%] p-[6%]">
                {[32, 50, 42, 72, 60, 85].map((h, j) => <span key={j} className="flex-1 rounded-sm bg-[#809fd0]" style={{ height: `${h}%` }} />)}
              </div>
            )}
            {i === 2 && (
              <svg viewBox="0 0 100 100" className="h-full w-full">
                <circle cx="50" cy="54" r="30" fill="none" stroke="#c5d4ec" strokeWidth="13" />
                <circle cx="50" cy="54" r="30" fill="none" stroke="#4a6aa3" strokeWidth="13" strokeDasharray="132 189" transform="rotate(-90 50 54)" />
              </svg>
            )}
          </motion.div>
        </motion.div>
      ))}

      {/* the hand with the magnifying glass; the 3D scene draws the zoomed view inside the lens */}
      <motion.div data-hand className="pointer-events-none absolute inset-0" style={{ opacity: phase === "loading" ? 0 : 1 }}>
        <motion.img
          src="/intro/hand.webp"
          alt=""
          draggable={false}
          className="pointer-events-none absolute left-0 top-0 max-w-none select-none drop-shadow-[0_12px_18px_rgba(0,0,0,.28)]"
          style={{ width: HAND.w * hs, height: HAND.h * hs, x: handX, y: handY, rotate: tilt, transformOrigin: `${HAND.cx * hs}px ${HAND.cy * hs}px` }}
        />
      </motion.div>

      {/* the title card: the BailLens mark at the top left, fading into the scene, and the tagline at the bottom */}
      <motion.div
        className="pointer-events-none absolute inset-0"
        initial={{ opacity: 0 }}
        animate={{ opacity: idle || phase === "loading" ? 1 : 0 }}
        transition={{ duration: idle || phase === "loading" ? 0.8 : 0.45 }}
      >
        {/* while the courthouse loads, a navy backdrop so the title card stands on its own */}
        <motion.div className="absolute inset-0" initial={{ opacity: 1 }} animate={{ opacity: phase === "loading" ? 1 : 0 }} transition={{ duration: 0.9 }} style={{ background: "radial-gradient(ellipse at 30% 20%, #16295a 0%, #0b1838 60%, #070f26 100%)" }} />
        {TITLE === "center" ? (
          <div className="absolute inset-0" style={{ background: "radial-gradient(ellipse 48% 44% at 50% 0%, rgba(8,20,52,.95) 0%, rgba(8,20,52,.7) 45%, rgba(8,20,52,0) 100%)" }} />
        ) : TITLE === "corner" ? (
          <div className="absolute inset-0" style={{ background: "radial-gradient(ellipse 70% 62% at 0% 100%, rgba(8,20,52,.95) 0%, rgba(8,20,52,.72) 40%, rgba(8,20,52,0) 100%)" }} />
        ) : (
          <div className="absolute inset-0" style={{ background: "radial-gradient(ellipse 62% 58% at 0% 0%, rgba(8,20,52,.94) 0%, rgba(8,20,52,.72) 38%, rgba(8,20,52,0) 100%)" }} />
        )}
        <div className="absolute inset-x-0 bottom-0 h-[34%]" style={{ background: "linear-gradient(to top, rgba(8,20,52,.82), rgba(8,20,52,.45) 45%, rgba(8,20,52,0))" }} />
        <motion.div
          className={
            TITLE === "center"
              ? "absolute inset-x-0 top-[3.5%] flex flex-col items-center gap-[0.6vh]"
              : TITLE === "corner"
                ? "absolute bottom-[7.5rem] left-[4.5%] flex flex-col items-start gap-3"
                : "absolute left-[4.5%] top-[6%] flex items-center gap-[1.4vw]"
          }
          initial={{ opacity: 0, y: TITLE === "corner" ? 10 : -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.9, ease: [0.2, 0.7, 0.2, 1] }}
        >
          <div className={TITLE === "corner" ? "flex items-center gap-[1.2vw]" : "contents"}>
            <img src="/intro/title-icon.webp" alt="" className={`${TITLE === "center" ? "h-[clamp(70px,12vw,140px)]" : "h-[clamp(64px,11vw,132px)]"} w-auto drop-shadow-[0_6px_14px_rgba(0,0,0,.35)]`} />
            <span className={`${TITLE === "center" ? "" : "-ml-[0.6vw]"} font-[family-name:var(--bl-serif)] text-[clamp(40px,7vw,88px)] font-semibold leading-none tracking-tight text-[#f5ead6] [text-shadow:0_2px_12px_rgba(0,0,0,.35)]`}>
              Ba<span className="text-[#d9ab4e]">i</span>lLens
            </span>
          </div>
          {TITLE === "corner" && (
            <div className="flex items-center gap-3">
              <span className="h-px w-10 bg-[#d9ab4e]" />
              <span className="text-[clamp(11px,1.15vw,15px)] font-semibold uppercase tracking-[0.28em] text-[#f5ead6]">Public bail data dashboard</span>
            </div>
          )}
        </motion.div>
      </motion.div>
      {TITLE !== "corner" && (
        <motion.div
          className="pointer-events-none absolute inset-x-0 bottom-[4.75rem] flex items-center justify-center gap-3"
          initial={{ opacity: 0 }}
          animate={{ opacity: idle || phase === "loading" ? 1 : 0 }}
          transition={{ delay: idle || phase === "loading" ? 0.3 : 0, duration: 0.5 }}
        >
          <span className="h-px w-[clamp(28px,6vw,80px)] bg-[#d9ab4e]" />
          <span className="text-[clamp(11px,1.15vw,15px)] font-semibold uppercase tracking-[0.28em] text-[#f5ead6]">Public bail data dashboard</span>
          <span className="h-px w-[clamp(28px,6vw,80px)] bg-[#d9ab4e]" />
        </motion.div>
      )}

      <motion.p
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: idle || phase === "loading" ? 1 : 0, y: 0 }}
        transition={{ delay: idle ? 0.6 : 0, duration: 0.4 }}
        className="pointer-events-none absolute bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap text-center text-base font-semibold tracking-wide text-white [text-shadow:0_1px_2px_rgba(0,0,0,.55),0_0_18px_rgba(0,0,0,.35)]"
      >
        {phase === "loading" ? "Loading" : "Click anywhere to start"}
      </motion.p>

      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); skip(); }}
        className="group absolute right-4 top-3 z-10 inline-flex items-center gap-1 px-1 py-1 text-sm font-semibold text-white/90 [text-shadow:0_1px_3px_rgba(0,0,0,.6)] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
      >
        Skip
        <ArrowRight className="size-4 drop-shadow-[0_1px_2px_rgba(0,0,0,.6)] transition-transform group-hover:translate-x-0.5" aria-hidden />
      </button>
    </div>
  );
}

// The hand is placed so the centre of its lens sits on the point.
function useOffset(v: MotionValue<number>, offset: number) {
  const out = useMotionValue(v.get() - offset);
  useEffect(() => v.on("change", (n) => out.set(n - offset)), [v, offset, out]);
  return out;
}

// Massachusetts from the site's own map file, for the hologram and the panel.
let maPaths: { d: string; box: [number, number, number, number] } | null = null;
// Title card layout. The default is the mark at the lower left; ?title=top or ?title=center shows the others.
const TITLE = typeof location !== "undefined" ? new URLSearchParams(location.search).get("title") ?? "corner" : "corner";

const maReady = fetch("/maps/counties/MA.json")
  .then((r) => r.json())
  .then((f) => {
    const ds: string[] = f.features.map((x: { d: string }) => x.d);
    const nums = ds.join(" ").match(/-?\d+(\.\d+)?/g)!.map(Number);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i + 1 < nums.length; i += 2) { x0 = Math.min(x0, nums[i]); x1 = Math.max(x1, nums[i]); y0 = Math.min(y0, nums[i + 1]); y1 = Math.max(y1, nums[i + 1]); }
    maPaths = { d: ds.join(" "), box: [x0, y0, x1 - x0, y1 - y0] };
  })
  .catch(() => {});

function drawMassachusetts(g: CanvasRenderingContext2D, W: number, H: number) {
  if (!maPaths) return;
  const [x0, y0, bw, bh] = maPaths.box;
  const k = Math.min((W - 120) / bw, (H - 170) / bh);
  g.save();
  g.translate((W - bw * k) / 2 - x0 * k, 60 + (H - 130 - bh * k) / 2 - y0 * k);
  g.scale(k, k);
  const p = new Path2D(maPaths.d);
  g.fillStyle = "rgba(150,182,245,.92)"; g.fill(p);
  g.strokeStyle = "rgba(235,242,255,.95)"; g.lineWidth = 3 / k; g.stroke(p);
  g.restore();
  g.fillStyle = "rgba(220,232,255,.7)"; g.fillRect(40, H - 50, W * 0.45, 10); g.fillRect(40, H - 30, W * 0.3, 10);
}

function MaShape() {
  const [shape, setShape] = useState(maPaths);
  useEffect(() => { if (!shape) maReady.then(() => setShape(maPaths)); }, [shape]);
  if (!shape) return null;
  return (
    <svg viewBox={shape.box.join(" ")} className="h-full w-full" preserveAspectRatio="xMidYMid meet">
      <path d={shape.d} fill="#809fd0" stroke="#ffffff" strokeWidth="1.5" />
    </svg>
  );
}
