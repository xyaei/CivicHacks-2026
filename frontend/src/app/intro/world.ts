// The intro as a real 3D scene: a courthouse with actual stairs, columns and doors, and a hall
// inside with a button stand and holograms. The camera walks it in first person.
import * as THREE from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const bump = (u: number, c: number, w: number) => Math.exp(-(((u - c) / w) ** 2));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// Sizes in metres.
const STEP_R = 0.18, STEP_T = 0.42, STEPS = 6; // six stairs, then a last riser onto the landing
const LAND_Y = (STEPS + 1) * STEP_R; // 1.26
const LAND_Z = 4.2; // the landing runs from the wall (z 0) to here
const STAIR_FRONT = LAND_Z + STEPS * STEP_T; // foot of the stairs
const DOOR_W = 3.36, DOOR_H = 3.25;
const EYE = 1.62;
const HALL_END = -26;
export const BUTTON_POS = V(-1.42, LAND_Y + 1.1, -5.75);

export type Rect = { left: number; top: number; width: number; height: number };
type Pose = { pos: THREE.Vector3; yaw: number; pitch: number; roll: number };

// ---------- procedural textures ----------
function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = true) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
function speckle(g: CanvasRenderingContext2D, w: number, h: number, n: number, alpha: number) {
  for (let i = 0; i < n; i++) {
    const v = Math.random() > 0.5 ? 255 : 0;
    g.fillStyle = `rgba(${v},${v},${v},${Math.random() * alpha})`;
    g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
}
// Cut stone: rows of blocks with soft mortar lines. One tile covers 3 m x 1.5 m.
function blocksTex(base: string, line: string) {
  return canvasTex(512, 256, (g) => {
    g.fillStyle = base; g.fillRect(0, 0, 512, 256);
    speckle(g, 512, 256, 9000, 0.05);
    for (let r = 0; r < 4; r++) {
      const y = r * 64;
      g.fillStyle = `rgba(255,255,255,${0.02 + Math.random() * 0.04})`;
      g.fillRect(0, y, 512, 64);
      g.fillStyle = line; g.fillRect(0, y, 512, 2);
      const off = r % 2 ? 128 : 0;
      for (let x = off; x < 512 + 256; x += 256) g.fillRect(x % 512, y, 2, 64);
    }
  });
}
function limestoneTex(base: string) {
  return canvasTex(256, 256, (g) => {
    g.fillStyle = base; g.fillRect(0, 0, 256, 256);
    speckle(g, 256, 256, 5000, 0.06);
  });
}
function marbleTex(a: string, b: string) {
  return canvasTex(512, 512, (g) => {
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      g.fillStyle = (i + j) % 2 ? a : b; g.fillRect(i * 256, j * 256, 256, 256);
    }
    g.strokeStyle = "rgba(120,120,135,.18)"; g.lineWidth = 1.2;
    for (let k = 0; k < 18; k++) {
      g.beginPath(); let x = Math.random() * 512, y = Math.random() * 512; g.moveTo(x, y);
      for (let s = 0; s < 8; s++) { x += (Math.random() - 0.3) * 70; y += (Math.random() - 0.5) * 70; g.lineTo(x, y); }
      g.stroke();
    }
    g.fillStyle = "rgba(60,60,70,.35)"; g.fillRect(0, 0, 512, 2); g.fillRect(0, 256, 512, 2); g.fillRect(0, 0, 2, 512); g.fillRect(256, 0, 2, 512);
    speckle(g, 512, 512, 4000, 0.04);
  });
}
function paversTex() {
  return canvasTex(512, 512, (g) => {
    g.fillStyle = "#cfc6ba"; g.fillRect(0, 0, 512, 512);
    for (let y = 0; y < 512; y += 64) for (let x = 0; x < 512; x += 128) {
      const o = (y / 64) % 2 ? 64 : 0, l = 200 + Math.random() * 20;
      g.fillStyle = `rgb(${l},${l - 8},${l - 18})`; g.fillRect((x + o) % 512 + 2, y + 2, 124, 60);
    }
    speckle(g, 512, 512, 8000, 0.05);
  });
}
function fluteBump() {
  return canvasTex(512, 8, (g) => {
    const flutes = 20, w = 512 / flutes;
    for (let i = 0; i < flutes; i++) {
      const grd = g.createLinearGradient(i * w, 0, (i + 1) * w, 0);
      grd.addColorStop(0, "#fff"); grd.addColorStop(0.5, "#444"); grd.addColorStop(1, "#fff");
      g.fillStyle = grd; g.fillRect(i * w, 0, w, 8);
    }
  });
}
function gradientTex(stops: [number, string][], vertical = true) {
  return canvasTex(vertical ? 4 : 256, vertical ? 256 : 4, (g) => {
    const grd = vertical ? g.createLinearGradient(0, 0, 0, 256) : g.createLinearGradient(0, 0, 256, 0);
    stops.forEach(([o, c]) => grd.addColorStop(o, c));
    g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
  }, false);
}
function radialTex(inner: string, outer: string) {
  return canvasTex(256, 256, (g) => {
    const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grd.addColorStop(0, inner); grd.addColorStop(1, outer);
    g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
  }, false);
}

