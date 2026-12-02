'use strict';
/* ============================================================================
   terrain.js — height-map terrain: true craters, layered strata, sun shading.
   The ground is painted per texel into an ImageData texture (2x on sharp
   screens), with mottling, grain, pebbles, scorch marks and grass dressing.
   ============================================================================ */

const FLOWER_COLS = [[248, 232, 96], [238, 120, 158], [206, 216, 255], [255, 196, 128]];
const STRATA = [0, 1, 2, 3, 4].map((k) => shade(mixc(PAL.STONE, PAL.STONE_DK, (k + 0.5) / 5), 1 - 0.045 * (k % 2)));
const ROOTLINE = mixc(PAL.GRASS_DK, PAL.DIRT_DK, 0.55);
const PEB_SOIL = [PAL.STONE_HI, PAL.STONE, PAL.DIRT_DK, [150, 128, 104]];
const PEB_STONE = [PAL.STONE_HI, [168, 162, 154], PAL.STONE_DK, [122, 116, 110]];
const packRGBA = (c, a) => (a << 24) | (c[2] << 16) | (c[1] << 8) | c[0];

class Terrain {
  constructor(style, seed, detail, tres) {
    this.style = MAP_STYLES.includes(style) ? style : 'hills';
    this.seed = seed >>> 0;
    this.detail = !!detail;
    this.tres = tres === 2 ? 2 : 1;
    this.h = new Int16Array(VW);
    this.rock = new Int16Array(VW);
    this.cap = new Int16Array(VW);
    this.scorch = new Float32Array(VW);
    this.light = new Float32Array(VW).fill(1);
    this.graves = [];
    this.canvas = document.createElement('canvas');
    this.canvas.width = VW * this.tres;
    this.canvas.height = VH * this.tres;
    this.ctx = this.canvas.getContext('2d');
    this.img = this.ctx.createImageData(this.canvas.width, this.canvas.height);
    this.px = new Uint32Array(this.img.data.buffer);
    this.genHeights();
    this.rebuild();
  }

  // ------------------------------------------------------------------ gen --
  genHeights() {
    const s = this.seed, st = this.style;
    const n1 = valueNoise1D(s, 320, 4, 0.55), n2 = valueNoise1D(s + 977, 78, 4, 0.5), n3 = valueNoise1D(s + 313, 21, 3, 0.35);
    const p1 = new RNG(s + 5).uniform(0, TAU), p2 = new RNG(s + 6).uniform(0, TAU);
    // islands are allowed to dip under the river, so they really are islands
    const hiLimit = st === 'islands' ? WATER_START + 40 : GROUND_MAX;
    let hs = new Float64Array(VW);
    for (let x = 0; x < VW; x++) {
      let y;
      if (st === 'hills') {
        y = 448 + 52 * Math.sin(x * 0.0041 + p1) + 22 * Math.sin(x * 0.0109 + p2) + 44 * n1(x) + 14 * n2(x) + 5 * n3(x);
      } else if (st === 'mesa') {
        y = 444 + 38 * Math.sin(x * 0.0033 + p1) + 36 * n1(x);
        const step = 68;
        y = smoothTo(Math.floor(y / step) * step + step * 0.55, y, 0.42);
        y += 6 * n2(x);
      } else if (st === 'canyon') {
        const wall = Math.abs(x - VW * 0.5) / (VW * 0.5);
        y = 374 + 186 * Math.pow(wall, 1.35) + 32 * Math.sin(x * 0.016 + p2) * (0.35 + wall) + 22 * n1(x) + 9 * n2(x);
      } else {
        // narrower than the original so the channels between islands really are under water
        const sea = WATER_START + 32;
        let best = 1e9;
        for (const [c, amp] of [[VW * 0.17, 262], [VW * 0.5, 318], [VW * 0.85, 254]]) {
          best = Math.min(best, sea - amp * Math.exp(-(((x - c) / 124) ** 2)));
        }
        y = best + 15 * n1(x) + 6 * n2(x);
      }
      hs[x] = clamp(y, GROUND_MIN, hiLimit);
    }
    if (st === 'hills' || st === 'islands') {
      for (let p = 0; p < 3; p++) {
        const out = hs.slice();
        for (let x = 0; x < VW; x++) out[x] = 0.25 * hs[Math.max(0, x - 2)] + 0.5 * hs[x] + 0.25 * hs[Math.min(VW - 1, x + 2)];
        hs = out;
      }
    }
    for (let x = 0; x < VW; x++) this.h[x] = Math.floor(hs[x]);
    const nrock = valueNoise1D(s + 4242, 300, 3, 0.5), ncap = valueNoise1D(s + 8081, 64, 3, 0.5);
    for (let x = 0; x < VW; x++) {
      // the stone stratum is an absolute depth: digging down reveals rock
      this.rock[x] = clamp(Math.floor(454 + 100 * nrock(x)), 0, VH - 1);
      this.cap[x] = clamp(Math.floor(11 + 5 * ncap(x)), 7, 18);
    }
  }

