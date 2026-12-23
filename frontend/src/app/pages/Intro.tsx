import { useCallback, useEffect, useRef, useState } from "react";
import { motion, stagger, useAnimate, useMotionValue, useSpring, useTransform, type MotionValue } from "motion/react";

// Positions in the courthouse picture (1671 x 941 px).
const IMG = { w: 1671, h: 941 };
const DOOR = { l: 682, m: 834, r: 988, t: 506, b: 801 };
const DOOR_C = { x: (DOOR.l + DOOR.r) / 2, y: (DOOR.t + DOOR.b) / 2 };
// The hand picture (2180 x 1854 px, arm extended off to the bottom right) and its lens.
const HAND = { w: 2180, h: 1854, cx: 212, cy: 217, r: 181 };
const ZOOM = 1.9; // how much the glass magnifies
// The hall inside (1672 x 941 px): the base of the projector,
// and the three holograms that turn into the dashboard.
const HALL = { w: 1672, h: 941 };
const BEAM = { x: 860, y: 690 };
const HOLO = [
  { kind: "map", x: 693, y: 318, w: 262, h: 229 },
  { kind: "bars", x: 510, y: 383, w: 160, h: 145 },
  { kind: "donut", x: 1145, y: 325, w: 130, h: 120 },
] as const;
// Inside, you come in looking at the far end of the hall, then walk over to the button
// stand on the left, turning toward it, until your hand is on the button.
const ROOM_START = { k: 1.65, x: 960, y: 450 };
const ROOM_END = { k: 1.25, x: 720, y: 560 };