// ---------- richer surfaces: fractal noise gives stone its mottling, weathering and grain ----------
function makeNoise(size: number, seed: number) {
  const grid = (n: number) => { const g = new Float32Array((n + 1) * (n + 1)); let x = seed * 9973; for (let i = 0; i < g.length; i++) { x = (x * 16807) % 2147483647; g[i] = x / 2147483647; } return g; };
  const octaves = [4, 8, 16, 32, 64].map((n) => ({ n, g: grid(n) }));
  return (u: number, v: number) => {
    let sum = 0, amp = 0.5, tot = 0;
    for (const { n, g } of octaves) {
      const x = u * n, y = v * n, xi = Math.floor(x) % n, yi = Math.floor(y) % n, fx = x - Math.floor(x), fy = y - Math.floor(y);
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const a = g[yi * (n + 1) + xi], b = g[yi * (n + 1) + ((xi + 1) % n)], c = g[((yi + 1) % n) * (n + 1) + xi], d = g[((yi + 1) % n) * (n + 1) + ((xi + 1) % n)];
      sum += amp * (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy); tot += amp; amp *= 0.55;
    }
    void size;
    return sum / tot;
  };
}
type RGB = [number, number, number];
// paints a texture pixel by pixel; returns colour and bump textures from one pass
function paint(size: number, fn: (u: number, v: number) => { c: RGB; h: number }) {
  const mk = () => { const cv = document.createElement("canvas"); cv.width = cv.height = size; return cv; };
  const cc = mk(), hc = mk();
  const ci = cc.getContext("2d")!.createImageData(size, size), hi = hc.getContext("2d")!.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const { c, h } = fn(x / size, y / size), i = (y * size + x) * 4;
    ci.data[i] = c[0]; ci.data[i + 1] = c[1]; ci.data[i + 2] = c[2]; ci.data[i + 3] = 255;
    const hv = Math.max(0, Math.min(255, h * 255)); hi.data[i] = hi.data[i + 1] = hi.data[i + 2] = hv; hi.data[i + 3] = 255;
  }
  cc.getContext("2d")!.putImageData(ci, 0, 0); hc.getContext("2d")!.putImageData(hi, 0, 0);
  const wrap = (cv: HTMLCanvasElement, srgb: boolean) => { const t = new THREE.CanvasTexture(cv); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t; };
  return { map: wrap(cc, true), bump: wrap(hc, false) };
}
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const shade = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
// warm limestone: honey and cream mottling, fine pits
function richStone(base: RGB, warm: RGB, seed: number) {
  const n = makeNoise(256, seed), m = makeNoise(256, seed + 7);
  return paint(256, (u, v) => {
    const a = n(u, v), b = m(u * 2, v * 2), pit = Math.random() < 0.006 ? 0.88 : 1;
    return { c: shade(mix(base, warm, Math.min(1, Math.max(0, (a - 0.45) * 0.9))), (0.96 + b * 0.06) * pit), h: a * 0.6 + b * 0.4 - (pit < 1 ? 0.3 : 0) };
  });
}
// cut stone courses: each block its own tone, recessed mortar, weathering
function richBlocks(base: RGB, warm: RGB, seed: number, rows = 2, cols = 2) {
  const n = makeNoise(512, seed), tones = Array.from({ length: rows * cols * 2 }, (_, i) => 0.985 + ((Math.sin(i * 91.7 + seed) + 1) / 2) * 0.03);
  return paint(512, (u, v) => {
    const r = Math.floor(v * rows), fv = v * rows - r, off = r % 2 ? 0.5 / cols : 0;
    const uu = (u + off) % 1, cidx = Math.floor(uu * cols), fu = uu * cols - cidx;
    const edge = Math.min(fv, 1 - fv, fu / 2, (1 - fu) / 2);
    const mortar = edge < 0.006 ? 1 : 0, bevel = edge < 0.02 ? (0.02 - edge) / 0.02 : 0;
    const a = n(u, v), tone = tones[(r * cols + cidx) % tones.length];
    let c = shade(mix(base, warm, Math.min(1, Math.max(0, (a - 0.45) * 0.6))), tone * (0.98 + a * 0.04));
    if (mortar) c = shade(base, 0.9);
    else c = shade(c, 1 - bevel * 0.03);
    return { c, h: mortar ? 0.35 : 0.7 - bevel * 0.2 + a * 0.08 };
  });
}
// herringbone sandstone pavers with a brick border band
function richPavers(seed: number) {
  const n = makeNoise(512, seed);
  return paint(512, (u, v) => {
    const X = u * 8, Y = v * 8, cell = Math.floor(X) + Math.floor(Y), fx = X % 1, fy = Y % 1;
    const horiz = cell % 2 === 0;
    const lx = horiz ? (X * 0.5 + Math.floor(Y) * 0.5) % 1 : fx, ly = horiz ? fy : (Y * 0.5 + Math.floor(X) * 0.5) % 1;
    const gap = Math.min(lx, 1 - lx, ly, 1 - ly) < 0.035;
    const id = Math.floor(horiz ? X * 0.5 + Math.floor(Y) * 0.5 : Y * 0.5 + Math.floor(X) * 0.5) * 31 + cell * 17;
    const tone = 0.88 + ((Math.sin(id * 12.9898) + 1) / 2) * 0.18, a = n(u, v);
    const sand: RGB = [214, 192, 160], rose: RGB = [196, 156, 128];
    const c = gap ? [120, 106, 92] as RGB : shade(mix(sand, rose, ((Math.sin(id * 3.1) + 1) / 2) * 0.55), tone * (0.93 + a * 0.12));
    return { c, h: gap ? 0 : 0.7 + a * 0.3 };
  });
}
function richGrass(seed: number) {
  const n = makeNoise(256, seed);
  return paint(256, (u, v) => {
    const a = n(u, v), blade = Math.random();
    const c = mix([74, 112, 52], [128, 152, 70], a) as RGB;
    return { c: shade(c, 0.85 + blade * 0.3), h: blade };
  });
}
function richSlate(seed: number) {
  const n = makeNoise(256, seed);
  return paint(256, (u, v) => {
    const r = Math.floor(v * 8), off = r % 2 ? 0.5 : 0, fu = (u * 6 + off) % 1, fv = (v * 8) % 1;
    const gap = fu < 0.04 || fv < 0.08, a = n(u, v), tone = 0.85 + ((Math.sin((Math.floor(u * 6 + off) + r * 7) * 7.7) + 1) / 2) * 0.2;
    return { c: gap ? [38, 44, 56] : shade(mix([70, 82, 104], [96, 106, 126], a), tone * (1 - fv * 0.25)), h: gap ? 0 : 1 - fv * 0.6 };
  });
}
function richCopper(seed: number) {
  const n = makeNoise(256, seed);
  return paint(256, (u, v) => {
    const a = n(u, v), b = n(u * 3 + 0.3, v * 3);
    const c = mix([86, 150, 132], [150, 104, 70], Math.max(0, (b - 0.62) * 3));
    return { c: shade(c, 0.85 + a * 0.3), h: a };
  });
}
function stdMat(t: { map: THREE.Texture; bump: THREE.Texture }, repeat: [number, number], opts: THREE.MeshStandardMaterialParameters = {}) {
  t.map.repeat.set(...repeat); t.bump.repeat.set(...repeat);
  return new THREE.MeshStandardMaterial({ map: t.map, bumpMap: t.bump, bumpScale: 1.2, roughness: 0.88, ...opts });
}

// A box whose texture is laid out in metres, so stone keeps its size on every face.
function box(w: number, h: number, d: number, mat: THREE.Material | THREE.Material[], tile = 1) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    uv.setXY(i, uv.getX(i) * dims[f][0] / tile, uv.getY(i) * dims[f][1] / tile);
  }
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = m.receiveShadow = true;
  return m;
}

