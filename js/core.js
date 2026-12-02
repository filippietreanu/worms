'use strict';
/* ============================================================================
   WORMS ARMAGEDDON · DELUXE EDITION — web edition
   core.js — constants, palette, maths helpers, seeded RNG, settings, tables
   ============================================================================ */

const GAME_NAME = 'Worms Armageddon – Deluxe Edition';
const STORAGE_KEY = 'worms-deluxe-settings-v1';
const UI_FONT = '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Roboto, Arial, sans-serif';

// ---------------------------------------------------------------- geometry --
const VW = 1280, VH = 720;          // world size (the whole battlefield)
const FPS = 60;
const STEP_MS = 1000 / FPS;
const GRAVITY = 0.19;
const WATER_START = 592;            // waterline at match start
const WATER_RISE = 13;              // px per sudden-death round
const GROUND_MIN = 228;             // highest allowed terrain surface
const GROUND_MAX = WATER_START - 54;
const BG_X0 = -320;                 // parallax layers start this far left of the world
const BG_W = VW + 640;              // ...and are this wide
const MIN_VIEW_H = 520;             // world rows that always stay visible at rest
const CAM_TOP = -260;               // how far above the world the camera may look
const SKY_Y0 = CAM_TOP - 60;        // the baked sky starts this high
const TAU = Math.PI * 2;

// ----------------------------------------------------------------- palette --
const PAL = {
  SKY_TOP: [38, 92, 166], SKY_MID: [112, 174, 224], SKY_LOW: [188, 222, 238], HORIZON: [226, 232, 214],
  TREE_DK: [38, 74, 62], TREE_MID: [52, 96, 74], TREE_HI: [74, 122, 86],
  GRASS_HI: [148, 210, 104], GRASS: [104, 172, 78], GRASS_DK: [66, 124, 58], MOSS: [86, 146, 66],
  DIRT_HI: [158, 114, 70], DIRT: [124, 88, 54], DIRT_MID: [104, 74, 46], DIRT_DK: [82, 58, 36],
  STONE_HI: [142, 136, 130], STONE: [108, 104, 100], STONE_DK: [76, 74, 74], CAVE_DK: [44, 40, 40],
  SCORCH: [52, 36, 24], SCORCH_DK: [28, 20, 16],
  WATER_SKIN: [142, 202, 222], WATER_TOP: [58, 128, 178], WATER_MID: [26, 84, 142], WATER_DEEP: [8, 34, 78],
  FOAM: [232, 248, 255],
  FIRE_CORE: [255, 244, 190], FIRE_HI: [255, 196, 66], FIRE: [244, 118, 30], FIRE_DK: [184, 58, 20],
  EMBER: [255, 132, 44], SMOKE: [120, 120, 126], SMOKE_LT: [176, 176, 182], BLOOD: [196, 42, 42],
  GOLD: [255, 214, 96], WHITE: [255, 255, 255],
};

// ------------------------------------------------------------------ helpers --
const clamp = (v, lo, hi) => (v < lo ? lo : (v > hi ? hi : v));
const lerp = (a, b, t) => a + (b - a) * t;
const approach = (cur, target, rate) => cur + (target - cur) * clamp(rate, 0, 1);
function smoothTo(a, b, t) { t = clamp(t, 0, 1); return a + (b - a) * (t * t * (3 - 2 * t)); }
function mixc(c1, c2, t) {
  t = clamp(t, 0, 1);
  return [(c1[0] + (c2[0] - c1[0]) * t) | 0, (c1[1] + (c2[1] - c1[1]) * t) | 0, (c1[2] + (c2[2] - c1[2]) * t) | 0];
}
function shade(c, k) { return [clamp(c[0] * k, 0, 255) | 0, clamp(c[1] * k, 0, 255) | 0, clamp(c[2] * k, 0, 255) | 0]; }
function rgb(c) { return 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')'; }
function rgba(c, a) { return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + clamp(a, 0, 1).toFixed(3) + ')'; }
const hypot = Math.hypot;