  // --------------------------------------------------------------- queries --
  heightAt(x) { return this.h[clamp(x | 0, 0, VW - 1)]; }
  isSolid(x, y) { const ix = x | 0; return ix >= 0 && ix < VW && y >= this.h[ix]; }
  dryAt(x, level) { return this.heightAt(x) < level - 4; }

  // ----------------------------------------------------------------- light --
  /** Sun shading from slope + cheap ambient occlusion, then de-banded. */
  computeLight(x0, x1) {
    const h = this.h;
    x0 = Math.max(0, x0); x1 = Math.min(VW - 1, x1);
    const lo = Math.max(0, x0 - 14), hi = Math.min(VW - 1, x1 + 14);
    const winLo = Math.max(0, lo - 96), winHi = Math.min(VW, hi + 96 + 1);
    const prefix = new Float64Array(winHi - winLo + 1);
    for (let i = winLo; i < winHi; i++) prefix[i - winLo + 1] = prefix[i - winLo] + h[i];
    const raw = new Float32Array(hi - lo + 1);
    for (let x = lo; x <= hi; x++) {
      const a = h[Math.max(0, x - 7)], b = h[Math.min(VW - 1, x + 7)];
      let light = 1.07 - 0.34 * Math.tanh(((b - a) / 14) * 0.75);
      const i0 = clamp(x - 58, winLo, winHi - 1) - winLo, i1 = clamp(x + 58, winLo, winHi - 1) - winLo;
      const avg = (prefix[i1 + 1] - prefix[i0]) / Math.max(1, i1 - i0 + 1);
      const depth = clamp((h[x] - avg) / 96, -1, 1);
      light *= 1 - 0.13 * Math.max(0, depth);
      raw[x - lo] = light;
    }
    const half = Math.min(9, Math.max(1, (hi - lo) >> 1));
    for (let x = x0; x <= x1; x++) {
      let total = 0, count = 0;
      for (let k = x - half; k <= x + half; k++) {
        total += (k >= lo && k <= hi) ? raw[k - lo] : this.light[clamp(k, 0, VW - 1)];
        count++;
      }
      this.light[x] = clamp(total / count, 0.62, 1.24);
    }
  }

  // ----------------------------------------------------------------- paint --
  rebuild() {
    this.computeLight(0, VW - 1);
    this.paint(0, VW - 1, 0);
  }