type Phase = "idle" | "walking" | "opening" | "entering" | "inside" | "leaving";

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
  const [phase, setPhase] = useState<Phase>("idle");
  const [scope, animate] = useAnimate();
  const started = useRef(false);

  // The courthouse covers the screen like a background photo.
  // Larger than the screen, so looking around and the bobbing camera never show an edge.
  const s = Math.max(vp.w / IMG.w, vp.h / IMG.h) * 1.14;
  const ox = (vp.w - IMG.w * s) / 2;
  const oy = (vp.h - IMG.h * s) / 2;
  const door = { x: ox + DOOR_C.x * s, y: oy + DOOR_C.y * s };

  // The hall covers the screen too. A view of it is a zoom and the hall point at the
  // centre of the screen, kept inside the picture so no edge ever shows.
  const hs2 = Math.max(vp.w / HALL.w, vp.h / HALL.h);
  const hox = (vp.w - HALL.w * hs2) / 2;
  const hoy = (vp.h - HALL.h * hs2) / 2;
  const view = (v: { k: number; x: number; y: number }) => {
    const hw = vp.w / (2 * hs2 * v.k), hh = vp.h / (2 * hs2 * v.k);
    return { k: v.k, x: Math.min(HALL.w - hw, Math.max(hw, v.x)), y: Math.min(HALL.h - hh, Math.max(hh, v.y)) };
  };
  const roomStart = view(ROOM_START);
  const roomEnd = view(ROOM_END);
  const toFrame0 = (v: { k: number; x: number; y: number }) => {
    const f = toFrames([{ k: v.k, ax: vp.w / 2, ay: vp.h / 2, px: hox + v.x * hs2, py: hoy + v.y * hs2 }], vp.w, vp.h);
    return { scale: f.scale[0], x: f.x[0], y: f.y[0] };
  };
  const onScreen = (px: number, py: number) => ({
    x: vp.w / 2 + roomEnd.k * hs2 * (px - roomEnd.x),
    y: vp.h / 2 + roomEnd.k * hs2 * (py - roomEnd.y),
  });

  // Glass size follows the screen; the hand is scaled so its lens matches.
  const lensR = Math.max(64, Math.min(140, vp.w * 0.085));
  const hs = lensR / HAND.r;
  // Moving the mouse turns your head: the whole view pans toward the pointer, softly.
  // The hand with the glass only drifts a little and tilts, the way a held hand would.
  const nx = useMotionValue(0);
  const ny = useMotionValue(0);
  const snx = useSpring(nx, { stiffness: 90, damping: 20, mass: 0.9 });
  const sny = useSpring(ny, { stiffness: 90, damping: 20, mass: 0.9 });
  const lookX = useTransform(snx, (v) => -v * vp.w * 0.05);
  const lookY = useTransform(sny, (v) => -v * vp.h * 0.035);
  const x = useTransform(snx, (v) => vp.w * 0.6 + v * vp.w * 0.06);
  const y = useTransform(sny, (v) => vp.h * 0.5 + v * vp.h * 0.06);
  const tilt = useTransform(snx, (v) => v * 6);
  const [lens, setLens] = useState({ x: vp.w * 0.6, y: vp.h * 0.5, lx: 0, ly: 0 });
  useEffect(() => {
    const read = () => setLens({ x: x.get(), y: y.get(), lx: lookX.get(), ly: lookY.get() });
    const offs = [x.on("change", read), y.on("change", read), lookX.on("change", read), lookY.on("change", read)];
    read();
    return () => offs.forEach((f) => f());
  }, [x, y, lookX, lookY]);

  const finish = useCallback(() => {
    try { sessionStorage.setItem("bl_intro_seen", "1"); } catch { /* storage can be blocked */ }
    onDone();
  }, [onDone]);

  const skip = useCallback(async () => {
    if (phase === "leaving") return;
    setPhase("leaving");
    await animate(scope.current, { opacity: 0 }, { duration: 0.35 });
    finish();
  }, [phase, animate, scope, finish]);

  const go = useCallback(async () => {
    if (started.current) return;
    started.current = true;
    nx.set(0); ny.set(0); // face the doors again as you start walking
    setPhase("walking");
    const cam = "[data-camera]";
    // Fill the screen with the doors: their height becomes ~88% of the viewport.
    const kDoor = (0.88 * vp.h) / ((DOOR.b - DOOR.t) * s);
    animate("[data-hand]", { y: vp.h * 0.9, rotate: 18, opacity: 0 }, { duration: 0.7, ease: "easeIn" });
    animate("[data-prompt]", { opacity: 0 }, { duration: 0.25 });
    // Climb the stairs one at a time (each stair edge drops out under you), stumble once,
    // step onto the landing, then walk the last few paces to the doors.
    const climb = climbPath({ vw: vp.w, vh: vp.h, s, oy, door, kDoor });
    await animate(cam, climb.frames, { duration: climb.duration, ease: "linear", times: climb.times });
    await animate("[data-hold]", { opacity: 1 }, { duration: 0.25 });
    setPhase("opening");
    // A crack of light at the seam, then the doors swing in and light pours down the steps.
    await animate("[data-seam]", { opacity: [0, 1] }, { duration: 0.35 });
    animate("[data-rays]", { opacity: 1 }, { duration: 1.1, ease: "easeOut" });
    animate("[data-exposure]", { opacity: 0.35 }, { duration: 1.2 });
    animate("[data-seam]", { opacity: 0 }, { duration: 0.6, delay: 0.4 });
    animate("[data-door-left]", { rotateY: -108 }, { duration: 1.5, ease: [0.5, 0, 0.2, 1] });
    await animate("[data-door-right]", { rotateY: 108 }, { duration: 1.5, ease: [0.5, 0, 0.2, 1] });

    // Walk through the light. The hall fades in while you are still in the doorway,
    // and your last steps carry on inside, so there is no cut.
    setPhase("entering");
    animate("[data-exposure]", { opacity: 0.9 }, { duration: 0.8, ease: "easeIn" });
    const through = throughPath({ vw: vp.w, vh: vp.h, door, kDoor });
    animate(cam, through.frames, { duration: 1.0, ease: "linear", times: through.times });
    const inside = hallPath({ vw: vp.w, vh: vp.h, hs2, hox, hoy, from: roomStart, to: roomEnd });
    animate("[data-room-cam]", inside.frames, { duration: 2.6, ease: "linear", times: inside.times, delay: 0.55 });
    animate("[data-room]", { opacity: 1 }, { duration: 0.6, delay: 0.55, ease: "easeInOut" });
    await animate("[data-exposure]", { opacity: [0.9, 0.9, 0] }, { duration: 1.6, delay: 0.8, times: [0, 0.25, 1], ease: "easeOut" });
    setPhase("inside");
    await animate("[data-hold]", { opacity: 1 }, { duration: 0.85 });
    // Press: you lean in a touch as the button goes down, the projector flares, the holograms sharpen.
    const pressed = toFrames(
      [0, 0.45, 1].map((q) => {
        const lean = Math.sin(Math.PI * q);
        return { k: roomEnd.k * (1 + 0.025 * lean), ax: vp.w / 2, ay: vp.h / 2, px: hox + roomEnd.x * hs2, py: hoy + roomEnd.y * hs2, dy: vp.h * 0.012 * lean };
      }),
      vp.w, vp.h,
    );
    animate("[data-room-cam]", pressed, { duration: 0.45, ease: "easeInOut" });
    animate("[data-beam]", { opacity: [0, 1, 0.55], scaleY: [0.2, 1.1, 1] }, { duration: 0.8, ease: "easeOut" });
    animate("[data-panel]", { opacity: 1, y: 0, scale: 1 }, { duration: 0.6, delay: stagger(0.15, { startDelay: 0.25 }), ease: "easeOut" });
    await animate("[data-hold]", { opacity: 1 }, { duration: 1.5 });

    // The panels become the dashboard: they move into its layout and the room fades away.
    animate("[data-room-scene]", { opacity: 0, scale: 1.05 }, { duration: 1.1, ease: "easeInOut" });
    // The panels land exactly on the real page's boxes underneath, so the hand-off is invisible.
    const realHeader = document.querySelector<HTMLElement>("[data-intro-header]");
    const hh = realHeader ? realHeader.getBoundingClientRect().height : 64;
    animate("[data-header]", { y: 0, height: hh }, { duration: 0.6, delay: 0.2, ease: "easeOut" });
    const fallback = [
      { left: "3.6%", top: "24%", width: "66%", height: "72%" },
      { left: "72%", top: "24%", width: "24.4%", height: "17%" },
      { left: "72%", top: "44%", width: "24.4%", height: "32%" },
    ];
    const layout = fallback.map((f, i) => {
      const el = document.querySelector<HTMLElement>(`[data-intro-target="${i}"]`);
      const r = el?.getBoundingClientRect();
      return r && r.width > 0 && r.top < vp.h ? { left: r.left, top: r.top, width: r.width, height: r.height } : f;
    });
    animate("[data-hold]", { opacity: 0 }, { duration: 0.5, delay: 0.85 });
    await Promise.all(
      layout.map((l, i) =>
        animate(`[data-panel="${i}"]`, { ...l, borderColor: "#e6ded3", backgroundColor: "#ffffff", boxShadow: "0 0 0 rgba(0,0,0,0)", backdropFilter: "blur(0px)" }, { duration: 1.2, ease: [0.65, 0, 0.35, 1], delay: i * 0.08 }),
      ),
    );
    setPhase("leaving");
    await animate(scope.current, { opacity: 0 }, { duration: 0.45, ease: "easeOut" });
    finish();
  }, [animate, door.x, door.y, s, vp, finish, scope]);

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
  const bg = "url(/intro/courthouse.webp)";

  return (
    <div
      ref={scope}
      className="fixed inset-0 z-[100] overflow-hidden bg-[#e6ded4]"
      style={{ cursor: idle ? "pointer" : "default" }}
      onPointerMove={(e) => { if (idle) { nx.set((e.clientX / vp.w) * 2 - 1); ny.set((e.clientY / vp.h) * 2 - 1); } }}
      onClick={() => idle && go()}
      role="dialog"
      aria-label="BailLens intro. Press Enter to go inside or Escape to skip."
    >
      {/* the camera: everything that zooms toward the doors */}
      <motion.div data-look className="absolute inset-0" style={{ x: lookX, y: lookY }}>
      <motion.div data-camera className="absolute inset-0 will-change-transform" style={{ transformOrigin: `${vp.w / 2}px ${vp.h / 2}px` }}>
        <div className="absolute" style={{ left: ox, top: oy, width: IMG.w, height: IMG.h, transform: `scale(${s})`, transformOrigin: "0 0" }}>
          <img src="/intro/courthouse.webp" alt="" className="absolute inset-0 h-full w-full select-none" draggable={false} />
          {/* what is behind the doors: the hall, bright with light */}
          <div className="absolute overflow-hidden bg-white" style={{ left: DOOR.l, top: DOOR.t, width: DOOR.r - DOOR.l, height: DOOR.b - DOOR.t }}>
            <img src="/intro/hall.webp" alt="" draggable={false} className="absolute inset-0 h-full w-full select-none object-cover" style={{ objectPosition: "52% 50%" }} />
            <div className="absolute inset-0" style={{ background: "radial-gradient(ellipse at 50% 55%, rgba(255,255,255,.7), rgba(255,246,220,.3) 60%, rgba(255,250,235,.15) 100%)" }} />
          </div>
          {/* the two doors, cut from the picture, swing inward */}
          <div className="absolute" style={{ left: DOOR.l, top: DOOR.t, width: DOOR.r - DOOR.l, height: DOOR.b - DOOR.t, perspective: 700 }}>
            <Door side="left" />
            <Door side="right" />
            {/* the first crack of light between the doors */}
            <motion.div data-seam initial={{ opacity: 0 }} className="absolute top-0 h-full w-[6px] -translate-x-1/2" style={{ left: "50%", background: "#fffbe8", boxShadow: "0 0 18px 8px rgba(255,236,180,.9)" }} />
          </div>
          {/* light pouring out of the doorway and down the steps */}
          <motion.div
            data-rays
            initial={{ opacity: 0 }}
            className="pointer-events-none absolute"
            style={{
              left: DOOR.l - 520,
              top: DOOR.t - 60,
              width: DOOR.r - DOOR.l + 1040,
              height: IMG.h - DOOR.t + 60,
              mixBlendMode: "screen",
              background:
                "conic-gradient(from 180deg at 50% 22%, rgba(255,240,200,0) 118deg, rgba(255,244,210,.55) 140deg, rgba(255,250,230,.0) 150deg, rgba(255,246,215,.65) 162deg, rgba(255,250,230,.1) 172deg, rgba(255,247,220,.7) 180deg, rgba(255,250,230,.1) 188deg, rgba(255,246,215,.65) 198deg, rgba(255,250,230,0) 210deg, rgba(255,244,210,.55) 220deg, rgba(255,240,200,0) 242deg)",
              WebkitMaskImage: "radial-gradient(ellipse 55% 85% at 50% 22%, #000 35%, transparent 100%)",
              maskImage: "radial-gradient(ellipse 55% 85% at 50% 22%, #000 35%, transparent 100%)",
            }}
          >
            {Array.from({ length: 14 }, (_, i) => (
              <span
                key={i}
                className="intro-mote absolute rounded-full bg-white"
                style={{ left: `${38 + ((i * 37) % 26)}%`, top: `${20 + ((i * 53) % 60)}%`, width: 3 + (i % 3), height: 3 + (i % 3), animationDelay: `${(i % 7) * 0.4}s` }}
              />
            ))}
          </motion.div>
        </div>
      </motion.div>

      </motion.div>

      {/* warm brightness that blooms as the doors open */}
      <motion.div data-exposure initial={{ opacity: 0 }} className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(circle at ${door.x}px ${door.y}px, #ffffff 0%, #fff3d2 35%, rgba(255,236,190,.6) 70%, rgba(255,236,190,.35) 100%)` }} />

      {/* inside the hall: the room, the floating data panels, and the dashboard they become */}
      <motion.div data-room initial={{ opacity: 0 }} className="pointer-events-none absolute inset-0 bg-[#f7f2ec]">
        <motion.div data-room-scene className="absolute inset-0">
          <motion.div data-room-cam className="absolute inset-0" style={{ transformOrigin: "50% 50%", ...toFrame0(roomStart) }}>
            <img src="/intro/hall.webp" alt="" draggable={false} className="absolute max-w-none select-none" style={{ left: hox, top: hoy, width: HALL.w * hs2, height: HALL.h * hs2 }} />
            {/* the projector beam flaring up from the floor */}
            <motion.div data-beam initial={{ opacity: 0 }} className="absolute" style={{ left: hox + (BEAM.x - 260) * hs2, top: hoy + (BEAM.y - 560) * hs2, width: 520 * hs2, height: 600 * hs2, transformOrigin: "50% 93%", mixBlendMode: "screen", background: "radial-gradient(ellipse 50% 8% at 50% 93%, rgba(230,240,255,.95), rgba(140,180,255,0) 100%), linear-gradient(to top, rgba(150,190,255,.55), rgba(150,190,255,0) 85%)", WebkitMaskImage: "linear-gradient(to right, transparent, #000 30%, #000 70%, transparent)", maskImage: "linear-gradient(to right, transparent, #000 30%, #000 70%, transparent)" }} />
          </motion.div>
        </motion.div>
        <motion.div data-header initial={{ y: -90 }} className="absolute inset-x-0 top-0 flex h-16 items-center gap-2 bg-[linear-gradient(100deg,#3d5684,#2e3c5a_55%,#283550)] px-[3.6%] text-lg font-extrabold text-white">
          <img src="/logo.webp" alt="" className="size-9" />
          BailLens
        </motion.div>
        <div className="absolute inset-0" style={{ perspective: 1200 }}>
          {HOLO.map((p, i) => {
            const a = onScreen(p.x, p.y);
            const b = onScreen(p.x + p.w, p.y + p.h);
            return (
            <motion.div
              key={i}
              data-panel={i}
              initial={{ opacity: 0, y: 10, scale: 0.96 }}
              className="absolute overflow-hidden rounded-lg border p-[0.8%]"
              style={{
                left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y,
                borderColor: "rgba(205,225,255,.95)",
                backgroundColor: "rgba(190,210,245,.42)",
                boxShadow: "0 0 26px rgba(120,170,255,.75), inset 0 0 18px rgba(255,255,255,.35)",
                backdropFilter: "blur(6px)",
              }}
            >
              <motion.div data-hold className="h-full w-full" initial={{ opacity: 1 }}>
                {p.kind === "map" && <MaShape />}
                {p.kind === "bars" && (
                  <div className="flex h-full items-end gap-[6%]">
                    {[38, 62, 48, 84, 70, 55].map((h, j) => <span key={j} className="flex-1 rounded-sm bg-[#5f83bd]" style={{ height: `${h}%` }} />)}
                  </div>
                )}
                {p.kind === "donut" && (
                  <svg viewBox="0 0 100 100" className="h-full w-full">
                    <circle cx="50" cy="50" r="34" fill="none" stroke="#e1e9f6" strokeWidth="14" />
                    <circle cx="50" cy="50" r="34" fill="none" stroke="#4a6aa3" strokeWidth="14" strokeDasharray="150 214" transform="rotate(-90 50 50)" />
                  </svg>
                )}
              </motion.div>
            </motion.div>
            );
          })}
        </div>
      </motion.div>

      {/* the magnifying glass: a zoomed copy of the courthouse under the lens */}
      {idle && (
        <div
          aria-hidden
          className="pointer-events-none absolute rounded-full"
          style={{
            left: lens.x - lensR,
            top: lens.y - lensR,
            width: lensR * 2,
            height: lensR * 2,
            backgroundImage: bg,
            backgroundSize: `${IMG.w * s * ZOOM}px ${IMG.h * s * ZOOM}px`,
            backgroundPosition: `${lensR - (lens.x - lens.lx - ox) * ZOOM}px ${lensR - (lens.y - lens.ly - oy) * ZOOM}px`,
            boxShadow: "inset 0 0 24px rgba(22,46,81,.35)",
          }}
        />
      )}
      <motion.div data-hand className="pointer-events-none absolute inset-0">
      <motion.img
        src="/intro/hand.webp"
        alt=""
        draggable={false}
        className="pointer-events-none absolute left-0 top-0 max-w-none select-none drop-shadow-[0_12px_18px_rgba(0,0,0,.28)]"
        style={{ width: HAND.w * hs, height: HAND.h * hs, x: useTransformLeft(x, HAND.cx * hs), y: useTransformLeft(y, HAND.cy * hs), rotate: tilt, transformOrigin: `${HAND.cx * hs}px ${HAND.cy * hs}px` }}
      />
      </motion.div>

      <motion.p
        data-prompt
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.8, duration: 0.5 }}
        className="pointer-events-none absolute bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap text-center text-base font-semibold tracking-wide text-white [text-shadow:0_1px_2px_rgba(0,0,0,.55),0_0_18px_rgba(0,0,0,.35)]"
      >
        Click anywhere to start
      </motion.p>

      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); skip(); }}
        className="absolute right-4 top-4 z-10 rounded-full bg-white/85 px-4 py-2 text-sm font-semibold text-[#2e3c5a] shadow hover:bg-white"
        style={{ cursor: "pointer" }}
      >
        Skip intro
      </button>
    </div>
  );
}