// ---------------------------------------------------------------- seeded RNG --
class RNG {
  constructor(seed) { this.s = (seed >>> 0) || 0x9e3779b9; }
  next() {                                   // mulberry32
    let t = (this.s = (this.s + 0x6D2B79F5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  uniform(a, b) { return a + (b - a) * this.next(); }
  int(a, b) { return a + Math.floor(this.next() * (b - a + 1)); }
  pick(arr) { return arr[Math.floor(this.next() * arr.length) % arr.length]; }
}

// Unseeded gameplay randomness (Python's module-level `random`).
const R = {
  uniform: (a, b) => a + (b - a) * Math.random(),
  int: (a, b) => a + Math.floor(Math.random() * (b - a + 1)),
  pick: (arr) => arr[Math.floor(Math.random() * arr.length) % arr.length],
  chance: (p) => Math.random() < p,
  gauss(mu = 0, sigma = 1) {
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return mu + sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
  },
  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
    return arr;
  },
  sample(arr, n) { return R.shuffle(arr.slice()).slice(0, n); },
};

// Integer hash -> 0..2^32-1 (used for deterministic texture detail).
function ihash(x, y, seed) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Deterministic smooth 1-D noise, values in -1..1 (port of value_noise_1d). */
function valueNoise1D(seed, period, octaves = 4, falloff = 0.5) {
  const rng = new RNG(seed);
  const tables = [];
  let per = period;
  for (let o = 0; o < octaves; o++) {
    per = Math.max(2, per >> 1);
    const tab = new Float32Array(per + 2);
    for (let i = 0; i < per + 2; i++) tab[i] = rng.next() * 2 - 1;
    tables.push([per, tab, Math.pow(falloff, o)]);
  }
  return (x) => {
    let total = 0, ampSum = 0;
    for (let k = 0; k < tables.length; k++) {
      const per = tables[k][0], tab = tables[k][1], amp = tables[k][2];
      const L = tab.length - 1;
      let pos = (x / per) % L;
      if (pos < 0) pos += L;
      const i = Math.floor(pos);
      let f = pos - i;
      f = f * f * (3 - 2 * f);
      total += (tab[i] * (1 - f) + tab[i + 1] * f) * amp;
      ampSum += amp;
    }
    return total / Math.max(ampSum, 1e-6);
  };
}

/** Tileable 256x256 value noise (two octaves), -1..1. Used to mottle the ground. */
const NOISE256 = (() => {
  const N = 256, out = new Float32Array(N * N);
  const rng = new RNG(1337);
  const layer = (cell, amp) => {
    const g = Math.ceil(N / cell);
    const lat = new Float32Array(g * g);
    for (let i = 0; i < lat.length; i++) lat[i] = rng.next() * 2 - 1;
    for (let y = 0; y < N; y++) {
      const gy = y / cell, iy = Math.floor(gy), fy0 = gy - iy, fy = fy0 * fy0 * (3 - 2 * fy0);
      const y0 = iy % g, y1 = (iy + 1) % g;
      for (let x = 0; x < N; x++) {
        const gx = x / cell, ix = Math.floor(gx), fx0 = gx - ix, fx = fx0 * fx0 * (3 - 2 * fx0);
        const x0 = ix % g, x1 = (ix + 1) % g;
        const a = lat[y0 * g + x0], b = lat[y0 * g + x1], c = lat[y1 * g + x0], d = lat[y1 * g + x1];
        out[y * N + x] += (lerp(lerp(a, b, fx), lerp(c, d, fx), fy)) * amp;
      }
    }
  };
  layer(32, 0.65);
  layer(8, 0.35);
  return out;
})();

// ------------------------------------------------------------------ tables --
const TEAM_PRESETS = [
  ['RED VIPERS', [226, 68, 58]],
  ['BLUE THUNDER', [66, 128, 228]],
  ['GOLDEN HAGGIS', [236, 186, 60]],
  ['EMERALD ELKS', [84, 194, 104]],
  ['PURPLE PUMAS', [170, 96, 226]],
  ['TEAL TITANS', [52, 192, 196]],
  ['PINK PANTHERS', [238, 118, 168]],
  ['IRON JELLYBABIES', [150, 158, 170]],
];

const WORM_NAMES = [
  'Sir Kill-a-lot', 'Private Phat', 'Sgt. Slaughter', 'Danger Dan', 'Lady Luck',
  'Tiny Tim', 'Major Moolah', 'Mad Madge', 'Cool Cyclone', 'Doc Hollerin',
  'Baron von Bomb', 'Wee Weasel', 'Rocket Ray', 'Frosty Bill', 'Greasy Gus',
  'Killer Kate', 'Hammer Head', 'Slim Pickens', 'Bombsaway Bob', 'Nasty Ned',
];

const MAP_STYLES = ['hills', 'mesa', 'canyon', 'islands'];

const WEAPONS = {
  bazooka:   { label: 'BAZOOKA', ammo: -1, kind: 'shell', radius: 54, damage: 46, speed: 13.8,
               hint: 'Straight-flying rocket. Unlimited ammo.' },
  grenade:   { label: 'GRENADE', ammo: 4, kind: 'bounce', radius: 62, damage: 56, speed: 8.6, fuse: 150,
               hint: 'Bounces. Timed fuse - drop it in a hole.' },
  shotgun:   { label: 'SHOTGUN', ammo: 4, kind: 'pellets', radius: 0, damage: 13, speed: 11.0, pellets: 8,
               hint: 'Close range spray of pellets.' },
  airstrike: { label: 'AIRSTRIKE', ammo: 2, kind: 'plane', radius: 46, damage: 42, speed: 0, bombs: 4,
               hint: 'Point at a spot - a plane bombs it.' },
  cluster:   { label: 'CLUSTER', ammo: 2, kind: 'cluster', radius: 48, damage: 34, speed: 11.2, sub: 7,
               sub_radius: 28, sub_damage: 24, hint: 'Shell bursts into bomblets that keep bouncing.' },
  napalm:    { label: 'NAPALM', ammo: 2, kind: 'napalm', radius: 44, damage: 30, speed: 9.4, flames: 5,
               hint: 'Splits into canisters, then burns the ground.' },
  mine:      { label: 'MINE', ammo: 3, kind: 'mine', radius: 60, damage: 58, speed: 8.2,
               hint: 'Stick a mine down. It blows when an enemy walks by.' },
  chop:      { label: 'KARATE', ammo: 4, kind: 'melee', radius: 0, damage: 38, speed: 0,
               hint: 'Melee hit. Stand next to an enemy and punch.' },
};
const WEAPON_ORDER = ['bazooka', 'grenade', 'shotgun', 'airstrike', 'cluster', 'napalm', 'mine', 'chop'];

const WIND_FACTOR = { shell: 0.22, bounce: 0.85, pellet: 0.30, bomb: 1.0, bomblet: 0.75, canister: 0.65, mine: 0.8 };
function weaponKind(w) {
  return ({ bazooka: 'shell', grenade: 'bounce', shotgun: 'pellet', airstrike: 'bomb',
            cluster: 'bounce', napalm: 'canister', mine: 'mine' })[w] || 'shell';
}

const QUALITY_LEVELS = ['low', 'medium', 'high'];
const QUALITY = {
  low:    { particles: 0.4, reflections: false, bloom: false, rays: false, detail: false, maxParticles: 240, dpr: 1 },
  medium: { particles: 0.7, reflections: true,  bloom: true,  rays: false, detail: true,  maxParticles: 560, dpr: 1.5 },
  high:   { particles: 1.0, reflections: true,  bloom: true,  rays: true,  detail: true,  maxParticles: 1000, dpr: 2 },
};

// ---------------------------------------------------------------- platform --
const PREFERS_TOUCH = (() => {
  try { return matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(any-pointer: fine)').matches); }
  catch (e) { return false; }
})();

// ---------------------------------------------------------------- settings --
const SETTING_DEFAULTS = {
  mode: 'pve',              // pve | pvp | cpu
  difficulty: 'normal',     // easy | normal | hard
  map: 'hills',
  worms_per_team: 3,
  team_a: 0,
  team_b: 1,
  sudden_death: true,
  turn_seconds: 30,
  music: 0.5,
  sfx: 0.8,
  quality: PREFERS_TOUCH ? 'medium' : 'high',
  zoom: true,               // cinematic camera
  aim_guide: true,          // dotted trajectory preview
  shake: true,
  vibrate: true,
  touch_controls: 'auto',   // auto | on | off
  show_fps: false,
};

class Settings {
  constructor() {
    this.data = Object.assign({}, SETTING_DEFAULTS);
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const loaded = JSON.parse(raw);
        for (const k in loaded) {
          if (k in this.data && typeof loaded[k] === typeof this.data[k]) this.data[k] = loaded[k];
        }
      }
    } catch (e) { /* private mode / blocked storage: just use defaults */ }
  }
  get(k, d) { return k in this.data ? this.data[k] : d; }
  set(k, v) { this.data[k] = v; this.save(); }
  save() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data)); } catch (e) { /* ignore */ } }
  get q() { return QUALITY[this.data.quality] || QUALITY.high; }
}

/** Visible world size at zoom 1 for a given screen aspect (always shows the full width). */
function baseView(aspect) {
  if (VW / aspect >= MIN_VIEW_H) return { vw: VW, vh: VW / aspect };
  return { vw: MIN_VIEW_H * aspect, vh: MIN_VIEW_H };
}

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