  /** Repaint world columns x0..x1, from row yTop down. */
  paint(x0, x1, yTop) {
    x0 = Math.max(0, x0 | 0); x1 = Math.min(VW - 1, x1 | 0);
    if (x1 < x0) return;
    const tr = this.tres, TW = VW * tr, TH = VH * tr;
    const tx0 = x0 * tr, ncol = (x1 - x0 + 1) * tr;
    const ty0 = clamp(Math.floor((yTop || 0) * tr), 0, TH - 1);
    const hArr = this.h, detail = this.detail, seed = this.seed;
    const H = new Float32Array(ncol), GE = new Float32Array(ncol), SE = new Float32Array(ncol), T3 = new Float32Array(ncol);
    const LT = new Float32Array(ncol), SC = new Float32Array(ncol), CP = new Float32Array(ncol), WX = new Float32Array(ncol);
    const NX = new Int32Array(ncol), EDT = new Uint8Array(ncol), EDE = new Float32Array(ncol);
    const BL = new Float32Array(ncol), BLC = new Int32Array(ncol), FLY = new Float32Array(ncol), FLC = new Int32Array(ncol);
    for (let i = 0; i < ncol; i++) {
      const tx = tx0 + i, wx = (tx + 0.5) / tr;
      const c = Math.min(VW - 1, Math.floor(wx));
      let hs;
      if (tr === 1) hs = hArr[c];
      else {
        const u = wx - 0.5, c0 = clamp(Math.floor(u), 0, VW - 1), c1 = Math.min(VW - 1, c0 + 1), f = clamp(u - c0, 0, 1);
        hs = hArr[c0] * (1 - f) + hArr[c1] * f;
      }
      const cap = this.cap[c];
      const rockLine = Math.max(this.rock[c], hs + cap + 16);
      const gEnd = Math.min(hs + cap, rockLine, VH);
      H[i] = hs; GE[i] = gEnd; SE[i] = Math.min(rockLine, VH); CP[i] = cap;
      T3[i] = hs + Math.max(1, Math.floor((gEnd - hs) / 3));
      LT[i] = this.light[c]; SC[i] = this.scorch[c]; WX[i] = wx;
      NX[i] = ((wx * 0.5) | 0) & 255;
      const h = hArr[c], prev = c > 0 ? hArr[c - 1] : h, nxt = c < VW - 1 ? hArr[c + 1] : h;
      if (h - prev > 5) { EDT[i] = 1; EDE[i] = h + Math.min(14, h - prev); }
      else if (prev - h > 5) { EDT[i] = 2; EDE[i] = prev; }
      else if (nxt - h > 9) { EDT[i] = 3; EDE[i] = h + 8; }
      if (detail && this.scorch[c] < 0.5 && h < WATER_START) {
        const r = ihash(c, 11, seed);
        if ((r & 1023) < 430 && (tr === 1 || (tx & 1) === ((r >>> 10) & 1))) {
          BL[i] = 2 + ((r >>> 12) % 3);
          BLC[i] = packRGBA(shade([PAL.GRASS, PAL.MOSS, PAL.GRASS_HI][(r >>> 16) % 3], this.light[c] * 0.96), 255);
        }
        const r2 = ihash(c, 29, seed);
        if ((r2 & 1023) < 31) { FLY[i] = h - 3 - ((r2 >>> 10) % 4); FLC[i] = packRGBA(FLOWER_COLS[(r2 >>> 14) & 3], 255); }
      }
    }
    const px = this.px, seedMix = Math.imul(seed, 2654435761) | 0;
    const GHI = PAL.GRASS_HI, GR = PAL.GRASS, MO = PAL.MOSS, DHI = PAL.DIRT_HI, DI = PAL.DIRT, DM = PAL.DIRT_MID;
    for (let ty = ty0; ty < TH; ty++) {
      const wyT = ty / tr, wy = (ty + 0.5) / tr, wyB = (ty + 1) / tr;
      const nrow = (((wy * 0.5) | 0) & 255) << 8;
      let idx = ty * TW + tx0;
      for (let i = 0; i < ncol; i++, idx++) {
        const h = H[i];
        if (wyB <= h) {                                   // air: grass blades and flowers only
          let col = 0;
          if (BL[i] > 0 && wy >= h - BL[i]) col = BLC[i];
          else if (FLY[i] > 0 && wy >= FLY[i] - 1 && wy < FLY[i] + 1) col = FLC[i];
          px[idx] = col;
          continue;
        }
        const cov = wyT >= h ? 1 : (wyB - h) * tr;
        const rel = wy > h ? wy - h : 0;
        const y = h + rel;
        const L = LT[i];
        let base, k = L;
        if (rel < 2) { base = GHI; k = L * 1.08; }
        else if (y <= T3[i]) base = GR;
        else if (y < GE[i]) { base = MO; k = L * 0.88; }
        else if (y < GE[i] + 2) base = ROOTLINE;
        else if (y < SE[i]) {
          const f = (y - GE[i]) / Math.max(1, SE[i] - GE[i]);
          base = f < 0.30 ? DHI : (f < 0.62 ? DI : DM);
        } else {
          base = STRATA[Math.min(4, Math.floor((y - SE[i]) / Math.max(1, VH - SE[i]) * 5))];
        }
        let r = base[0] * k, g = base[1] * k, b = base[2] * k;
        if (detail) {
          let m = 1 + 0.075 * NOISE256[nrow | NX[i]];
          let hh = (Math.imul(tx0 + i, 374761393) + Math.imul(ty, 668265263)) | 0;
          hh = Math.imul(hh ^ (hh >>> 13), 1274126177);
          hh ^= hh >>> 16;
          const gr = (hh & 1023) / 1023;
          m *= 0.968 + gr * 0.064;
          if (rel > 4) { if (gr < 0.011) m *= 0.74; else if (gr > 0.989) m *= 1.18; }
          r *= m; g *= m; b *= m;
          if (rel > CP[i] + 3 && SC[i] < 0.4) {                // pebbles
            const wx = WX[i], cx = (wx / 12) | 0, cy = (wy / 10) | 0;
            let ph = (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ seedMix) | 0;
            ph = Math.imul(ph ^ (ph >>> 15), 2246822519); ph ^= ph >>> 13; ph >>>= 0;
            if ((ph & 255) < 38) {
              const pcx = cx * 12 + 3 + ((ph >>> 8) & 63) / 63 * 6, pcy = cy * 10 + 3 + ((ph >>> 14) & 63) / 63 * 4;
              const pr = 1.3 + ((ph >>> 20) & 15) / 15 * 1.5;
              const dx = wx - pcx, dy = wy - pcy;
              if (dx * dx + dy * dy < pr * pr) {
                const pc = (y < SE[i] ? PEB_SOIL : PEB_STONE)[(ph >>> 24) & 3];
                const hl = (dy < -pr * 0.3 && dx < pr * 0.3) ? 1.24 : (dy > pr * 0.45 ? 0.78 : 1);
                r = pc[0] * L * hl; g = pc[1] * L * hl; b = pc[2] * L * hl;
              }
            }
          }
        }
        const sc = SC[i];
        if (sc > 0.02 && rel < 34) {
          const fade = 1 - rel / 34, amt = sc * fade * fade;
          if (amt > 0.02) {
            const tg = amt > 0.62 ? PAL.SCORCH_DK : PAL.SCORCH, t = amt > 0.92 ? 0.92 : amt;
            r += (tg[0] - r) * t; g += (tg[1] - g) * t; b += (tg[2] - b) * t;
          }
        }
        const et = EDT[i];
        if (et !== 0 && y <= EDE[i]) {
          if (et === 1) { r = (r + 214 * L) * 0.5; g = (g + 222 * L) * 0.5; b = (b + 210 * L) * 0.5; }
          else if (et === 2) { r = 46; g = 44; b = 44; }
          else { r = 20; g = 24; b = 22; }
        }
        const a = cov >= 1 ? 255 : (cov * 255) | 0;
        px[idx] = (a << 24) | ((b > 255 ? 255 : b) << 16) | ((g > 255 ? 255 : g) << 8) | (r > 255 ? 255 : r);
      }
    }
    this.ctx.putImageData(this.img, 0, 0, tx0, ty0, ncol, TH - ty0);
  }