// A first-person walk as camera keyframes. The view moves forward at walking pace
// (slower to start and to arrive), the head dips on every footfall, sways left and right
// with each foot, rises a stair at a time, and stumbles once if asked.
function walkPath(o: {
  steps: number; endScale: number; tx: number; ty: number; vw: number; vh: number;
  startScale?: number; stumbleAt?: number; from?: { scale: number; x: number; y: number };
  settle?: boolean; slowIn?: boolean; stairs?: boolean;
}) {
  const n = o.steps * 12;
  const s0 = o.from?.scale ?? o.startScale ?? 1;
  const x0 = o.from?.x ?? 0;
  const y0 = o.from?.y ?? 0;
  const s1 = o.from ? o.from.scale * o.endScale : o.endScale;
  const x1 = o.from ? x0 + o.tx : o.tx;
  const y1 = o.from ? y0 + o.ty : o.ty;
  const bob = o.vh * 0.011, rise = o.stairs === false ? 0 : o.vh * 0.016, sway = o.vw * 0.005;
  const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const scale: number[] = [], x: number[] = [], y: number[] = [], rotate: number[] = [], times: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    // forward progress: eases in and out unless told otherwise
    const p = o.slowIn === false ? 1 - (1 - t) * (1 - t) * 0.6 - (1 - t) * 0.4 : t - Math.sin(2 * Math.PI * t) / (2 * Math.PI) * 0.45;
    const step = Math.min(o.steps - 1, Math.floor(t * o.steps));
    const u = t * o.steps - step; // 0 at a footfall, 1 at the next
    // motion fades out on the last stretch so the walk ends exactly on its mark
    const live = o.settle === false ? 1 : 1 - smooth(0.8, 1, t);
    const fade = Math.min(smooth(0, 0.08, t), 1) * live;
    let dy = -bob * (0.5 + 0.5 * Math.cos(2 * Math.PI * u)); // head lowest at the footfall
    dy += rise * (step + smooth(0.1, 0.6, u)) - rise * o.steps * t; // a stair at a time
    const side = step % 2 === 0 ? 1 : -1;
    let dx = sway * side * Math.sin(Math.PI * u);
    let rot = 0.45 * side * Math.sin(Math.PI * u);
    if (o.stumbleAt === step) {
      const k = Math.sin(Math.PI * u);
      dy -= o.vh * 0.04 * k * k; // the head lurches down
      dx += sway * 2.5 * k;
      rot += 2.8 * k;
    }
    scale.push(s0 * Math.pow(s1 / s0, p));
    x.push(x0 + (x1 - x0) * p + dx * fade);
    y.push(y0 + (y1 - y0) * p + dy * fade);
    rotate.push(rot * fade);
    times.push(t);
  }
  return { frames: { scale, x, y, rotate }, times };
}