export class IntroWorld {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  private overlay = new THREE.Scene();
  private overlayCam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
  private lensRT: THREE.WebGLRenderTarget;
  private lensMesh: THREE.Mesh;
  private loader = new THREE.TextureLoader();
  private tweens = new Set<{ start: number; dur: number; fn: (t: number) => void; done: () => void }>();
  private raf = 0;
  private t0 = performance.now();
  // Animation time. Tests can slow it down with window.__introTimeScale.
  private vt = 0;
  private last = performance.now();
  private w = 1; private h = 1;
  pose: Pose = { pos: V(0, EYE, 14.5), yaw: 0, pitch: 0.2, roll: 0 };
  look = { x: 0, y: 0, sx: 0, sy: 0, weight: 1 };
  lens = { on: true, x: 0, y: 0, r: 100, zoom: 1.9 };
  private doorL!: THREE.Group;
  private doorR!: THREE.Group;
  private seam!: THREE.Mesh;
  private spill: THREE.Mesh[] = [];
  private motes!: THREE.Points;
  private hallGlow!: THREE.Mesh;
  private doorLight!: THREE.SpotLight;
  private button!: THREE.Mesh;
  private buttonRing!: THREE.Mesh;
  private rings: THREE.Mesh[] = [];
  private beam!: THREE.Mesh;
  holo: THREE.Mesh[] = [];
  private holoGlow: THREE.Mesh[] = [];
  private holoBase = 0.38;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.05, 200);
    this.camera.rotation.order = "YXZ";
    this.lensRT = new THREE.WebGLRenderTarget(256, 256, { samples: 4 });
    this.lensRT.texture.colorSpace = THREE.SRGBColorSpace;
    this.lensMesh = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.MeshBasicMaterial({ map: this.lensRT.texture, toneMapped: false }));
    this.overlay.add(this.lensMesh);
    this.buildOutside();
    this.buildInside();
    this.aim(V(0, 5.0, 0), 0);
  }

  // ---------- the outside ----------
  private tex(url: string) {
    const t = this.loader.load(url);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }
  private buildOutside() {
    const s = this.scene;
    // late afternoon: deep blue overhead fading to a peach horizon, low warm sun, long shadows
    s.background = gradientTex([[0, "#2c5aa6"], [0.42, "#6f9ad6"], [0.72, "#c9d7ea"], [0.88, "#f2cfa8"], [1, "#f5dcc0"]]);
    s.fog = new THREE.Fog(0xf0d9c0, 40, 110);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    s.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    s.environmentIntensity = 0.35;

    const hemi = new THREE.HemisphereLight(0xbcd2ff, 0xc9a27a, 1.05);
    s.add(hemi);
    const sun = new THREE.DirectionalLight(0xffd5a3, 3.4);
    sun.position.set(-15, 12, 13);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 14, bottom: -6, near: 1, far: 60 });
    sun.shadow.bias = -0.0004;
    s.add(sun);

    const stone = stdMat(richStone([236, 226, 210], [222, 196, 158], 3), [1, 1]);
    const stoneWarm = stdMat(richStone([226, 210, 188], [204, 172, 132], 5), [1, 1]);
    const wallT = richBlocks([238, 232, 220], [226, 214, 194], 11);
    const wallTex = wallT.map;
    const wallMat = new THREE.MeshStandardMaterial({ map: wallT.map, bumpMap: wallT.bump, bumpScale: 0.8, roughness: 0.85 });
    // one tile is 3.6 m by 1.4 m: two courses of 0.7 m, blocks 1.8 m long
    wallTex.repeat.set(1 / 3.6, 1 / 1.4);
    wallT.bump.repeat.set(1 / 3.6, 1 / 1.4);

    // plaza
    // a paved walk to the stairs, lawns on both sides, trees and lamp posts
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(18, 40), stdMat(richPavers(21), [4.5, 10], { roughness: 0.92 }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(0, 0.001, 20); ground.receiveShadow = true;
    s.add(ground);
    const lawn = new THREE.Mesh(new THREE.PlaneGeometry(120, 90), stdMat(richGrass(4), [40, 30], { roughness: 1 }));
    lawn.rotation.x = -Math.PI / 2; lawn.position.set(0, -0.005, 25); lawn.receiveShadow = true;
    s.add(lawn);
    const curbMat = stdMat(richStone([210, 200, 186], [190, 176, 156], 8), [1, 1]);
    for (const sx of [-1, 1]) { const curb = box(0.3, 0.12, 40, curbMat); curb.position.set(sx * 9.1, 0.06, 20); s.add(curb); }
    const bark = new THREE.MeshStandardMaterial({ color: 0x5b4332, roughness: 1 });
    const leafT = richGrass(9);
    const leafMats = [0x55803a, 0x6a9440, 0x7a9a3c].map((c) => new THREE.MeshStandardMaterial({ color: c, map: leafT.map, bumpMap: leafT.bump, bumpScale: 3, roughness: 1 }));
    for (const [x, z, k] of [[-12.5, 9, 1], [12.5, 9.5, 1.1], [-14, 16, 1.25], [14.5, 17, 1.15], [-11, 24, 1], [11.5, 25, 1.2]] as const) {
      const g = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18 * k, 0.28 * k, 3 * k, 10), bark); trunk.position.y = 1.5 * k; trunk.castShadow = true; g.add(trunk);
      for (let i = 0; i < 6; i++) {
        const blob = new THREE.Mesh(new THREE.IcosahedronGeometry((1.2 + Math.random() * 0.7) * k, 2), leafMats[i % 3]);
        blob.position.set((Math.random() - 0.5) * 2 * k, (3.4 + Math.random() * 1.4) * k, (Math.random() - 0.5) * 2 * k);
        blob.castShadow = true; g.add(blob);
      }
      g.position.set(x, 0, z); s.add(g);
    }
    const iron = new THREE.MeshStandardMaterial({ color: 0x1d1f24, metalness: 0.7, roughness: 0.4 });
    for (const [x, z] of [[-8.2, 9.2], [8.2, 9.2], [-8.2, 15.5], [8.2, 15.5]] as const) {
      const g = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 3.6, 10), iron); pole.position.y = 1.8; pole.castShadow = true; g.add(pole);
      const head = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.14, 0.45, 6), new THREE.MeshStandardMaterial({ color: 0xffe0b0, emissive: 0xffb15e, emissiveIntensity: 1.6 })); head.position.y = 3.8; g.add(head);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.25, 6), iron); cap.position.y = 4.15; g.add(cap);
      g.position.set(x, 0, z); s.add(g);
    }

    // stairs: each block is one stair; the landing is the top
    for (let i = 0; i < STEPS; i++) {
      const top = (i + 1) * STEP_R, front = LAND_Z + (STEPS - i) * STEP_T;
      const b = box(12.8 - i * 0.0, top, front - LAND_Z + 0.01, stone, 1.2);
      b.position.set(0, top / 2, (front + LAND_Z) / 2);
      s.add(b);
      // a darker nosing line on each stair edge
      const edge = new THREE.Mesh(new THREE.BoxGeometry(12.8, 0.02, 0.02), new THREE.MeshStandardMaterial({ color: 0xc8bba9 }));
      edge.position.set(0, top - 0.01, front);
      s.add(edge);
    }
    const landing = box(14, LAND_Y, LAND_Z + 0.5, stone, 1.2);
    landing.position.set(0, LAND_Y / 2, (LAND_Z - 0.5) / 2);
    s.add(landing);
    // planters on both sides of the stairs, with bushes
    for (const side of [-1, 1]) {
      const p = box(3.2, LAND_Y + 0.35, STAIR_FRONT + 0.2, stoneWarm, 1.2);
      p.position.set(side * 8.0, (LAND_Y + 0.35) / 2, (STAIR_FRONT + 0.2) / 2 - 0.1);
      s.add(p);
      const leaf = new THREE.MeshStandardMaterial({ color: 0x64843e, roughness: 1 });
      for (let k = 0; k < 9; k++) {
        const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55 + Math.random() * 0.35, 3), leaf);
        bush.position.set(side * (6.9 + Math.random() * 2.2), LAND_Y + 0.6 + Math.random() * 0.3, 0.6 + k * 0.52);
        bush.castShadow = true;
        s.add(bush);
      }
      // brass handrail up the stairs
      const brass = new THREE.MeshStandardMaterial({ color: 0xc9a25a, metalness: 0.9, roughness: 0.3 });
      const x = side * 5.6;
      const pts = [V(x, 0.95, STAIR_FRONT + 0.1), V(x, LAND_Y + 0.95, LAND_Z), V(x, LAND_Y + 0.95, 0.9)];
      const rail = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.05), 40, 0.035, 10), brass);
      rail.castShadow = true; s.add(rail);
      for (let k = 0; k <= 3; k++) {
        const z = lerp(STAIR_FRONT, LAND_Z, k / 3), y = lerp(0, LAND_Y, k / 3);
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.95, 10), brass);
        post.position.set(x, y + 0.47 + (k < 3 ? STEP_R * 0.5 : 0), z - 0.1); s.add(post);
      }
    }

    // the wall, with a hole for the doors and depth for the doorway
    const wall = new THREE.Shape();
    wall.moveTo(-16, LAND_Y); wall.lineTo(16, LAND_Y); wall.lineTo(16, 8.1); wall.lineTo(5.9, 8.1); wall.lineTo(5.9, 8.6);
    wall.lineTo(-5.9, 8.6); wall.lineTo(-5.9, 8.1); wall.lineTo(-16, 8.1); wall.closePath();
    const hole = new THREE.Path();
    hole.moveTo(-DOOR_W / 2, LAND_Y); hole.lineTo(-DOOR_W / 2, LAND_Y + DOOR_H); hole.lineTo(DOOR_W / 2, LAND_Y + DOOR_H); hole.lineTo(DOOR_W / 2, LAND_Y); hole.closePath();
    wall.holes.push(hole);
    const wallGeo = new THREE.ExtrudeGeometry(wall, { depth: 0.6, bevelEnabled: false });
    const wallMesh = new THREE.Mesh(wallGeo, wallMat);
    wallMesh.position.z = -0.6; wallMesh.receiveShadow = wallMesh.castShadow = true;
    s.add(wallMesh);
    // plinth under the wings and a cornice along the top
    const plinth = box(32, LAND_Y, 0.9, stoneWarm, 1.2); plinth.position.set(0, LAND_Y / 2, -0.15); s.add(plinth);
    const cornice = box(32.4, 0.35, 0.6, stone, 1.2); cornice.position.set(0, 8.25, 0.05); s.add(cornice);
    const band = box(32.2, 0.18, 0.25, stone, 1.2); band.position.set(0, 6.9, 0.05); s.add(band);
    // the central block behind the pediment rises above the wings and holds the hall
    const attic = box(19, 12.6 - 8.1, 26.5, wallMat, 1.5);
    attic.position.set(0, 8.1 + (12.6 - 8.1) / 2, -0.6 - 26.5 / 2); attic.castShadow = false;
    s.add(attic);
    const atticCornice = box(19.4, 0.35, 0.5, stone, 1.2); atticCornice.position.set(0, 12.6, -0.45); s.add(atticCornice);
    // slate roofs slope back from the wing cornices
    const slate = stdMat(richSlate(17), [3, 1.5], { roughness: 0.7 });
    for (const sx of [-1, 1]) {
      const tri = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(5, 0), new THREE.Vector2(5, 2.2)]);
      const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: 6.6, bevelEnabled: false }), slate);
      roof.rotation.y = Math.PI / 2; roof.position.set(sx > 0 ? 9.5 : -16.1, 8.42, 0.3);
      roof.castShadow = true; s.add(roof);
    }
    // the dome, seen from outside: weathered copper with a small lantern and gold finial
    const copper = stdMat(richCopper(19), [4, 2], { roughness: 0.55, metalness: 0.35 });
    const outerDome = new THREE.Mesh(new THREE.SphereGeometry(5.75, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), copper);
    outerDome.position.set(0, LAND_Y + 11, -17); outerDome.castShadow = true; s.add(outerDome);
    const drum = box(12.4, 0.6, 12.4, stone, 1.2); drum.position.set(0, LAND_Y + 11.05, -17); s.add(drum);
    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.0, 1.4, 12), stone); lantern.position.set(0, LAND_Y + 17.3, -17); s.add(lantern);
    const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(1.15, 1.0, 12), copper); lanternCap.position.set(0, LAND_Y + 18.5, -17); s.add(lanternCap);
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), new THREE.MeshStandardMaterial({ color: 0xd4a94e, metalness: 1, roughness: 0.25 }));
    finial.position.set(0, LAND_Y + 19.15, -17); s.add(finial);
    // soft contact shadows where stone meets stone
    const ao = radialTex("rgba(40,28,18,.55)", "rgba(40,28,18,0)");
    const aoMat = new THREE.MeshBasicMaterial({ map: ao, transparent: true, depthWrite: false });
    for (const x of [-4.9, -2.57, 2.57, 4.9]) { const c = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4), aoMat); c.rotation.x = -Math.PI / 2; c.position.set(x, LAND_Y + 0.004, 1.35); s.add(c); }
    const wallAo = new THREE.Mesh(new THREE.PlaneGeometry(14, 1.2), new THREE.MeshBasicMaterial({ map: gradientTex([[0, "rgba(40,28,18,.35)"], [1, "rgba(40,28,18,0)"]]), transparent: true, depthWrite: false }));
    wallAo.rotation.x = -Math.PI / 2; wallAo.position.set(0, LAND_Y + 0.003, 0.6); s.add(wallAo);

    // pictures from the painting on the flat parts
    const plane = (url: string, w: number, h: number, x: number, y: number, z: number, transparent = false) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: this.tex(url), roughness: 0.85, transparent, alphaTest: transparent ? 0.3 : 0 }));
      m.position.set(x, y, z); m.receiveShadow = true;
      s.add(m);
      return m;
    };
    for (const [url, x] of [["/intro3d/window-l.webp", -7.0], ["/intro3d/window-r.webp", 7.0]] as const) {
      const w = plane(url, 2.16, 4.15, x, 4.15, 0.02);
      const m = w.material as THREE.MeshStandardMaterial;
      m.emissive = new THREE.Color(0xffb46a); m.emissiveMap = m.map; m.emissiveIntensity = 0.35;
    }
    plane("/intro3d/arch.webp", 4.1, 2.08, 0, LAND_Y + DOOR_H + 1.02, 0.02);
    // door frame trim
    const trim = new THREE.MeshStandardMaterial({ color: 0x2c2522, roughness: 0.6 });
    for (const sx of [-1, 1]) { const t = box(0.14, DOOR_H, 0.66, trim); t.position.set(sx * (DOOR_W / 2 + 0.07), LAND_Y + DOOR_H / 2, -0.28); s.add(t); }

    // columns
    const flutes = fluteBump();
    const colT = richStone([240, 232, 218], [226, 204, 168], 13);
    colT.map.repeat.set(1, 3);
    const colMat = new THREE.MeshStandardMaterial({ map: colT.map, bumpMap: flutes, bumpScale: 2.4, roughness: 0.72 });
    for (const x of [-4.9, -2.57, 2.57, 4.9]) {
      const g = new THREE.Group();
      const base = box(1.3, 0.45, 1.3, stone); base.position.y = 0.225; g.add(base);
      const torus = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.62, 0.22, 40), stone); torus.position.y = 0.56; torus.castShadow = true; g.add(torus);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.43, 0.48, 5.0, 48, 1), colMat); shaft.position.y = 3.17; shaft.castShadow = shaft.receiveShadow = true; g.add(shaft);
      const ech = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.44, 0.3, 40), stone); ech.position.y = 5.82; ech.castShadow = true; g.add(ech);
      const abac = box(1.35, 0.25, 1.35, stone); abac.position.y = 6.1; g.add(abac);
      g.position.set(x, LAND_Y, 1.35);
      s.add(g);
    }
    // entablature with the lettering, and the pediment above it
    const ent = new THREE.MeshStandardMaterial({ map: this.tex("/intro3d/entablature.webp"), roughness: 0.85 });
    const entBox = box(11.4, 1.5, 2.1, [stone, stone, stone, stone, ent, stone], 1.2);
    // put the picture on the front face without tiling
    const uv = entBox.geometry.attributes.uv as THREE.BufferAttribute;
    for (let k = 16; k < 20; k++) uv.setXY(k, uv.getX(k) / (11.4 / 1.2), uv.getY(k) / (1.5 / 1.2));
    entBox.position.set(0, LAND_Y + 6.22 + 0.75, 0.95);
    s.add(entBox);
    const pedShape = new THREE.Shape([new THREE.Vector2(-5.85, 0), new THREE.Vector2(5.85, 0), new THREE.Vector2(0, 1.8)]);
    const ped = new THREE.Mesh(new THREE.ExtrudeGeometry(pedShape, { depth: 2.0, bevelEnabled: false }), stone);
    ped.position.set(0, LAND_Y + 7.72, -0.1); ped.castShadow = true;
    s.add(ped);
    plane("/intro3d/pediment.webp", 11.7, 1.8, 0, LAND_Y + 7.72 + 0.9, 1.91, true);

    // wall lamps that glow
    for (const x of [-3.7, 3.7]) {
      const g = new THREE.Group();
      const metal = new THREE.MeshStandardMaterial({ color: 0x2a2420, metalness: 0.6, roughness: 0.4 });
      const glass = new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffb860, emissiveIntensity: 2.2 });
      const arm = box(0.08, 0.08, 0.35, metal); arm.position.set(0, -0.35, 0.18); g.add(arm);
      const cage = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.55, 6), glass); cage.position.set(0, 0, 0.38); g.add(cage);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.22, 6), metal); cap.position.set(0, 0.38, 0.38); g.add(cap);
      const light = new THREE.PointLight(0xffc27a, 4, 6, 2); light.position.set(0, 0, 0.6); g.add(light);
      g.position.set(x, LAND_Y + 2.85, 0.02);
      s.add(g);
    }

    // clouds far behind
    const cloud = this.tex("/intro3d/clouds.webp");
    for (const [x, y, sc] of [[-22, 16, 1.4], [18, 15, 1.1], [3, 21, 1.6], [-8, 19, 0.9]] as const) {
      const c = new THREE.Mesh(new THREE.PlaneGeometry(14 * sc, 8.4 * sc), new THREE.MeshBasicMaterial({ map: cloud, transparent: true, opacity: 0.85, depthWrite: false, fog: false }));
      c.position.set(x, y, -45); s.add(c);
    }

    // the doors: painted fronts, inside faces, real thickness; they swing inward
    const mkDoor = (side: "left" | "right") => {
      const g = new THREE.Group();
      const front = new THREE.MeshStandardMaterial({ map: this.tex(`/intro/door-${side}.webp`), roughness: 0.55 });
      const back = new THREE.MeshStandardMaterial({ map: this.tex(`/intro/door-${side}-back.webp`), roughness: 0.6 });
      const edge = new THREE.MeshStandardMaterial({ color: 0x3a2a22, roughness: 0.7 });
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W / 2, DOOR_H, 0.12), [edge, edge, edge, edge, front, back]);
      leaf.castShadow = true;
      leaf.position.set(side === "left" ? DOOR_W / 4 : -DOOR_W / 4, DOOR_H / 2, 0);
      g.add(leaf);
      g.position.set(side === "left" ? -DOOR_W / 2 : DOOR_W / 2, LAND_Y, -0.08);
      s.add(g);
      return g;
    };
    this.doorL = mkDoor("left");
    this.doorR = mkDoor("right");
    // a bright sheet just behind the doors: the crack of light, then the doorway itself
    this.seam = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W, DOOR_H), new THREE.MeshBasicMaterial({ color: 0xfff6e0, transparent: true, opacity: 0, toneMapped: false }));
    this.seam.position.set(0, LAND_Y + DOOR_H / 2, -0.2);
    s.add(this.seam);

    // light spilling out of the doorway and down the stairs
    const spillMat = (o: number) => new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { strength: { value: 0 }, color: { value: new THREE.Color(0xffe7b8) }, base: { value: o } },
      vertexShader: "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: "uniform float strength; uniform vec3 color; uniform float base; varying vec3 vP; void main(){ float d = clamp(vP.z / 8.8, 0.0, 1.0); float a = strength * base * (1.0 - d) * (1.0 - d); gl_FragColor = vec4(color * a, a); }",
    });
    const beam = new THREE.BufferGeometry();
    const hw = DOOR_W / 2 - 0.05;
    // a frustum from the doorway rectangle out to a wider, lower rectangle on the stairs
    const near = [V(-hw, LAND_Y, 0), V(hw, LAND_Y, 0), V(hw, LAND_Y + DOOR_H, 0), V(-hw, LAND_Y + DOOR_H, 0)];
    const far = [V(-3.6, 0, 8.8), V(3.6, 0, 8.8), V(3.0, 0.5, 8.8), V(-3.0, 0.5, 8.8)];
    const verts: number[] = [];
    const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => verts.push(...a.toArray(), ...b.toArray(), ...c.toArray(), ...a.toArray(), ...c.toArray(), ...d.toArray());
    for (let i = 0; i < 4; i++) quad(near[i], near[(i + 1) % 4], far[(i + 1) % 4], far[i]);
    beam.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    for (const strength of [0.55, 0.35]) {
      const m = new THREE.Mesh(beam, spillMat(strength));
      if (strength < 0.5) m.scale.set(0.8, 0.92, 1);
      s.add(m);
      this.spill.push(m);
    }
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(7, 6), new THREE.MeshBasicMaterial({ map: radialTex("rgba(255,236,190,.9)", "rgba(255,236,190,0)"), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    pool.rotation.x = -Math.PI / 2; pool.position.set(0, LAND_Y + 0.01, 2.4);
    s.add(pool); this.spill.push(pool);
    this.doorLight = new THREE.SpotLight(0xffe2b0, 0, 22, 0.75, 0.6, 1.2);
    this.doorLight.position.set(0, LAND_Y + 2.6, -1.5);
    this.doorLight.target.position.set(0, 0, 6);
    s.add(this.doorLight, this.doorLight.target);
    // dust in the light
    const n = 220, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = (Math.random() - 0.5) * 4; pos[i * 3 + 1] = LAND_Y + Math.random() * 3.5; pos[i * 3 + 2] = Math.random() * 5; }
    const pg = new THREE.BufferGeometry(); pg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.motes = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0xfff3d0, size: 0.035, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    s.add(this.motes);
  }

  // ---------- the hall ----------
  private buildInside() {
    const s = this.scene;
    const y0 = LAND_Y, len = -HALL_END, H = 11;
    const wallMat = new THREE.MeshStandardMaterial({ map: blocksTex("#cfccd3", "rgba(100,100,125,.35)"), roughness: 0.85 });
    (wallMat.map as THREE.Texture).repeat.set(1 / 3, 1 / 1.5);
    // floor: a mirror under a polished marble layer
    const mirror = new Reflector(new THREE.PlaneGeometry(18, len), { textureWidth: 1024, textureHeight: 1024, color: 0x5f626b, clipBias: 0.003 });
    mirror.rotation.x = -Math.PI / 2; mirror.position.set(0, y0 + 0.002, HALL_END / 2);
    s.add(mirror);
    const mt = marbleTex("#e7e4df", "#bfbcc4"); mt.repeat.set(18 / 3, len / 3);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(18, len), new THREE.MeshStandardMaterial({ map: mt, roughness: 0.25, transparent: true, opacity: 0.8 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, y0 + 0.006, HALL_END / 2);
    s.add(floor);
    // side walls, back wall and ceiling
    for (const sx of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(len, H), wallMat);
      const g = w.geometry.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < g.count; i++) g.setXY(i, g.getX(i) * len, g.getY(i) * H);
      w.rotation.y = -sx * Math.PI / 2; w.position.set(sx * 9, y0 + H / 2, HALL_END / 2);
      s.add(w);
    }
    const back = new THREE.Mesh(new THREE.PlaneGeometry(18, H), wallMat.clone());
    const gb = back.geometry.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < gb.count; i++) gb.setXY(i, gb.getX(i) * 18, gb.getY(i) * H);
    back.position.set(0, y0 + H / 2, HALL_END); s.add(back);
    const ceil = new THREE.Shape([new THREE.Vector2(-9, 0), new THREE.Vector2(9, 0), new THREE.Vector2(9, HALL_END), new THREE.Vector2(-9, HALL_END)]);
    const sky = new THREE.Path(); sky.absarc(0, -17, 5.5, 0, Math.PI * 2, true); ceil.holes.push(sky);
    const ceiling = new THREE.Mesh(new THREE.ShapeGeometry(ceil, 48), new THREE.MeshStandardMaterial({ color: 0xcfcbd0, roughness: 0.9, side: THREE.DoubleSide }));
    ceiling.rotation.x = Math.PI / 2; ceiling.position.y = y0 + H; s.add(ceiling);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(5.5, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xe9e6ea, roughness: 0.8, side: THREE.DoubleSide }));
    dome.position.set(0, y0 + H, -17); s.add(dome);
    // the skylight: ribs over a bright disc
    const disc = new THREE.Mesh(new THREE.CircleGeometry(2.4, 48), new THREE.MeshBasicMaterial({ color: 0xf4f8ff, toneMapped: false }));
    disc.rotation.x = Math.PI / 2; disc.position.set(0, y0 + H + 5.45, -17); s.add(disc);
    const ribMat = new THREE.MeshStandardMaterial({ color: 0x8f8a92 });
    for (let k = 0; k < 8; k++) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.06, 0.08), ribMat);
      rib.rotation.set(Math.PI / 2, 0, (k * Math.PI) / 8); rib.position.copy(disc.position).add(V(0, -0.02, 0)); s.add(rib);
    }
    // shafts of light from the skylight
    const shaft = new THREE.MeshBasicMaterial({ map: gradientTex([[0, "rgba(235,242,255,.16)"], [1, "rgba(235,242,255,0)"]]), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    for (const [x, z, r] of [[-0.9, -16.5, 0.6], [1.0, -17.6, 0.5]] as const) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.5, H + 2, 32, 1, true), shaft);
      c.position.set(x, y0 + (H + 2) / 2, z); s.add(c);
    }
    // colonnades along both sides
    const colMat = new THREE.MeshStandardMaterial({ map: limestoneTex("#ebe7e3"), bumpMap: fluteBump(), bumpScale: 2, roughness: 0.7 });
    const stone = new THREE.MeshStandardMaterial({ map: limestoneTex("#e2dfdc"), roughness: 0.8 });
    for (const sx of [-1, 1]) for (const z of [-2.5, -7, -11.5, -16, -20.5]) {
      const g = new THREE.Group();
      const b = box(1.2, 0.45, 1.2, stone); b.position.y = 0.22; g.add(b);
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 7.4, 40), colMat); sh.position.y = 4.15; g.add(sh);
      const cap = box(1.25, 0.3, 1.25, stone); cap.position.y = 8.0; g.add(cap);
      g.position.set(sx * 5.8, y0, z); s.add(g);
    }
    for (const sx of [-1, 1]) { const beam = box(1.3, 0.7, len, stone, 1.5); beam.position.set(sx * 5.8, y0 + 8.5, HALL_END / 2); s.add(beam); }
    // banners and lanterns on the side walls
    const banner = this.tex("/intro3d/banner.webp");
    for (const sx of [-1, 1]) for (const z of [-6.5, -16]) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 4.8), new THREE.MeshStandardMaterial({ map: banner, roughness: 0.9 }));
      b.rotation.y = -sx * Math.PI / 2; b.position.set(sx * 8.97, y0 + 6.1, z); s.add(b);
    }
    for (const sx of [-1, 1]) for (const z of [-4, -11.5, -19]) {
      const l = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 0.42, 8), new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffb45e, emissiveIntensity: 2.5 }));
      l.position.set(sx * 8.8, y0 + 3.6, z); s.add(l);
      const p = new THREE.PointLight(0xffc888, 6, 9, 2); p.position.set(sx * 8.4, y0 + 3.6, z); s.add(p);
    }
    // the back of the hall: a bright archway with the gold emblem above
    this.hallGlow = new THREE.Mesh(new THREE.PlaneGeometry(4, 6), new THREE.MeshBasicMaterial({ map: gradientTex([[0, "#ffffff"], [1, "#dfe8f8"]]), toneMapped: false }));
    this.hallGlow.position.set(0, y0 + 3, HALL_END + 0.02); s.add(this.hallGlow);
    const emblem = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.07), new THREE.MeshStandardMaterial({ map: this.tex("/intro3d/emblem.webp"), roughness: 0.6 }));
    emblem.position.set(0, y0 + 7.4, HALL_END + 0.03); s.add(emblem);
    const fill = new THREE.PointLight(0xe8eeff, 14, 30, 1.6); fill.position.set(0, y0 + 8, -15); s.add(fill);
    const fill2 = new THREE.PointLight(0xfff0dc, 12, 14, 1.8); fill2.position.set(0, y0 + 3, -2); s.add(fill2);

    // the button stand
    const bronze = new THREE.MeshStandardMaterial({ color: 0xa8794a, metalness: 0.85, roughness: 0.32 });
    const panel = new THREE.MeshStandardMaterial({ color: 0x1f222b, roughness: 0.5, metalness: 0.3 });
    const ped = new THREE.Group();
    const body = box(0.75, 1.0, 0.6, bronze); body.position.y = 0.5; ped.add(body);
    const face = box(0.6, 0.78, 0.02, panel); face.position.set(0, 0.48, 0.31); ped.add(face);
    const top = box(0.86, 0.08, 0.7, bronze); top.position.y = 1.04; ped.add(top);
    const slab = box(0.74, 0.02, 0.58, panel); slab.position.y = 1.09; ped.add(slab);
    this.button = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.13, 0.04, 40), new THREE.MeshStandardMaterial({ color: 0x8fb4ff, emissive: 0x3f72ff, emissiveIntensity: 1.2, roughness: 0.3 }));
    this.button.position.set(0.02, 1.12, 0.02); ped.add(this.button);
    this.buttonRing = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.012, 12, 48), new THREE.MeshBasicMaterial({ color: 0x9cc0ff, toneMapped: false }));
    this.buttonRing.rotation.x = Math.PI / 2; this.buttonRing.position.set(0.02, 1.115, 0.02); ped.add(this.buttonRing);
    ped.position.set(BUTTON_POS.x, y0, BUTTON_POS.z);
    ped.rotation.y = 0.35;
    s.add(ped);

    // the projector on the floor and its beam
    const ringMat = (o: number) => new THREE.MeshBasicMaterial({ color: 0x8fb2ff, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    for (const [r, w, o] of [[1.5, 0.05, 0.7], [1.1, 0.03, 0.55], [0.7, 0.06, 0.8], [2.1, 0.02, 0.35]] as const) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r - w, r, 64), ringMat(o));
      ring.rotation.x = -Math.PI / 2; ring.position.set(0.35, y0 + 0.02, -11.4);
      s.add(ring); this.rings.push(ring);
    }
    this.beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.75, 1.05, 2.4, 48, 1, true),
      new THREE.MeshBasicMaterial({ map: gradientTex([[0, "rgba(150,185,255,0)"], [1, "rgba(150,185,255,.35)"]]), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, opacity: 0.22 }),
    );
    this.beam.position.set(0.35, y0 + 1.2, -11.4); s.add(this.beam);
  }

  // Holograms are drawn on canvases so they carry the real map and charts.
  setHolograms(draw: { map: (g: CanvasRenderingContext2D, w: number, h: number) => void }) {
    const glow = radialTex("rgba(120,165,255,.55)", "rgba(120,165,255,0)");
    const panel = (w: number, h: number, paint: (g: CanvasRenderingContext2D, W: number, H: number) => void) =>
      canvasTex(Math.round(w * 400), Math.round(h * 400), (g) => {
        const W = g.canvas.width, H = g.canvas.height;
        g.fillStyle = "rgba(190,210,255,.16)"; g.fillRect(0, 0, W, H);
        g.strokeStyle = "rgba(210,228,255,.95)"; g.lineWidth = 6; g.strokeRect(3, 3, W - 6, H - 6);
        g.fillStyle = "rgba(220,232,255,.9)"; g.fillRect(28, 26, W * 0.28, 10);
        paint(g, W, H);
      }, false);
    const y0 = LAND_Y;
    const specs: [number, number, number, number, number, number, (g: CanvasRenderingContext2D, W: number, H: number) => void][] = [
      [2.8, 1.8, 0.35, y0 + 2.45, -11.6, 0, (g, W, H) => draw.map(g, W, H)],
      [1.5, 1.08, -2.15, y0 + 2.15, -11.15, 0.28, (g, W, H) => {
        const hs = [0.32, 0.5, 0.42, 0.72, 0.6, 0.85];
        hs.forEach((v, i) => { g.fillStyle = "rgba(170,198,255,.95)"; g.fillRect(50 + i * (W - 100) / 6, H - 40 - v * (H - 110), (W - 100) / 6 - 18, v * (H - 110)); });
      }],
      [1.45, 1.35, 2.8, y0 + 2.5, -11.15, -0.28, (g, W, H) => {
        const r = Math.min(W, H) * 0.3, cx = W / 2, cy = H / 2 + 14;
        g.lineWidth = r * 0.42; g.strokeStyle = "rgba(170,198,255,.35)"; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = "rgba(200,220,255,.95)"; g.beginPath(); g.arc(cx, cy, r, -Math.PI / 2, Math.PI * 0.9); g.stroke();
      }],
      [1.3, 0.85, -3.6, y0 + 3.3, -12.4, 0.4, (g, W, H) => {
        g.strokeStyle = "rgba(200,220,255,.9)"; g.lineWidth = 6; g.beginPath();
        [0.7, 0.5, 0.58, 0.35, 0.42, 0.2].forEach((v, i) => { const x = 40 + i * (W - 80) / 5, y = 60 + v * (H - 100); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
      }],
      [1.3, 0.95, 4.2, y0 + 3.5, -12.4, -0.42, (g, W, H) => {
        for (let i = 0; i < 4; i++) { g.fillStyle = "rgba(200,220,255,.85)"; g.beginPath(); g.arc(50, 80 + i * (H - 110) / 4, 12, 0, 7); g.fill(); g.fillRect(80, 72 + i * (H - 110) / 4, W * 0.55, 14); }
      }],
    ];
    for (const [w, h, x, y, z, ry, paint] of specs) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: panel(w, h, paint), transparent: true, opacity: this.holoBase, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
      m.position.set(x, y, z); m.rotation.y = ry;
      const gl = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.5, h * 1.6), new THREE.MeshBasicMaterial({ map: glow, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      gl.position.set(0, 0, -0.05); m.add(gl);
      this.scene.add(m); this.holo.push(m); this.holoGlow.push(gl);
    }
  }

  // ---------- running ----------
  setSize(w: number, h: number) {
    this.w = w; this.h = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep the building in view on tall phone screens too
    this.camera.fov = w / h < 1 ? 72 : 58;
    this.camera.updateProjectionMatrix();
    this.overlayCam.right = w; this.overlayCam.top = h; this.overlayCam.updateProjectionMatrix();
  }
  start() {
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.frame();
    };
    loop();
  }
  dispose() {
    cancelAnimationFrame(this.raf);
    this.renderer.dispose();
    this.lensRT.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      mats.forEach((mt) => { Object.values(mt).forEach((v) => v instanceof THREE.Texture && v.dispose()); mt.dispose(); });
    });
  }
  run(dur: number, fn: (t: number) => void) {
    return new Promise<void>((done) => this.tweens.add({ start: this.vt, dur: dur * 1000, fn, done }));
  }
  private frame() {
    const now = performance.now();
    const scale = (window as unknown as { __introTimeScale?: number }).__introTimeScale ?? 1;
    this.vt += Math.min(100, now - this.last) * scale;
    this.last = now;
    for (const tw of [...this.tweens]) {
      const t = Math.min(1, (this.vt - tw.start) / tw.dur);
      tw.fn(t);
      if (t >= 1) { this.tweens.delete(tw); tw.done(); }
    }
    const time = (now - this.t0) / 1000;
    // looking around follows the mouse, softly
    this.look.sx += (this.look.x - this.look.sx) * 0.06;
    this.look.sy += (this.look.y - this.look.sy) * 0.06;
    const c = this.camera, p = this.pose, lw = this.look.weight;
    c.position.copy(p.pos);
    c.rotation.set(p.pitch - this.look.sy * 0.09 * lw, p.yaw - this.look.sx * 0.16 * lw, p.roll);
    // gentle life in the hall
    this.rings.forEach((r, i) => (r.rotation.z = time * (i % 2 ? -0.25 : 0.35)));
    this.holo.forEach((h, i) => (h.position.y += Math.sin(time * 1.3 + i) * 0.0009));
    (this.motes.geometry.attributes.position as THREE.BufferAttribute).array.forEach((_, i, a) => {
      if (i % 3 === 1) { (a as Float32Array)[i] += 0.0015; if (a[i] > LAND_Y + 3.6) (a as Float32Array)[i] = LAND_Y; }
    });
    this.motes.geometry.attributes.position.needsUpdate = true;

    const r = this.renderer;
    r.setRenderTarget(null);
    r.autoClear = true;
    r.render(this.scene, c);
    // the magnifying glass: the same view, zoomed, drawn into a circle
    if (this.lens.on) {
      const { x, y, r: lr, zoom } = this.lens;
      const rz = lr / zoom;
      c.setViewOffset(this.w, this.h, x - rz, y - rz, rz * 2, rz * 2);
      r.setRenderTarget(this.lensRT);
      r.render(this.scene, c);
      c.clearViewOffset();
      r.setRenderTarget(null);
      r.autoClear = false;
      this.lensMesh.position.set(x, this.h - y, 0);
      this.lensMesh.scale.set(lr, lr, 1);
      r.render(this.overlay, this.overlayCam);
      r.autoClear = true;
    }
  }

  // Point the body at something (the look offset rides on top).
  private aim(target: THREE.Vector3, extraPitch: number, from = this.pose.pos) {
    const d = target.clone().sub(from);
    this.pose.yaw = Math.atan2(-d.x, -d.z);
    this.pose.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)) + extraPitch;
  }
  private aimAngles(target: THREE.Vector3, from: THREE.Vector3) {
    const d = target.clone().sub(from);
    return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) };
  }
  setLens(on: boolean, x = 0, y = 0, r = 100) {
    Object.assign(this.lens, { on, x, y, r });
    const px = Math.round(r * 2 * this.renderer.getPixelRatio());
    if (on && this.lensRT.width !== px) this.lensRT.setSize(px, px);
  }

  // ---------- the walk ----------
  // A list of footfalls; each one moves the body from where it is to the next spot.
  private async walk(steps: { to: THREE.Vector3; dur: number; kind?: "flat" | "stair" | "stumble"; look: THREE.Vector3; pitch?: number }[]) {
    let side = 1;
    for (const st of steps) {
      const a = this.pose.pos.clone(), b = st.to;
      const a0 = { yaw: this.pose.yaw, pitch: this.pose.pitch };
      const kind = st.kind ?? "flat";
      const s = side; side = -side;
      await this.run(st.dur, (u) => {
        let h = u, lift = 0, dip = 0, extraPitch = 0, roll = 0;
        if (kind === "flat") {
          lift = u; dip = 0.035 * (1 - Math.cos(2 * Math.PI * u)) / 2 - 0.035;
        } else if (kind === "stair") {
          // push off, rise onto the next stair, settle as the weight lands
          h = smooth(0, 0.85, u);
          lift = smooth(0.12, 0.7, u);
          dip = -0.025 * bump(u, 0.78, 0.12);
          extraPitch = -0.02 * Math.sin(Math.PI * u);
        } else {
          // the toe catches: pitch forward and down, a jolt, then a push up and on
          h = 0.55 * smooth(0, 0.35, u) + 0.45 * smooth(0.55, 1, u);
          lift = 0.4 * smooth(0.05, 0.3, u) + 0.6 * smooth(0.55, 0.9, u);
          dip = -0.16 * bump(u, 0.38, 0.12) + 0.03 * bump(u, 0.62, 0.07);
          extraPitch = -0.26 * bump(u, 0.4, 0.14) + 0.05 * bump(u, 0.7, 0.1);
          roll = 0.06 * bump(u, 0.4, 0.15);
        }
        const pos = V(lerp(a.x, b.x, h), lerp(a.y, b.y, lift) + dip, lerp(a.z, b.z, h));
        pos.x += s * 0.028 * Math.sin(Math.PI * u);
        const want = this.aimAngles(st.look, pos);
        const k = smooth(0, 1, u);
        this.pose.pos.copy(pos);
        this.pose.yaw = lerp(a0.yaw, want.yaw, k);
        this.pose.pitch = lerp(a0.pitch, want.pitch + (st.pitch ?? 0), k) + extraPitch;
        this.pose.roll = s * 0.007 * Math.sin(Math.PI * u) + roll;
      });
    }
  }

  // From the plaza, up the stairs, to the doors.
  async climb() {
    this.look.x = 0; this.look.y = 0;
    const door = V(0, LAND_Y + 2.1, 0);
    const steps: Parameters<IntroWorld["walk"]>[0] = [];
    // plaza strides to the foot of the stairs
    const z0 = this.pose.pos.z, zFoot = STAIR_FRONT + 0.3, n = 8;
    for (let i = 1; i <= n; i++) steps.push({ to: V(0, EYE, lerp(z0, zFoot, i / n)), dur: i === 1 ? 0.55 : 0.44, look: V(0, 3.2, 0), pitch: -0.04 * (i / n) });
    // one stair per step, looking down at the stairs a little; a stumble on the fourth
    for (let i = 0; i < STEPS; i++) {
      const floor = (i + 1) * STEP_R, z = LAND_Z + (STEPS - i) * STEP_T - STEP_T / 2;
      steps.push({ to: V(0, floor + EYE, z), dur: i === 3 ? 0.85 : 0.46, kind: i === 3 ? "stumble" : "stair", look: door, pitch: -0.16 });
    }
    steps.push({ to: V(0, LAND_Y + EYE, LAND_Z - 0.25), dur: 0.5, kind: "stair", look: door, pitch: -0.04 });
    // two calm paces across the landing, slowing at the doors
    steps.push({ to: V(0, LAND_Y + EYE, 3.55), dur: 0.5, look: door });
    steps.push({ to: V(0, LAND_Y + EYE, 3.2), dur: 0.6, look: door });
    await this.walk(steps);
  }

  async openDoors() {
    const seam = this.seam.material as THREE.MeshBasicMaterial;
    await this.run(0.35, (t) => (seam.opacity = t));
    await this.run(1.7, (t) => {
      const k = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      this.doorL.rotation.y = 1.85 * k;
      this.doorR.rotation.y = -1.85 * k;
      this.spill.forEach((m, i) => {
        if (m.material instanceof THREE.ShaderMaterial) m.material.uniforms.strength.value = smooth(0, 0.7, t);
        else (m.material as THREE.MeshBasicMaterial).opacity = 0.8 * smooth(0.1, 0.8, t) * (i ? 1 : 1);
      });
      (this.motes.material as THREE.PointsMaterial).opacity = 0.8 * smooth(0.2, 0.9, t);
      this.doorLight.intensity = 60 * smooth(0, 0.8, t);
      seam.opacity = 1 - smooth(0.2, 1, t);
    });
  }

  // Through the doorway and across the hall to the button stand.
  async enter() {
    const target = V(0.35, LAND_Y + 1.85, -11.5);
    const final = V(-0.95, LAND_Y + EYE, -4.45);
    const fade = this.run(1.4, (t) => {
      this.spill.forEach((m) => {
        if (m.material instanceof THREE.ShaderMaterial) m.material.uniforms.strength.value = 1 - smooth(0.4, 1, t);
        else (m.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - smooth(0.4, 1, t));
      });
    });
    const pts = [V(0, LAND_Y + EYE, 2.35), V(0, LAND_Y + EYE, 1.2), V(0, LAND_Y + EYE, 0.05), V(-0.1, LAND_Y + EYE, -0.9), V(-0.35, LAND_Y + EYE, -1.9), V(-0.6, LAND_Y + EYE, -2.9), V(-0.82, LAND_Y + EYE, -3.8), final];
    const looks = [V(0, LAND_Y + 2.2, -12), V(0, LAND_Y + 2.4, -12), V(0, LAND_Y + 2.4, -12), V(0.1, LAND_Y + 2.3, -12), V(0.2, LAND_Y + 2.1, -12), target, target, target];
    await this.walk(pts.map((p, i) => ({ to: p, dur: i === pts.length - 1 ? 0.7 : i < 3 ? 0.42 : 0.48, look: looks[i], pitch: i > 4 ? -0.03 : 0 })));
    await fade;
  }

  // The hand lands on the button: it lights up, the projector flares, the holograms sharpen.
  async press() {
    const btn = this.button.material as THREE.MeshStandardMaterial;
    const y0 = this.button.position.y;
    await this.run(0.18, (t) => (this.button.position.y = y0 - 0.015 * t));
    const beam = this.beam.material as THREE.MeshBasicMaterial;
    await this.run(0.9, (t) => {
      btn.emissiveIntensity = 1.2 + 5 * bump(t, 0.25, 0.25);
      this.buttonRing.scale.setScalar(1 + 0.25 * Math.sin(Math.PI * t));
      beam.opacity = 0.22 + 0.5 * bump(t, 0.35, 0.3) + 0.08 * t;
      this.rings.forEach((r) => r.scale.setScalar(1 + 0.12 * bump(t, 0.3, 0.25)));
      this.holo.forEach((h) => ((h.material as THREE.MeshBasicMaterial).opacity = lerp(this.holoBase, 1, smooth(0.1, 0.8, t))));
      this.holoGlow.forEach((g) => ((g.material as THREE.MeshBasicMaterial).opacity = 0.4 + 0.5 * smooth(0.1, 0.8, t)));
      if (t > 0.3) this.button.position.y = y0;
    });
  }

  // Where the three main holograms are on screen, for the hand-off to the page.
  panelRects(): Rect[] {
    this.camera.updateMatrixWorld();
    return this.holo.slice(0, 3).map((m) => {
      const g = m.geometry as THREE.PlaneGeometry;
      const { width, height } = g.parameters;
      const xs: number[] = [], ys: number[] = [];
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const v = V((sx * width) / 2, (sy * height) / 2, 0).applyMatrix4(m.matrixWorld).project(this.camera);
        xs.push(((v.x + 1) / 2) * this.w); ys.push(((1 - v.y) / 2) * this.h);
      }
      return { left: Math.min(...xs), top: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
    });
  }
  hideHolograms() { this.holo.forEach((h) => (h.visible = false)); }
  buttonOnScreen() {
    this.camera.updateMatrixWorld();
    const v = new THREE.Vector3();
    this.button.getWorldPosition(v);
    v.project(this.camera);
    return { x: ((v.x + 1) / 2) * this.w, y: ((1 - v.y) / 2) * this.h };
  }
}