  // ---------------------------------------------------------------- modify --
  /** Remove a disc of ground (craters slump at the rims like real earth). */
  carve(cx, cy, r) {
    cx = clamp(cx, 0, VW - 1);
    r = Math.max(4, +r);
    const x0 = Math.max(0, Math.floor(cx - r) - 1), x1 = Math.min(VW - 1, Math.floor(cx + r) + 1);
    let oldTop = VH;
    for (let x = Math.max(0, x0 - 44); x <= Math.min(VW - 1, x1 + 44); x++) oldTop = Math.min(oldTop, this.h[x]);
    const touched = [];
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      let hh = r * r - dx * dx;
      if (hh <= 0) continue;
      hh = Math.sqrt(hh);
      const top = cy - hh, bot = cy + hh, h = this.h[x];
      if (h > bot || h < top - 1.5) {
        if (h <= bot + 6) this.scorch[x] = Math.max(this.scorch[x], 0.55 * (1 - Math.abs(dx) / r));
        continue;
      }
      const newh = Math.min(bot, WATER_START + 90);
      if (newh > h) touched.push([x, newh]);
      const depth = newh - h > 3 ? 1 : 0.55;
      const edge = 1 - clamp(Math.abs(dx) / r, 0, 1);
      this.scorch[x] = Math.max(this.scorch[x], clamp(0.35 + 0.6 * edge * depth, 0, 1));
    }
    if (!touched.length) {
      this.computeLight(x0 - 8, x1 + 8);
      this.paint(x0 - 8, x1 + 8, oldTop - 12);
      return;
    }
    let tx0 = VW, tx1 = 0;
    for (const [x, v] of touched) { this.h[x] = Math.floor(v); if (x < tx0) tx0 = x; if (x > tx1) tx1 = x; }
    const c0 = Math.max(0, tx0 - 12), c1 = Math.min(VW - 1, tx1 + 12);
    for (let p = 0; p < 2; p++) {
      const src = this.h.slice();
      for (let x = c0; x <= c1; x++) {
        const avg = (src[Math.max(0, x - 2)] + src[Math.min(VW - 1, x + 2)]) / 2;
        this.h[x] = Math.max(this.h[x], Math.floor(avg - 1));
      }
    }
    const r0 = Math.max(0, Math.min(x0, c0 - 14) - 14), r1 = Math.min(VW - 1, Math.max(x1, c1 + 14) + 14);
    this.computeLight(r0, r1);
    this.paint(r0, r1, oldTop - 12);
  }

  slopeAt(x) { return Math.abs(this.h[Math.min(VW - 1, x + 6)] - this.h[Math.max(0, x - 6)]) / 12; }

  /** How good a column is to stand on (lower is better), or null if unusable. */
  spawnCost(x, maxSlope = 0.8) {
    const h = this.h[x];
    if (h >= WATER_START - 26) return null;
    const slope = this.slopeAt(x);
    if (slope > maxSlope) return null;
    let mn = 1e9, mx = -1e9;
    for (let k = Math.max(0, x - 14); k < Math.min(VW, x + 14); k++) { const v = this.h[k]; if (v < mn) mn = v; if (v > mx) mx = v; }
    return (mx - mn) * 1.2 + Math.max(0, h - (WATER_START - 90)) * 1.4 + slope * 18;
  }

  /** Best spot near `hint`, inside [lo, hi], at least `gap` px from every x in `taken`. */
  spawnXFor(hint, lo = 40, hi = VW - 40, taken = [], gap = 34, maxSlope = 0.8) {
    let best = null, bestScore = 1e9;
    for (let x = Math.max(40, lo | 0); x < Math.min(VW - 40, hi); x += 3) {
      if (taken.some((o) => Math.abs(o - x) < gap)) continue;
      const cost = this.spawnCost(x, maxSlope);
      if (cost === null) continue;
      const score = cost + Math.abs(x - hint) * 0.42;
      if (score < bestScore) { bestScore = score; best = x; }
    }
    return best;
  }

  /** Cut a small level ledge into a slope so a worm can stand there. */
  flattenSpot(x, width = 32) {
    x = clamp(x | 0, 0, VW - 1);
    const half = width >> 1, blend = 7, target = this.h[x];
    const x0 = Math.max(0, x - half - blend), x1 = Math.min(VW - 1, x + half + blend);
    let top = target;
    for (let k = x0; k <= x1; k++) top = Math.min(top, this.h[k]);
    for (let k = x0; k <= x1; k++) {
      const d = Math.abs(k - x), t = d <= half ? 1 : 1 - (d - half) / blend;
      this.h[k] = Math.round(lerp(this.h[k], target, clamp(t, 0, 1)));
    }
    this.computeLight(x0 - 6, x1 + 6);
    this.paint(x0 - 6, x1 + 6, top - 12);
  }

  addGrave(x, name) {
    const gy = this.heightAt(x);
    if (gy < WATER_START) {
      const rng = new RNG(ihash(x | 0, name.length, 77));
      this.graves.push({ x: x | 0, y: gy, name, tilt: rng.uniform(-0.12, 0.12), seed: rng.int(0, 9999) });
    }
  }
}