// The camera keeps one point of the courthouse (the anchor) at a chosen spot on screen
// while zooming around the screen's centre. This turns "put the door's foot here at this
// zoom" into the transform values for motion.
type Frame = { k: number; ax: number; ay: number; px: number; py: number; dx?: number; dy?: number; rot?: number };
function toFrames(list: Frame[], vw: number, vh: number) {
  const cx = vw / 2, cy = vh / 2;
  return {
    scale: list.map((f) => f.k),
    x: list.map((f) => f.ax - cx - f.k * (f.px - cx) + (f.dx ?? 0)),
    y: list.map((f) => f.ay - cy - f.k * (f.py - cy) + (f.dy ?? 0)),
    rotate: list.map((f) => f.rot ?? 0),
  };
}
const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const bump = (u: number, c: number, w: number) => Math.exp(-(((u - c) / w) ** 2));

// Up the stairs and across the landing, in first person.
// The picture's stairs: the landing edge is at y 802, then a stair about every 23 px.
function climbPath(o: { vw: number; vh: number; s: number; oy: number; door: { x: number; y: number }; kDoor: number }) {
  const STAIRS = 6, RISER = 23, STUMBLE = 3;
  const { vw, vh, s, kDoor } = o;
  const footX = o.door.x, footY = o.oy + DOOR.b * o.s; // the doors' foot, at zoom 1
  const kLand = kDoor * 0.62; // zoom once on the landing: the doors fill a bit over half the height
  // Where the doors' foot sits on screen after climbing i stairs: the stair just climbed is at the bottom edge.
  const kAt = (i: number) => Math.pow(kLand, i / STAIRS);
  const yAt = (i: number) => (i === 0 ? footY : vh - kAt(i) * s * (STAIRS - i) * RISER);
  const xAt = (i: number) => footX + (vw / 2 - footX) * smooth(0, 1, i / STAIRS);
  const frames: Frame[] = [], times: number[] = [];
  const durs: number[] = [];
  for (let i = 0; i < STAIRS; i++) durs.push(i === STUMBLE ? 0.85 : 0.46);
  const landing = [0.5, 0.5, 0.62];
  const total = durs.reduce((a, b) => a + b, 0) + landing.reduce((a, b) => a + b, 0);
  let t0 = 0;
  const push = (t: number, f: Frame) => { frames.push(f); times.push(t / total); };
  push(0, { k: 1, ax: footX, ay: footY, px: footX, py: footY });
  const bobA = vh * 0.012, swayA = vw * 0.004;
  // the stairs
  for (let i = 0; i < STAIRS; i++) {
    const n = 14, side = i % 2 ? -1 : 1;
    for (let j = 1; j <= n; j++) {
      const u = j / n;
      // lift and plant: the body rises onto the next stair in the first two thirds of the step
      let g = smooth(0.08, 0.62, u);
      let dy = -bobA * bump(u, 0.72, 0.13); // the head settles as weight lands
      let rot = 0.5 * side * Math.sin(Math.PI * u);
      let dx = swayA * side * Math.sin(Math.PI * u);
      if (i === STUMBLE) {
        // toe catches the stair: pitch forward and down, a jolt, then push up and recover
        g = smooth(0.05, 0.3, u) * 0.35 + smooth(0.55, 0.9, u) * 0.65;
        dy = -vh * 0.07 * bump(u, 0.38, 0.13) + vh * 0.012 * bump(u, 0.6, 0.08);
        rot = 3.2 * bump(u, 0.4, 0.16) - 1 * bump(u, 0.7, 0.1);
        dx = vw * 0.012 * bump(u, 0.4, 0.15);
      }
      const k = kAt(i) * Math.pow(kAt(i + 1) / kAt(i), g);
      push(t0 + durs[i] * u, { k, ax: xAt(i) + (xAt(i + 1) - xAt(i)) * g, ay: yAt(i) + (yAt(i + 1) - yAt(i)) * g, px: footX, py: footY, dx, dy, rot });
    }
    t0 += durs[i];
  }
  // the landing: three flat paces to the doors, slowing on the last
  const yEnd = vh / 2 + (kDoor * s * (DOOR.b - DOOR.t)) / 2;
  for (let i = 0; i < landing.length; i++) {
    const n = 14, side = i % 2 ? 1 : -1;
    for (let j = 1; j <= n; j++) {
      const u = j / n;
      const q = (i + (i === landing.length - 1 ? smooth(0, 1, u) : 0.35 * u + 0.65 * smooth(0, 1, u))) / landing.length;
      const fade = i === landing.length - 1 ? 1 - smooth(0.3, 1, u) : 1;
      const k = kLand * Math.pow(kDoor / kLand, q);
      push(t0 + landing[i] * u, {
        k, ax: vw / 2, ay: vh + (yEnd - vh) * q, px: footX, py: footY,
        dy: -bobA * 0.8 * (0.5 + 0.5 * Math.cos(2 * Math.PI * u)) * fade + bobA * 0.8 * (i === 0 ? smooth(0, 0.3, u) - 1 : 0) * 0,
        dx: swayA * side * Math.sin(Math.PI * u) * fade,
        rot: 0.35 * side * Math.sin(Math.PI * u) * fade,
      });
    }
    t0 += landing[i];
  }
  return { frames: toFrames(frames, vw, vh), times, duration: total };
}

