// The intro as a real 3D scene. The courthouse, its hall, doors and records stand come from the
// BailLens Blender model (public/intro3d/courthouse.glb); this file adds the sky and grounds, the
// light from the doorway, the holograms, and walks the camera through it in first person.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const bump = (u: number, c: number, w: number) => Math.exp(-(((u - c) / w) ** 2));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// Measurements of the model, in metres. The front faces +z.
const STAIR_FRONT = 13.65, STAIR_T = 0.58, STAIR_R = 0.2, STAIRS = 5;
const LAND = 1.02; // top of the entrance landing
const FLOOR = 1.06; // the hall floor
const DOOR_Z = 8.81, DOOR_W = 3.56, DOOR_H = 3.23;
const EYE = 1.62;
const STOP_Z = 11.25; // where you stop in front of the doors
const PROJECTOR = V(0, FLOOR + 0.015, -1.4); // the projector under the holograms, mid-hall
const KIOSK = V(2.65, FLOOR, 5.92); // the records stand, just inside the doors on the right
const MODEL_URL = "/intro3d/courthouse.glb";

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

// Fine grain for the model's plain stone and marble. Close to white, so the model's own colour shows.
function grain(seed: number, depth: number) {
  const n = makeNoise(256, seed), m = makeNoise(256, seed + 5);
  return paint(256, (u, v) => {
    const a = n(u, v), b = m(u * 3, v * 3), pit = Math.random() < 0.004 ? 0.92 : 1;
    const k = (1 - depth + depth * (0.55 + a * 0.35 + b * 0.1)) * pit;
    return { c: [255 * k, 252 * k, 247 * k], h: a * 0.7 + b * 0.3 };
  });
}
function veins(seed: number) {
  const n = makeNoise(512, seed);
  return paint(512, (u, v) => {
    const a = n(u, v), vein = Math.abs(Math.sin((u * 3 + v * 1.4 + a * 2.6) * Math.PI));
    const k = 0.93 + a * 0.06 - (vein < 0.05 ? (0.05 - vein) * 1.6 : 0);
    return { c: [255 * k, 253 * k, 250 * k], h: a };
  });
}
function slabs(seed: number) {
  const n = makeNoise(512, seed);
  return paint(512, (u, v) => {
    const fu = (u * 4) % 1, fv = (v * 4) % 1, joint = Math.min(fu, 1 - fu, fv, 1 - fv) < 0.012;
    const id = Math.floor(u * 4) * 7 + Math.floor(v * 4) * 13, a = n(u, v);
    const k = joint ? 0.82 : (0.95 + ((Math.sin(id * 12.9898) + 1) / 2) * 0.05) * (0.97 + a * 0.05);
    return { c: [255 * k, 252 * k, 246 * k], h: joint ? 0.2 : 0.7 + a * 0.3 };
  });
}
// The model has no texture coordinates on most parts; lay textures out in metres, by face direction.
function boxUV(mesh: THREE.Mesh, tile: number) {
  const g = mesh.geometry as THREE.BufferGeometry;
  const p = g.attributes.position, n = g.attributes.normal;
  if (!p || !n) return;
  const uv = new Float32Array(p.count * 2), v = new THREE.Vector3(), nn = new THREE.Vector3();
  const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
    nn.fromBufferAttribute(n, i).applyMatrix3(nm);
    const ax = Math.abs(nn.x), ay = Math.abs(nn.y), az = Math.abs(nn.z);
    const [a, b] = ax >= ay && ax >= az ? [v.z, v.y] : ay >= az ? [v.x, v.z] : [v.x, v.y];
    uv[i * 2] = a / tile; uv[i * 2 + 1] = b / tile;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

export class IntroWorld {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  /** Resolves once the courthouse model is in the scene. */
  ready: Promise<void>;
  private overlay = new THREE.Scene();
  private overlayCam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
  private lensRT: THREE.WebGLRenderTarget;
  private lensMesh: THREE.Mesh;
  private tweens = new Set<{ start: number; dur: number; fn: (t: number) => void; done: () => void }>();
  private raf = 0;
  private t0 = performance.now();
  // Animation time. Tests can slow it down with window.__introTimeScale.
  private vt = 0;
  private last = performance.now();
  private w = 1; private h = 1;
  pose: Pose = { pos: V(0, EYE, 19.5), yaw: 0, pitch: 0.2, roll: 0 };
  look = { x: 0, y: 0, sx: 0, sy: 0, weight: 1 };
  lens = { on: true, x: 0, y: 0, r: 100, zoom: 1.9 };
  private doorL = new THREE.Object3D();
  private doorR = new THREE.Object3D();
  private seam!: THREE.Mesh;
  private spill: THREE.Mesh[] = [];
  private motes!: THREE.Points;
  private doorLight!: THREE.SpotLight;
  private buttonMats: THREE.MeshStandardMaterial[] = [];
  private buttonBase: number[] = [];
  private button = new THREE.Object3D();
  private rings: THREE.Mesh[] = [];
  private beam!: THREE.Mesh;
  holo: THREE.Mesh[] = [];
  private holoGlow: THREE.Mesh[] = [];
  private holoBase = 0.8;
  private holoOn = false;
  private clouds: THREE.Sprite[] = [];
  private lightWall!: THREE.Object3D;
  private beamWall!: THREE.Mesh;
  private streaks: THREE.ShaderMaterial[] = [];
  private hand = new THREE.Group();
  private handTip = new THREE.Object3D();
  private handIndex: THREE.Object3D[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.camera = new THREE.PerspectiveCamera(64, 1, 0.05, 220);
    this.camera.rotation.order = "YXZ";
    this.lensRT = new THREE.WebGLRenderTarget(256, 256, { samples: 4 });
    this.lensRT.texture.colorSpace = THREE.SRGBColorSpace;
    this.lensMesh = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.MeshBasicMaterial({ map: this.lensRT.texture, toneMapped: false }));
    this.overlay.add(this.lensMesh);
    this.buildGrounds();
    this.buildDoorway();
    this.buildHall();
    this.buildHand();
    this.aim(V(0, 6.1, DOOR_Z), 0);
    this.ready = this.loadModel();
  }

  // ---------- the courthouse model ----------
  private async loadModel() {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync(MODEL_URL);
    const root = gltf.scene;
    root.updateMatrixWorld(true);
    const stone = grain(3, 0.16), stone2 = grain(8, 0.1), marble = veins(5), paving = slabs(12);
    for (const t of [stone, stone2, marble, paving]) { t.map.repeat.set(1, 1); t.bump.repeat.set(1, 1); }
    const done = new Set<THREE.Material>();
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = m.material as THREE.MeshStandardMaterial;
      m.castShadow = !mat.transparent;
      m.receiveShadow = true;
      const name = mat.name || "";
      const pick = /^Limestone \| (warm|carved)/.test(name) ? { t: stone, tile: 2.2, b: 0.5 }
        : /^Limestone/.test(name) ? { t: stone2, tile: 2.2, b: 0.4 }
        : /marble/i.test(name) ? { t: marble, tile: 3.2, b: 0.15 }
        : /^Plaza/.test(name) ? { t: paving, tile: 6, b: 0.8 }
        : null;
      if (pick) {
        boxUV(m, pick.tile);
        if (!done.has(mat)) {
          mat.map = pick.t.map; mat.bumpMap = pick.t.bump; mat.bumpScale = pick.b;
          mat.needsUpdate = true;
          done.add(mat);
        }
      }
      if (/marble/i.test(name)) mat.envMapIntensity = 1.6;
      // the arched glass reads as dark blue glass rather than a see-through gap
      if (/Blue architectural glass/.test(name)) { mat.opacity = Math.max(mat.opacity, 0.82); mat.color.multiplyScalar(0.6); }
      if (/^Touch_?button/.test(o.name)) {
        const own = mat.clone();
        m.material = own;
        this.buttonMats.push(own);
        this.buttonBase.push(own.emissiveIntensity);
      }
    });
    const find = (n: string) => root.getObjectByName(n) ?? root.getObjectByName(n.replace(/ /g, "_"));
    this.doorL = find("Door_L_Hinge") ?? this.doorL;
    this.doorR = find("Door_R_Hinge") ?? this.doorR;
    this.button = find("Touch button glowing concentric disc") ?? this.button;
    this.scene.add(root);
    // compile shaders now, so the walk does not stutter the first time something comes into view
    this.renderer.compile(this.scene, this.camera);
  }

  // ---------- sky and grounds ----------
  private buildGrounds() {
    const s = this.scene;
    // late afternoon: deep blue overhead fading to a peach horizon, low warm sun, long shadows
    s.background = gradientTex([[0, "#2c5aa6"], [0.42, "#6f9ad6"], [0.72, "#c9d7ea"], [0.88, "#f2cfa8"], [1, "#f5dcc0"]]);
    s.fog = new THREE.Fog(0xf0d9c0, 45, 130);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    s.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    s.environmentIntensity = 0.4;

    s.add(new THREE.HemisphereLight(0xbcd2ff, 0xc9a27a, 0.9));
    const sun = new THREE.DirectionalLight(0xffd5a3, 3.2);
    sun.position.set(-22, 20, 26);
    sun.target.position.set(0, 0, 4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 22, bottom: -18, near: 5, far: 90 });
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    s.add(sun, sun.target);

    // soft clouds drifting across the sky, some above the skylight too
    const cloudTex = (seed: number) => {
      const c = document.createElement("canvas"); c.width = 512; c.height = 256;
      const g = c.getContext("2d")!;
      let r = seed;
      const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
      for (let i = 0; i < 26; i++) {
        const x = 80 + rnd() * 352, y = 150 - Math.sin(((x - 80) / 352) * Math.PI) * (40 + rnd() * 60) + rnd() * 30, rad = 40 + rnd() * 55;
        const gr = g.createRadialGradient(x, y, 0, x, y, rad);
        gr.addColorStop(0, "rgba(255,255,255,.9)"); gr.addColorStop(0.55, "rgba(252,246,240,.55)"); gr.addColorStop(1, "rgba(245,235,228,0)");
        g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
      }
      // a warmer, slightly shaded underside, as late sun gives
      g.globalCompositeOperation = "source-atop";
      const under = g.createLinearGradient(0, 110, 0, 220); under.addColorStop(0, "rgba(255,255,255,0)"); under.addColorStop(1, "rgba(214,190,190,.55)");
      g.fillStyle = under; g.fillRect(0, 0, 512, 256);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
    };
    const cloudMats = [1, 2, 3, 4].map((k) => new THREE.SpriteMaterial({ map: cloudTex(k * 7919), transparent: true, depthWrite: false, fog: false, opacity: 0.92 }));
    // placed by direction from where you start, so they sit in the sky you can see around the building
    const spots: [number, number, number][] = [
      [-38, 40, 90], [-22, 52, 110], [-6, 61, 120], [12, 47, 100], [27, 56, 115], [42, 38, 90], [55, 46, 95], [-52, 33, 85], [4, 34, 130],
    ];
    spots.forEach(([az, el, dist], i) => {
      const a = THREE.MathUtils.degToRad(az), e = THREE.MathUtils.degToRad(el);
      const sp = new THREE.Sprite(cloudMats[i % 4]);
      sp.position.set(Math.sin(a) * Math.cos(e) * dist, 1.6 + Math.sin(e) * dist, 19.5 - Math.cos(a) * Math.cos(e) * dist);
      const w = dist * (0.42 + (i % 3) * 0.07); sp.scale.set(w, w * 0.45, 1);
      s.add(sp); this.clouds.push(sp);
    });

    // a paved walk up to the plaza, lawns on both sides, trees and lamp posts
    const walk = new THREE.Mesh(new THREE.PlaneGeometry(9, 26), stdMat(richPavers(21), [2.25, 6.5], { roughness: 0.92 }));
    walk.rotation.x = -Math.PI / 2; walk.position.set(0, -0.035, 29); walk.receiveShadow = true;
    s.add(walk);
    const lawn = new THREE.Mesh(new THREE.PlaneGeometry(160, 130), stdMat(richGrass(4), [55, 45], { roughness: 1 }));
    lawn.rotation.x = -Math.PI / 2; lawn.position.set(0, -0.06, 10); lawn.receiveShadow = true;
    s.add(lawn);
    const curbMat = new THREE.MeshStandardMaterial({ color: 0xd8cfc2, roughness: 0.9 });
    for (const sx of [-1, 1]) { const curb = box(0.3, 0.12, 26, curbMat); curb.position.set(sx * 4.65, 0.0, 29); s.add(curb); }
    const bark = new THREE.MeshStandardMaterial({ color: 0x5b4332, roughness: 1 });
    const leafT = richGrass(9);
    const leafMats = [0x55803a, 0x6a9440, 0x7a9a3c].map((c) => new THREE.MeshStandardMaterial({ color: c, map: leafT.map, bumpMap: leafT.bump, bumpScale: 3, roughness: 1 }));
    const trees: [number, number, number][] = [[-19, 2, 1.25], [19.5, 3, 1.3], [-20, 12, 1.2], [20, 13, 1.15], [-9.5, 21, 1], [10, 22, 1.1], [-10.5, 30, 1.15], [11, 31, 1]];
    for (const [x, z, k] of trees) {
      const g = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18 * k, 0.28 * k, 3 * k, 10), bark); trunk.position.y = 1.5 * k; trunk.castShadow = true; g.add(trunk);
      for (let i = 0; i < 6; i++) {
        const blob = new THREE.Mesh(new THREE.IcosahedronGeometry((1.2 + Math.random() * 0.7) * k, 2), leafMats[i % 3]);
        blob.position.set((Math.random() - 0.5) * 2 * k, (3.4 + Math.random() * 1.4) * k, (Math.random() - 0.5) * 2 * k);
        blob.castShadow = true; g.add(blob);
      }
      g.position.set(x, -0.05, z); s.add(g);
    }
    const iron = new THREE.MeshStandardMaterial({ color: 0x1d1f24, metalness: 0.7, roughness: 0.4 });
    const glow = new THREE.MeshStandardMaterial({ color: 0xffe0b0, emissive: 0xffb15e, emissiveIntensity: 1.6 });
    for (const [x, z] of [[-5.3, 18.5], [5.3, 18.5], [-5.3, 26], [5.3, 26], [-5.3, 33.5], [5.3, 33.5]] as const) {
      const g = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 3.6, 10), iron); pole.position.y = 1.8; pole.castShadow = true; g.add(pole);
      const head = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.14, 0.45, 6), glow); head.position.y = 3.8; g.add(head);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.25, 6), iron); cap.position.y = 4.15; g.add(cap);
      g.position.set(x, -0.04, z); s.add(g);
    }
    // the entrance lanterns on the facade give off a little warm light
    for (const sx of [-1, 1]) { const p = new THREE.PointLight(0xffc888, 3, 5, 2); p.position.set(sx * 2.3, 3.7, 9.9); s.add(p); }
  }


  // ---------- your right hand, as a 3D model ----------
  // Palm down, pointing along -z, with the index finger out. The group's origin is the wrist.
  private buildHand() {
    // Drawn in the same style as the hand holding the magnifying glass: flat cel shading in its colours,
    // with a thin dark outline round every part.
    const bands = new THREE.DataTexture(new Uint8Array([120, 120, 120, 255, 200, 200, 200, 255, 255, 255, 255, 255]), 3, 1);
    bands.minFilter = bands.magFilter = THREE.NearestFilter; bands.needsUpdate = true;
    const toon = (color: number) => new THREE.MeshToonMaterial({ color, gradientMap: bands });
    const skin = toon(0xf6bba4);
    const nail = toon(0xffd6c6);
    const suit = toon(0x6b5657); // the brown coat from the opening
    const shirt = toon(0xf1ecea);
    const brass = toon(0xe0b25a);
    const h = this.hand;
    const along = (geo: THREE.BufferGeometry, len: number) => { geo.rotateX(-Math.PI / 2); geo.translate(0, 0, -len / 2); return geo; };
    // sleeve, cuff and cufflink, wrist
    const sleeve = new THREE.Mesh(along(new THREE.CylinderGeometry(0.047, 0.056, 0.6, 28), 0.6), suit); sleeve.rotation.y = Math.PI; sleeve.position.z = 0.045; h.add(sleeve);
    const cuff = new THREE.Mesh(along(new THREE.CylinderGeometry(0.037, 0.039, 0.035, 28), 0.035), shirt); cuff.rotation.y = Math.PI; cuff.position.z = 0.012; h.add(cuff);
    // the coat's cuff strap and its square brass buckle
    const strapMat = toon(0x564546);
    const strap = new THREE.Mesh(along(new THREE.CylinderGeometry(0.0545, 0.0545, 0.034, 28), 0.034), strapMat); strap.rotation.y = Math.PI; strap.position.z = 0.075; h.add(strap);
    const buckle = new THREE.Mesh(new THREE.TorusGeometry(0.013, 0.0024, 6, 4), brass); buckle.rotation.set(Math.PI / 2, Math.PI / 4, 0); buckle.position.set(0, 0.056, 0.092); h.add(buckle);
    const wrist = new THREE.Mesh(along(new THREE.CapsuleGeometry(0.026, 0.03, 6, 16), 0.05), skin); wrist.scale.set(1.25, 0.8, 1); wrist.position.z = 0.012; h.add(wrist);
    // palm: a rounded slab, a little domed on the back
    const palm = new THREE.Mesh(new RoundedBoxGeometry(0.084, 0.03, 0.095, 4, 0.013), skin); palm.position.set(0, 0, -0.055); h.add(palm);
    const back = new THREE.Mesh(new THREE.SphereGeometry(0.045, 24, 16), skin); back.scale.set(0.95, 0.28, 1.05); back.position.set(0, 0.008, -0.055); h.add(back);
    // fingers: chains of capsules; bends are per joint, negative curls the finger under
    const finger = (x: number, lens: number[], bends: number[], r: number, out: THREE.Object3D[] | null) => {
      let parent: THREE.Object3D = new THREE.Group();
      parent.position.set(x, -0.002, -0.1);
      h.add(parent);
      lens.forEach((len, i) => {
        const joint = new THREE.Group(); joint.rotation.x = bends[i];
        parent.add(joint);
        const rr = r * (1 - i * 0.09);
        const seg = new THREE.Mesh(along(new THREE.CapsuleGeometry(rr, len, 6, 14), len), skin); seg.scale.set(1.08, 0.92, 1);
        joint.add(seg);
        out?.push(joint);
        const next = new THREE.Group(); next.position.z = -len; joint.add(next);
        parent = next;
        if (i === lens.length - 1) {
          const n = new THREE.Mesh(new THREE.SphereGeometry(rr * 0.8, 12, 8), nail); n.scale.set(1, 0.35, 1.3); n.position.set(0, rr * 0.75, len * 0.25 - rr * 0.3); joint.add(n);
          if (out) { this.handTip.position.set(0, -rr * 0.5, -rr * 0.6); next.add(this.handTip); }
        }
      });
    };
    finger(-0.029, [0.046, 0.028, 0.022], [-0.08, -0.12, -0.08], 0.0098, this.handIndex); // index, pointing
    finger(-0.009, [0.048, 0.03, 0.022], [-1.35, -1.25, -0.9], 0.0102, null); // middle, curled
    finger(0.011, [0.045, 0.028, 0.021], [-1.45, -1.25, -0.9], 0.0096, null); // ring
    finger(0.029, [0.036, 0.022, 0.018], [-1.5, -1.2, -0.85], 0.0086, null); // little finger
    // thumb, tucked along the curled fingers
    const thumb = new THREE.Group(); thumb.position.set(-0.04, -0.012, -0.03); thumb.rotation.set(-0.35, 0.75, 0.5); h.add(thumb);
    const t1 = new THREE.Mesh(along(new THREE.CapsuleGeometry(0.0125, 0.04, 6, 14), 0.04), skin); thumb.add(t1);
    const tj = new THREE.Group(); tj.position.z = -0.04; tj.rotation.set(-0.2, 0.55, 0); thumb.add(tj);
    const t2 = new THREE.Mesh(along(new THREE.CapsuleGeometry(0.011, 0.028, 6, 14), 0.028), skin); tj.add(t2);
    const outline = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { color: { value: new THREE.Color(0x3a2624) } },
      vertexShader: "void main(){ vec3 p = position + normal * 0.0011; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }",
      fragmentShader: "uniform vec3 color; void main(){ gl_FragColor = vec4(color, 1.0); }",
    });
    const parts: THREE.Mesh[] = [];
    h.traverse((o) => { if ((o as THREE.Mesh).isMesh) parts.push(o as THREE.Mesh); });
    for (const m of parts) { m.castShadow = true; m.add(new THREE.Mesh(m.geometry, outline)); }
    h.scale.setScalar(1.4);
    h.visible = false;
    this.scene.add(h);
  }

  // Put the hand so its fingertip is on `tip`, the arm coming from low and to the right of your view.
  private placeHand(tip: THREE.Vector3, aimAt: THREE.Vector3, curl: number) {
    const cam = this.camera;
    cam.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const shoulder = cam.position.clone().addScaledVector(right, 0.32).add(V(0, -0.42, 0));
    const dir = aimAt.clone().sub(shoulder).normalize();
    const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), dir, V(0, 1, 0));
    const q = new THREE.Quaternion().setFromRotationMatrix(m);
    // turn the hand a little onto its side, as a hand reaching across does
    q.multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), 0.28));
    this.hand.quaternion.copy(q);
    this.handIndex.forEach((j, i) => (j.rotation.x = [-0.08, -0.12, -0.08][i] - curl * [0.15, 0.35, 0.25][i]));
    this.hand.position.set(0, 0, 0);
    this.hand.updateMatrixWorld(true);
    const tipNow = new THREE.Vector3(); this.handTip.getWorldPosition(tipNow);
    this.hand.position.copy(tip).sub(tipNow);
  }

  private buttonPoint() {
    const v = new THREE.Vector3(); this.button.getWorldPosition(v); return v;
  }
  private handStart(target: THREE.Vector3) {
    const cam = this.camera;
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const fwd = new THREE.Vector3(); cam.getWorldDirection(fwd);
    return cam.position.clone().addScaledVector(right, 0.42).addScaledVector(fwd, 0.25).add(V(0, -0.55, 0)).lerp(target, 0.05);
  }

  // You lean in toward the stand and your hand comes up from below the view onto the button.
  private lean = { from: new THREE.Vector3(), yaw: 0, pitch: 0 };
  async reach() {
    const target = this.buttonPoint().add(V(0, 0.065, 0));
    const p = this.pose;
    this.lean = { from: p.pos.clone(), yaw: p.yaw, pitch: p.pitch };
    const toward = target.clone().sub(p.pos).setY(0).normalize();
    const leanTo = p.pos.clone().addScaledVector(toward, 0.42).add(V(0, -0.05, 0));
    const view = this.aimAngles(V(target.x - 0.35, target.y + 0.05, target.z - 1.1), leanTo); // turn toward the button
    this.hand.visible = true;
    await this.run(0.55, (t) => {
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      p.pos.lerpVectors(this.lean.from, leanTo, e);
      p.yaw = lerp(this.lean.yaw, view.yaw, e);
      p.pitch = lerp(this.lean.pitch, view.pitch, e);
      const k = 1 - (1 - smooth(0.15, 1, t)) ** 3;
      this.placeHand(this.handStart(target).lerp(target, k), target, 0);
    });
  }

  // ...and drops back out of view as you straighten up and turn left to the graphs.
  async retract() {
    const target = this.buttonPoint().add(V(0, 0.065, 0));
    const p = this.pose, at = p.pos.clone(), yaw = p.yaw, pitch = p.pitch;
    const stand = this.lean.from.clone().add(V(-0.25, 0, 0.35));
    const graphs = this.aimAngles(V(0, FLOOR + 2.9, -1.6), stand);
    await this.run(0.8, (t) => {
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      p.pos.lerpVectors(at, stand, e);
      p.yaw = lerp(yaw, graphs.yaw, e);
      p.pitch = lerp(pitch, graphs.pitch, e);
      if (this.hand.visible) this.placeHand(target.clone().lerp(this.handStart(target), Math.min(1, t * 2.2) ** 2), target, 0);
      if (t > 0.5) this.hand.visible = false;
    });
    this.hand.visible = false;
  }

  // ---------- light from the doorway ----------
  private buildDoorway() {
    const s = this.scene;
    const g = new THREE.Group();
    g.position.set(0, LAND, DOOR_Z);
    s.add(g);
    // a bright sheet just behind the doors: the crack of light, then the doorway itself
    this.seam = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W, DOOR_H), new THREE.MeshBasicMaterial({ color: 0xfff6e0, transparent: true, opacity: 0, toneMapped: false }));
    this.seam.position.set(0, DOOR_H / 2 + 0.04, -0.35);
    g.add(this.seam);
    // a dark panel behind the arched glass over the doors, which also closes the gap above the leaves
    const transom = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 2.2), new THREE.MeshStandardMaterial({ color: 0x0c1630, roughness: 0.45, metalness: 0.25, side: THREE.DoubleSide }));
    transom.position.set(0, 4.316 - LAND + 1.1, -0.15);
    g.add(transom);
    // light spilling out of the doorway and down the stairs
    const spillMat = (o: number) => new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { strength: { value: 0 }, color: { value: new THREE.Color(0xffe7b8) }, base: { value: o } },
      vertexShader: "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: "uniform float strength; uniform vec3 color; uniform float base; varying vec3 vP; void main(){ float d = clamp(vP.z / 7.0, 0.0, 1.0); float a = strength * base * (1.0 - d) * (1.0 - d); gl_FragColor = vec4(color * a, a); }",
    });
    const beam = new THREE.BufferGeometry();
    const hw = DOOR_W / 2 - 0.05;
    const near = [V(-hw, 0, 0), V(hw, 0, 0), V(hw, DOOR_H, 0), V(-hw, DOOR_H, 0)];
    const far = [V(-3.8, -LAND, 7), V(3.8, -LAND, 7), V(3.2, -LAND + 0.5, 7), V(-3.2, -LAND + 0.5, 7)];
    const verts: number[] = [];
    const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => verts.push(...a.toArray(), ...b.toArray(), ...c.toArray(), ...a.toArray(), ...c.toArray(), ...d.toArray());
    for (let i = 0; i < 4; i++) quad(near[i], near[(i + 1) % 4], far[(i + 1) % 4], far[i]);
    beam.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    for (const strength of [0.55, 0.35]) {
      const m = new THREE.Mesh(beam, spillMat(strength));
      if (strength < 0.5) m.scale.set(0.8, 0.92, 1);
      g.add(m);
      this.spill.push(m);
    }
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(6, 4), new THREE.MeshBasicMaterial({ map: radialTex("rgba(255,236,190,.9)", "rgba(255,236,190,0)"), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    pool.rotation.x = -Math.PI / 2; pool.position.set(0, 0.012, 1.4);
    g.add(pool); this.spill.push(pool);
    this.doorLight = new THREE.SpotLight(0xffe2b0, 0, 20, 0.75, 0.6, 1.2);
    this.doorLight.position.set(0, 2.6, -1.5);
    this.doorLight.target.position.set(0, -1, 6);
    g.add(this.doorLight, this.doorLight.target);
    // dust in the light
    const n = 220, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = (Math.random() - 0.5) * 4; pos[i * 3 + 1] = Math.random() * 3.5; pos[i * 3 + 2] = Math.random() * 3.5; }
    const pg = new THREE.BufferGeometry(); pg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.motes = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0xfff3d0, size: 0.035, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    g.add(this.motes);
  }

  // ---------- lights and projector in the hall ----------
  private buildHall() {
    const s = this.scene;
    // daylight through the skylight, warm lamps along the walls, a soft fill
    const sky = new THREE.SpotLight(0xeef4ff, 55, 16, 0.62, 0.7, 1.2);
    sky.position.set(0, 11.5, -0.7); sky.target.position.set(0, FLOOR, -0.7);
    s.add(sky, sky.target);
    for (const sx of [-1, 1]) for (const z of [-5, 0, 5]) {
      const p = new THREE.PointLight(0xffcf96, 7, 11, 1.8); p.position.set(sx * 8.6, FLOOR + 4, z); s.add(p);
    }
    const fill = new THREE.PointLight(0xfff2e0, 16, 24, 1.5); fill.position.set(0, FLOOR + 5.5, 3); s.add(fill);
    const back = new THREE.PointLight(0xe8eeff, 10, 14, 1.6); back.position.set(0, FLOOR + 4.5, -6.5); s.add(back);

    // a ring of light rising round the edge of the blue floor: a glowing rim and a wall of soft beams
    const MED = V(0, FLOOR + 0.012, -0.75), MED_R = 3.72;
    const rim = new THREE.Mesh(new THREE.RingGeometry(MED_R - 0.07, MED_R + 0.03, 128), new THREE.MeshBasicMaterial({ color: 0x8cc4ff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
    rim.rotation.x = -Math.PI / 2; rim.position.copy(MED); s.add(rim);
    // the soft wall of white-blue light beams rising from the rim, as before
    const bc = document.createElement("canvas"); bc.width = 1024; bc.height = 256;
    const bg = bc.getContext("2d")!;
    for (let i = 0; i < 1024; i += 2) {
      const beam = Math.max(0, Math.sin(i * 0.11) * 0.5 + Math.sin(i * 0.037 + 1.3) * 0.5);
      const a = 0.12 + 0.88 * beam ** 3;
      const gr = bg.createLinearGradient(0, 256, 0, 0);
      gr.addColorStop(0, `rgba(150,205,255,${a})`); gr.addColorStop(0.35, `rgba(110,170,255,${a * 0.55})`); gr.addColorStop(1, "rgba(90,150,255,0)");
      bg.fillStyle = gr; bg.fillRect(i, 0, 2, 256);
    }
    const beamTex = new THREE.CanvasTexture(bc); beamTex.wrapS = THREE.RepeatWrapping; beamTex.repeat.set(3, 1);
    this.beamWall = new THREE.Mesh(
      new THREE.CylinderGeometry(MED_R, MED_R, 2.6, 160, 1, true),
      new THREE.MeshBasicMaterial({ map: beamTex, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }),
    );
    this.beamWall.position.set(MED.x, FLOOR + 1.3, MED.z); s.add(this.beamWall);

    // swirling streaks of blue light spiralling up round the floor, each brightest at its head and fading at its tail
    this.lightWall = new THREE.Group();
    this.lightWall.position.set(MED.x, FLOOR, MED.z);
    s.add(this.lightWall);
    const streakMat = (core: number, width: number) => new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.NormalBlending, side: THREE.DoubleSide, toneMapped: false,
      uniforms: { time: { value: 0 }, core: { value: core }, phase: { value: 0 }, color: { value: new THREE.Color(0x6cc8ff) }, hot: { value: new THREE.Color(0xffffff) } },
      vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: `uniform float time; uniform float core; uniform float phase; uniform vec3 color; uniform vec3 hot; varying vec2 vUv;
        void main(){
          float u = vUv.x;
          float body = pow(sin(3.14159 * u), 1.4);
          float head = fract(time * 0.22 + phase);
          float d = u - head; d = d - floor(d + 0.5);
          float flare = exp(-pow(d / 0.07, 2.0));
          float across = pow(1.0 - abs(vUv.y - 0.5) * 2.0, ${width.toFixed(1)});
          float a = (0.5 * body + 0.85 * flare * body) * across * core;
          gl_FragColor = vec4(mix(color, hot, flare * 0.8), clamp(a, 0.0, 1.0));
        }`,
    });
    this.streaks = [];
    const spiral = (r0: number, r1: number, h0: number, h1: number, turns: number, start: number, tilt: number) => {
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k <= 120; k++) {
        const t = k / 120, a = start + t * turns * Math.PI * 2, r = lerp(r0, r1, t);
        const p = V(Math.cos(a) * r, lerp(h0, h1, t), Math.sin(a) * r);
        p.y += Math.sin(a) * tilt; // a little tilt, so the loops sit at angles like a whirl
        pts.push(p);
      }
      return new THREE.CatmullRomCurve3(pts);
    };
    const loops: [number, number, number, number, number, number, number][] = [
      [3.75, 3.2, 0.15, 2.9, 1.4, 0, 0.35],
      [3.5, 3.6, 0.5, 3.4, 1.2, 2.2, -0.45],
      [3.85, 3.0, 0.05, 2.2, 1.6, 4.1, 0.25],
    ];
    loops.forEach(([r0, r1, h0, h1, turns, start, tilt], i) => {
      const curve = spiral(r0, r1, h0, h1, turns, start, tilt);
      const core = new THREE.Mesh(new THREE.TubeGeometry(curve, 360, 0.055, 8, false), streakMat(1.0, 0.5));
      const haze = new THREE.Mesh(new THREE.TubeGeometry(curve, 360, 0.24, 8, false), streakMat(0.32, 2.0));
      [core, haze].forEach((m) => { (m.material as THREE.ShaderMaterial).uniforms.phase.value = i * 0.37; this.lightWall.add(m); this.streaks.push(m.material as THREE.ShaderMaterial); });
    });
    // sparkles scattered along the streaks, twinkling
    const sparkPos: number[] = [], sparkPhase: number[] = [], sparkSize: number[] = [];
    loops.forEach(([r0, r1, h0, h1, turns, start, tilt]) => {
      const curve = spiral(r0, r1, h0, h1, turns, start, tilt);
      for (let k = 0; k < 90; k++) {
        const p = curve.getPoint(Math.random());
        p.add(V((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.5));
        sparkPos.push(p.x, p.y, p.z); sparkPhase.push(Math.random() * 6.28); sparkSize.push(0.6 + Math.random() * 1.2);
      }
    });
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.Float32BufferAttribute(sparkPos, 3));
    sg.setAttribute("phase", new THREE.Float32BufferAttribute(sparkPhase, 1));
    sg.setAttribute("size", new THREE.Float32BufferAttribute(sparkSize, 1));
    const sparkMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false,
      uniforms: { time: { value: 0 }, scale: { value: 240 } },
      vertexShader: `attribute float phase; attribute float size; uniform float time; uniform float scale; varying float vA;
        void main(){ vA = pow(0.5 + 0.5 * sin(time * 2.6 + phase * 3.0), 5.0);
          vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * scale * (0.4 + vA) / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vA;
        void main(){ vec2 c = gl_PointCoord - 0.5; float d = length(c);
          float star = max(0.0, 1.0 - d * 2.0); star = star * star + 0.6 * max(0.0, 1.0 - abs(c.x) * 14.0) * max(0.0, 1.0 - abs(c.y) * 2.2) + 0.6 * max(0.0, 1.0 - abs(c.y) * 14.0) * max(0.0, 1.0 - abs(c.x) * 2.2);
          float a = clamp(star, 0.0, 1.0) * vA; if (a < 0.02) discard;
          gl_FragColor = vec4(mix(vec3(0.62, 0.86, 1.0), vec3(1.0), star), a); }`,
    });
    this.lightWall.add(new THREE.Points(sg, sparkMat));
    this.streaks.push(sparkMat);

    // the projector on the floor and its beam, under the holograms
    const ringMat = (o: number) => new THREE.MeshBasicMaterial({ color: 0x8fb2ff, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    for (const [r, w, o] of [[1.5, 0.05, 0.7], [1.1, 0.03, 0.55], [0.7, 0.06, 0.8], [2.1, 0.02, 0.35]] as const) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r - w, r, 64), ringMat(o));
      ring.rotation.x = -Math.PI / 2; ring.position.copy(PROJECTOR);
      s.add(ring); this.rings.push(ring);
    }
    this.beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.85, 1.15, 2.2, 48, 1, true),
      new THREE.MeshBasicMaterial({ map: gradientTex([[0, "rgba(150,185,255,0)"], [1, "rgba(150,185,255,.35)"]]), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, opacity: 0.22 }),
    );
    this.beam.position.set(PROJECTOR.x, FLOOR + 1.1, PROJECTOR.z); s.add(this.beam);
  }

  // Holograms are drawn on canvases so they carry the real map and charts.
  setHolograms(draw: { map: (g: CanvasRenderingContext2D, w: number, h: number) => void }) {
    // called again once the map outline has loaded: replace the panels drawn before it
    const keep = this.holo.length ? (this.holo[0].material as THREE.MeshBasicMaterial).opacity : null;
    this.holo.forEach((h) => { this.scene.remove(h); (h.material as THREE.MeshBasicMaterial).map?.dispose(); });
    this.holo = []; this.holoGlow = [];
    const glow = radialTex("rgba(90,150,255,.7)", "rgba(120,165,255,0)");
    const panel = (w: number, h: number, paint: (g: CanvasRenderingContext2D, W: number, H: number) => void) =>
      canvasTex(Math.round(w * 400), Math.round(h * 400), (g) => {
        const W = g.canvas.width, H = g.canvas.height;
        g.fillStyle = "rgba(64,128,226,.92)"; g.fillRect(0, 0, W, H);
        g.strokeStyle = "rgba(150,205,255,1)"; g.lineWidth = 8; g.strokeRect(3, 3, W - 6, H - 6);
        g.fillStyle = "rgba(220,232,255,.9)"; g.fillRect(28, 26, W * 0.28, 10);
        paint(g, W, H);
      }, false);
    const y0 = FLOOR;
    const specs: [number, number, number, number, number, number, (g: CanvasRenderingContext2D, W: number, H: number) => void][] = [
      [3.0, 1.95, 0, y0 + 3.05, -1.9, 0.12, (g, W, H) => draw.map(g, W, H)],
      [1.9, 1.37, -2.75, y0 + 2.7, -1.2, 0.42, (g, W, H) => {
        const hs = [0.32, 0.5, 0.42, 0.72, 0.6, 0.85];
        hs.forEach((v, i) => { g.fillStyle = "rgba(120,195,255,1)"; g.fillRect(50 + i * (W - 100) / 6, H - 40 - v * (H - 110), (W - 100) / 6 - 18, v * (H - 110)); });
      }],
      [1.85, 1.72, 2.85, y0 + 2.95, -1.6, -0.1, (g, W, H) => {
        const r = Math.min(W, H) * 0.3, cx = W / 2, cy = H / 2 + 14;
        g.lineWidth = r * 0.42; g.strokeStyle = "rgba(120,170,255,.4)"; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = "rgba(140,215,255,1)"; g.beginPath(); g.arc(cx, cy, r, -Math.PI / 2, Math.PI * 0.9); g.stroke();
      }],
      [1.3, 0.85, -4.6, y0 + 3.9, -3.2, 0.55, (g, W, H) => {
        g.strokeStyle = "rgba(200,220,255,.9)"; g.lineWidth = 6; g.beginPath();
        [0.7, 0.5, 0.58, 0.35, 0.42, 0.2].forEach((v, i) => { const x = 40 + i * (W - 80) / 5, y = 60 + v * (H - 100); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
      }],
      [1.3, 0.95, 4.7, y0 + 4.1, -3.4, -0.3, (g, W, H) => {
        for (let i = 0; i < 4; i++) { g.fillStyle = "rgba(200,220,255,.85)"; g.beginPath(); g.arc(50, 80 + i * (H - 110) / 4, 12, 0, 7); g.fill(); g.fillRect(80, 72 + i * (H - 110) / 4, W * 0.55, 14); }
      }],
    ];
    for (const [w, h, x, y, z, ry, paint] of specs) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: panel(w, h, paint), transparent: true, opacity: this.holoOn ? this.holoBase : 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
      m.position.set(x, y, z); m.rotation.y = ry;
      m.renderOrder = 10; // drawn after the window glass behind it, so the glass never shows on top
      const gl = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.5, h * 1.6), new THREE.MeshBasicMaterial({ map: glow, transparent: true, opacity: this.holoOn ? 0.4 : 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      gl.position.set(0, 0, -0.05); gl.renderOrder = 9; m.add(gl);
      this.scene.add(m); this.holo.push(m); this.holoGlow.push(gl);
      if (keep !== null) { (m.material as THREE.MeshBasicMaterial).opacity = keep; (gl.material as THREE.MeshBasicMaterial).opacity = keep * 0.5; }
    }
  }

  // ---------- running ----------
  setSize(w: number, h: number) {
    this.w = w; this.h = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep the building in view on tall phone screens too
    this.camera.fov = w / h < 1 ? 81 : 64;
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
    if (this.lightWall) this.lightWall.rotation.y = -time * 0.35;
    if (this.beamWall) { this.beamWall.rotation.y = time * 0.12; (this.beamWall.material as THREE.MeshBasicMaterial).opacity = 0.72 + 0.13 * Math.sin(time * 1.7); }
    this.streaks.forEach((m) => (m.uniforms.time.value = time));
    this.clouds.forEach((c, i) => (c.position.x += 0.012 + (i % 3) * 0.004));
    this.holo.forEach((h, i) => (h.position.y += Math.sin(time * 1.3 + i) * 0.0009));
    (this.motes.geometry.attributes.position as THREE.BufferAttribute).array.forEach((_, i, a) => {
      if (i % 3 === 1) { (a as Float32Array)[i] += 0.0015; if (a[i] > 3.6) (a as Float32Array)[i] = 0; }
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

  // From the end of the walk, across the plaza, up the stairs, to the doors.
  async climb() {
    this.look.x = 0; this.look.y = 0;
    const door = V(0, 3.0, DOOR_Z);
    const steps: Parameters<IntroWorld["walk"]>[0] = [];
    // strides to the foot of the stairs
    const z0 = this.pose.pos.z, zFoot = STAIR_FRONT + 0.35, n = 6;
    for (let i = 1; i <= n; i++) steps.push({ to: V(0, EYE, lerp(z0, zFoot, i / n)), dur: i === 1 ? 0.38 : 0.3, look: V(0, 4.4, DOOR_Z), pitch: -0.05 * (i / n) });
    // one stair per step, looking down at the stairs a little; a stumble on the fourth
    for (let i = 0; i < STAIRS; i++) {
      const top = (i + 1) * STAIR_R, z = STAIR_FRONT - i * STAIR_T - STAIR_T / 2;
      steps.push({ to: V(0, top + EYE, z), dur: i === 3 ? 0.55 : 0.32, kind: i === 3 ? "stumble" : "stair", look: door, pitch: -0.16 });
    }
    // a calm pace onto the landing, slowing at the doors
    steps.push({ to: V(0, LAND + EYE, STOP_Z), dur: 0.42, look: door, pitch: 0.02 });
    await this.walk(steps);
  }

  async openDoors() {
    this.holoOn = true;
    const seam = this.seam.material as THREE.MeshBasicMaterial;
    await this.run(0.16, (t) => (seam.opacity = t));
    await this.run(1.0, (t) => {
      const k = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      this.doorL.rotation.y = 2.35 * k;
      this.doorR.rotation.y = -2.35 * k;
      // the light shines out as the doors part, then settles away so it is not in your way
      const glow = smooth(0, 0.35, t) * (1 - smooth(0.55, 1, t));
      this.spill.forEach((m) => {
        if (m.material instanceof THREE.ShaderMaterial) m.material.uniforms.strength.value = glow;
        else (m.material as THREE.MeshBasicMaterial).opacity = 0.8 * glow;
      });
      (this.motes.material as THREE.PointsMaterial).opacity = 0.8 * glow;
      this.doorLight.intensity = 60 * glow;
      seam.opacity = 1 - smooth(0.2, 1, t);
      // the graphs light up in the hall as the doors part
      const show = smooth(0.25, 0.95, t);
      this.holo.forEach((h) => ((h.material as THREE.MeshBasicMaterial).opacity = this.holoBase * show));
      this.holoGlow.forEach((g) => ((g.material as THREE.MeshBasicMaterial).opacity = 0.4 * show));
    });
  }

  // Through the doorway, a look into the hall, then a turn to the records stand on the right.
  async enter() {
    const target = V(3.3, FLOOR + 1.9, -1.6); // the stand ahead and to the right, the holograms on the left
    const final = V(KIOSK.x - 0.75, FLOOR + EYE, KIOSK.z + 1.15); // a step back from the stand; you lean in to press
    const y = (z: number) => (z > DOOR_Z ? LAND : FLOOR) + EYE;
    const path: [number, number][] = [[0, 10.4], [0, 9.6], [0.25, 8.9], [0.8, 8.25], [1.4, 7.6]];
    const pts = [...path.map(([x, z]) => V(x, y(z), z)), final];
    const ahead = V(0, FLOOR + 2.6, -4);
    const looks = pts.map((_, i) => (i < 3 ? ahead : target));
    await this.walk(pts.map((p, i) => ({ to: p, dur: i === pts.length - 1 ? 0.5 : i < 3 ? 0.3 : 0.35, look: looks[i], pitch: 0 })));
  }

  // The hand lands on the touch panel: it lights up, the projector flares, the holograms sharpen.
  async press() {
    const beam = this.beam.material as THREE.MeshBasicMaterial;
    const target = this.buttonPoint().add(V(0, 0.065, 0));
    await this.run(0.7, (t) => {
      const push = bump(t, 0.18, 0.1);
      if (this.hand.visible) this.placeHand(target.clone().add(V(0, -0.014 * push, 0)), target, push);
      this.buttonMats.forEach((m, i) => (m.emissiveIntensity = this.buttonBase[i] * (1 + 3 * bump(t, 0.25, 0.25))));
      beam.opacity = 0.22 + 0.5 * bump(t, 0.35, 0.3) + 0.08 * t;
      this.rings.forEach((r) => r.scale.setScalar(1 + 0.12 * bump(t, 0.3, 0.25)));
      this.holo.forEach((h) => ((h.material as THREE.MeshBasicMaterial).opacity = lerp(this.holoBase, 0.9, smooth(0.1, 0.8, t))));
      this.holoGlow.forEach((g) => ((g.material as THREE.MeshBasicMaterial).opacity = 0.4 + 0.5 * smooth(0.1, 0.8, t)));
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