// Inside the hall: four paces from the doorway to the button stand, turning left toward it
// as you go, so your hand comes into view and lands on the button.
function hallPath(o: { vw: number; vh: number; hs2: number; hox: number; hoy: number; from: { k: number; x: number; y: number }; to: { k: number; x: number; y: number } }) {
  const STEPS = 4, n = STEPS * 12;
  const list: Frame[] = [], times: number[] = [];
  for (let j = 0; j <= n; j++) {
    const t = j / n;
    const p = 1 - (1 - t) ** 2.2; // arrive at walking pace, slow down at the stand
    const turn = smooth(0.1, 0.95, t); // the head turns toward the stand along the way
    const u = (t * STEPS) % 1, side = Math.floor(t * STEPS) % 2 ? -1 : 1;
    const fade = 1 - smooth(0.75, 1, t);
    const k = o.from.k * Math.pow(o.to.k / o.from.k, p);
    const fx = o.from.x + (o.to.x - o.from.x) * turn;
    const fy = o.from.y + (o.to.y - o.from.y) * turn;
    list.push({
      k, ax: o.vw / 2, ay: o.vh / 2, px: o.hox + fx * o.hs2, py: o.hoy + fy * o.hs2,
      dy: -o.vh * 0.012 * (0.5 + 0.5 * Math.cos(2 * Math.PI * u)) * fade * (j ? 1 : 0),
      dx: o.vw * 0.004 * side * Math.sin(Math.PI * u) * fade,
      rot: 0.4 * side * Math.sin(Math.PI * u) * fade,
    });
    times.push(t);
  }
  return toFramesWithTimes(list, times, o.vw, o.vh);
}
function toFramesWithTimes(list: Frame[], times: number[], vw: number, vh: number) {
  return { frames: toFrames(list, vw, vh), times };
}

// Through the open doors: two paces into the light, the doors' middle held at the centre.
function throughPath(o: { vw: number; vh: number; door: { x: number; y: number }; kDoor: number }) {
  const list: Frame[] = [], times: number[] = [];
  const n = 24;
  for (let j = 0; j <= n; j++) {
    const t = j / n;
    const q = t * t * (1.6 - 0.6 * t); // speeds up into the light
    const u = (t * 2) % 1;
    list.push({ k: o.kDoor * Math.pow(2.6, q), ax: o.vw / 2, ay: o.vh / 2 - 40 * q, px: o.door.x, py: o.door.y, dy: -o.vh * 0.01 * (0.5 + 0.5 * Math.cos(2 * Math.PI * u)) * (j ? 1 : 0) });
    times.push(t);
  }
  return { frames: toFrames(list, o.vw, o.vh), times };
}

// The hand is placed so the centre of its lens sits on the pointer.
function useTransformLeft(v: MotionValue<number>, offset: number) {
  const out = useMotionValue(v.get() - offset);
  useEffect(() => v.on("change", (n) => out.set(n - offset)), [v, offset, out]);
  return out;
}

// One door leaf: the painted front, the inside face (seen as it swings open), and its edge.
function Door({ side }: { side: "left" | "right" }) {
  const left = side === "left";
  return (
    <motion.div
      {...(left ? { "data-door-left": true } : { "data-door-right": true })}
      className={`absolute top-0 h-full w-1/2 ${left ? "left-0" : "right-0"}`}
      style={{ transformOrigin: left ? "0% 50%" : "100% 50%", transformStyle: "preserve-3d" }}
    >
      <img src={`/intro/door-${side}.webp`} alt="" draggable={false} className="absolute inset-0 h-full w-full select-none" style={{ backfaceVisibility: "hidden" }} />
      <img src={`/intro/door-${side}-back.webp`} alt="" draggable={false} className="absolute inset-0 h-full w-full select-none" style={{ backfaceVisibility: "hidden", transform: "rotateY(180deg)" }} />
      {/* the thickness of the door along its free edge */}
      <div
        className="absolute top-0 h-full"
        style={{ width: 9, [left ? "right" : "left"]: -4.5, transform: "rotateY(90deg)", background: "linear-gradient(to right, #2a1c16, #4a342a 50%, #2a1c16)" }}
      />
    </motion.div>
  );
}

// Massachusetts from the site's own map file, so the panel shows the real state.
function MaShape() {
  const [shape, setShape] = useState<{ d: string; box: string } | null>(null);
  useEffect(() => {
    fetch("/maps/counties/MA.json")
      .then((r) => r.json())
      .then((f) => {
        const ds: string[] = f.features.map((x: { d: string }) => x.d);
        const nums = ds.join(" ").match(/-?\d+(\.\d+)?/g)!.map(Number);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let i = 0; i + 1 < nums.length; i += 2) {
          x0 = Math.min(x0, nums[i]); x1 = Math.max(x1, nums[i]); y0 = Math.min(y0, nums[i + 1]); y1 = Math.max(y1, nums[i + 1]);
        }
        setShape({ d: ds.join(" "), box: `${x0} ${y0} ${x1 - x0} ${y1 - y0}` });
      })
      .catch(() => setShape(null));
  }, []);
  if (!shape) return null;
  return (
    <svg viewBox={shape.box} className="h-full w-full" preserveAspectRatio="xMidYMid meet">
      <path d={shape.d} fill="#809fd0" stroke="#ffffff" strokeWidth="1.5" />
    </svg>
  );
}
