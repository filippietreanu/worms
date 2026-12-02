'use strict';
/* ============================================================================
   scenery.js — sky, sun, god-rays, three parallax ridges, treeline, clouds,
   birds, the wind flag, floating motes, and the river.
   ============================================================================ */

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
  return c;
}

/** Soft radial sprite. stops = [[0..1, [r,g,b], alpha 0..1], ...] */
function radialSprite(size, stops) {
  const c = makeCanvas(size, size), g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col, a] of stops) grd.addColorStop(o, rgba(col, a));
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  return c;
}

class Cloud {
  constructor(sprite, x, y, scale, speed, alpha) {
    this.sprite = sprite; this.x = x; this.y = y; this.scale = scale; this.speed = speed; this.alpha = alpha / 255;
    this.w = sprite.width * scale; this.h = sprite.height * scale;
  }
  update(wind) {
    this.x -= this.speed + wind * 3.2;
    if (this.x < BG_X0 - this.w - 40) this.x = BG_X0 + BG_W + 40;
    if (this.x > BG_X0 + BG_W + 40) this.x = BG_X0 - this.w - 40;
  }
}

function makeCloudSet(seed) {
  const rng = new RNG(seed);
  const lit = radialSprite(96, [[0, [255, 255, 255], 0.91], [0.40, [255, 254, 255], 0.66], [0.72, [253, 253, 255], 0.2], [1, [252, 252, 255], 0]]);
  const mid = radialSprite(96, [[0, [232, 240, 252], 0.88], [0.42, [224, 234, 250], 0.61], [0.74, [214, 226, 246], 0.18], [1, [214, 226, 246], 0]]);
  const bot = radialSprite(96, [[0, [196, 210, 234], 0.84], [0.44, [188, 202, 228], 0.56], [0.76, [178, 194, 222], 0.16], [1, [178, 194, 222], 0]]);
  const sprites = [];
  for (let s = 0; s < 6; s++) {
    const w = rng.int(170, 330), h = rng.int(58, 104);
    const c = makeCanvas(w, h + 20), g = c.getContext('2d');
    const puffs = [];
    const n = rng.int(7, 11);
    for (let i = 0; i < n; i++) {
      const t = i / Math.max(1, n - 1);
      const px = w * (0.12 + 0.76 * t) + rng.uniform(-12, 12);
      const py = 10 + h * (0.56 - 0.24 * Math.sin(Math.PI * t)) + rng.uniform(-7, 7);
      const pr = h * rng.uniform(0.26, 0.42) * (0.68 + 0.55 * Math.sin(Math.PI * t));
      puffs.push([px, py, Math.max(6, pr)]);
    }
    puffs.sort((a, b) => a[2] - b[2]);
    for (const [px, py, pr] of puffs) {
      const d = Math.max(8, pr * 2.1);
      g.drawImage(py - 10 > h * 0.5 ? bot : (py - 10 > h * 0.34 ? mid : lit), px - d / 2, py - d / 2, d, d);
    }
    for (const [px, py, pr] of puffs) {
      if (py - 10 < h * 0.40) { const d = Math.max(8, pr * 1.5); g.drawImage(lit, px - d / 2, py - d * 0.62, d, d); }
    }
    sprites.push(c);
  }
  return sprites;
}

class Bird {
  constructor(seed) {
    const rng = new RNG(seed);
    this.x = rng.uniform(-200, VW); this.y = rng.uniform(90, 240);
    this.speed = rng.uniform(0.35, 0.8); this.flap = rng.uniform(0, 6);
    this.dirn = rng.next() < 0.5 ? 1 : -1;
  }
  update() {
    this.x += this.speed * this.dirn;
    this.flap += 0.22;
    if (this.x > VW + 260) this.x = -240;
    if (this.x < -260) this.x = VW + 240;
  }
}

class Background {
  constructor(seed, quality) {
    this.seed = seed;
    this.quality = quality;
    const rng = new RNG(seed);
    this.sun = [214, 104];
    this.sky = this.makeSky(!!quality.rays);
    [this.far, this.topsFar] = this.makeHills(rng, 0.0, [124, 154, 176], 300, 104, 0.66, true);
    [this.mid, this.topsMid] = this.makeHills(rng, 11.3, [92, 132, 138], 352, 82, 0.42, false);
    [this.near, this.topsNear] = this.makeHills(rng, 4.1, [54, 100, 84], 402, 62, 0.17, false);
    this.plantTrees(rng, this.near, this.topsNear);
    this.cloudSprites = makeCloudSet(seed + 3);
    this.clouds = [];
    for (let i = 0; i < 11; i++) {
      const sp = this.cloudSprites[i % this.cloudSprites.length];
      this.clouds.push(new Cloud(sp, rng.uniform(BG_X0, BG_X0 + BG_W), rng.uniform(30, 222),
        rng.uniform(0.45, 1.15), rng.uniform(0.06, 0.26), rng.int(150, 226)));
    }
    this.birds = [0, 1, 2].map((i) => new Bird(seed + 500 + i));
    this.motes = [];
    for (let i = 0; i < 34; i++) this.motes.push([rng.uniform(0, VW), rng.uniform(120, VH - 90), rng.uniform(0.2, 0.7), rng.uniform(0, 6.28)]);
    this.flagX = clamp(VW * 0.5 + rng.uniform(-230, 230), 60, VW - 60) - BG_X0;   // layer coordinates
  }

  makeSky(rays) {
    // baked from SKY_Y0 (well above the world) so a camera chasing a high shot never sees an edge
    const H = VH - SKY_Y0, oy = -SKY_Y0;
    const c = makeCanvas(BG_W, H), g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 0, H);
    const S = PAL, at = (y) => clamp((y + oy) / H, 0, 1);
    grd.addColorStop(0, rgb(shade(S.SKY_TOP, 0.74)));
    grd.addColorStop(at(0), rgb(S.SKY_TOP));
    grd.addColorStop(at(VH * 0.30), rgb(mixc(S.SKY_TOP, S.SKY_MID, 0.6)));
    grd.addColorStop(at(VH * 0.58), rgb(S.SKY_MID));
    grd.addColorStop(at(VH * 0.80), rgb(S.SKY_LOW));
    grd.addColorStop(at(VH * 0.93), rgb(mixc(S.SKY_LOW, S.HORIZON, 0.55)));
    grd.addColorStop(1, rgb(S.HORIZON));
    g.fillStyle = grd;
    g.fillRect(0, 0, BG_W, H);
    const sx = this.sun[0] - BG_X0, sy = this.sun[1] + oy;
    g.globalCompositeOperation = 'lighter';
    const halo = g.createRadialGradient(sx, sy, 0, sx, sy, 215);
    halo.addColorStop(0, 'rgba(255,250,228,0.5)'); halo.addColorStop(0.14, 'rgba(255,244,210,0.33)');
    halo.addColorStop(0.34, 'rgba(255,232,190,0.13)'); halo.addColorStop(0.62, 'rgba(252,228,198,0.05)');
    halo.addColorStop(1, 'rgba(250,226,196,0)');
    g.fillStyle = halo; g.fillRect(sx - 215, sy - 215, 430, 430);
    const core = g.createRadialGradient(sx, sy, 0, sx, sy, 52);
    core.addColorStop(0, 'rgba(255,253,244,0.94)'); core.addColorStop(0.30, 'rgba(255,250,228,0.85)');
    core.addColorStop(0.44, 'rgba(255,242,200,0.46)'); core.addColorStop(0.68, 'rgba(255,234,186,0.13)');
    core.addColorStop(1, 'rgba(255,228,176,0)');
    g.fillStyle = core; g.fillRect(sx - 52, sy - 52, 104, 104);
    const warm = g.createLinearGradient(0, VH - 320 + oy, 0, VH - 70 + oy);
    warm.addColorStop(0, 'rgba(255,238,200,0)'); warm.addColorStop(1, 'rgba(255,226,176,0.16)');
    g.fillStyle = warm; g.fillRect(0, VH - 320 + oy, BG_W, 250);
    g.globalCompositeOperation = 'source-over';
    if (rays) this.drawRays(g, sx, sy);
    return c;
  }

  /** Crepuscular beams: feathered wedges that fade along their length. */
  drawRays(g, sx, sy) {
    const rng = new RNG(this.seed + 21);
    for (let r = 0; r < 7; r++) {
      const ang = rng.uniform(0.14, 1.22), length = rng.uniform(320, 760);
      const w0 = rng.uniform(3, 8), w1 = w0 + length * rng.uniform(0.014, 0.034);
      const strength = rng.uniform(0.34, 1.0);
      g.save();
      g.translate(sx, sy);
      g.rotate(ang);
      const grd = g.createLinearGradient(30, 0, 30 + length, 0);
      for (let k = 0; k <= 10; k++) {
        const f = k / 10, fin = clamp(f / 0.14, 0, 1);
        grd.addColorStop(f, 'rgba(255,249,226,' + ((62 / 255) * strength * fin * fin * (3 - 2 * fin) * Math.pow(1 - f, 1.5) * 0.34).toFixed(4) + ')');
      }
      g.fillStyle = grd;
      for (let p = 0; p < 4; p++) {
        const e = 1 + p * 0.55, pad = p * 2.2;
        g.beginPath();
        g.moveTo(30, -w0 * e - pad); g.lineTo(30 + length, -w1 * e - pad);
        g.lineTo(30 + length, w1 * e + pad); g.lineTo(30, w0 * e + pad);
        g.closePath();
        g.fill();
      }
      g.restore();
    }
  }

  /** One parallax ridge as a height field with baked aerial perspective. */
  makeHills(rng, phase, color, baseY, amp, haze, snow) {
    const W = BG_W;
    const tops = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      tops[x] = baseY + amp * Math.sin(x * 0.0031 + phase) + amp * 0.5 * Math.sin(x * 0.0093 + phase * 1.7)
        + amp * 0.2 * Math.sin(x * 0.021 + phase * 2.9) + amp * 0.07 * Math.sin(x * 0.053 + phase * 0.6);
    }
    for (let p = 0; p < 5; p++) for (let x = 1; x < W - 1; x++) tops[x] = (tops[x - 1] + 2 * tops[x] + tops[x + 1]) / 4;
    let avg = 0, ridge = 1e9;
    for (let x = 0; x < W; x++) { avg += tops[x]; ridge = Math.min(ridge, tops[x]); }
    avg /= W;
    const tone = mixc(color, PAL.HORIZON, clamp(0.10 + haze * 0.62, 0, 0.86));
    const wobble = valueNoise1D(this.seed + 77 + Math.floor(phase * 13), 430, 2, 0.6);
    const c = makeCanvas(W, VH), g = c.getContext('2d');
    const img = g.createImageData(W, VH), px = new Uint32Array(img.data.buffer);
    const top0 = Math.max(0, Math.floor(ridge) - 1), span = VH - top0;
    const w1 = mixc(color, [255, 253, 244], 0.5), w2 = shade(color, 0.62);
    // the aerial-perspective wash depends only on the row: precompute it
    const WA = new Float32Array(VH), WR = new Float32Array(VH), WG = new Float32Array(VH), WB = new Float32Array(VH);
    for (let y = top0; y < VH; y++) {
      const t = (y - top0) / span, wa = (6 + 112 * t) / 255;
      WA[y] = wa; WR[y] = (w1[0] + (w2[0] - w1[0]) * t) * wa; WG[y] = (w1[1] + (w2[1] - w1[1]) * t) * wa; WB[y] = (w1[2] + (w2[2] - w1[2]) * t) * wa;
    }
    for (let x = 0; x < W; x++) {
      const yt = tops[x];
      if (yt >= VH) continue;
      const k = 1 + 0.045 * wobble(x);
      const body = [tone[0] * k, tone[1] * k, tone[2] * k];
      let tip = body, tipEnd = -1;
      if (snow && yt < avg - 44) {
        const d = clamp((avg - 44 - yt) / 52, 0, 1);
        tip = mixc(body, [248, 252, 255], 0.35 + 0.6 * d);
        tipEnd = yt + 2 + Math.floor(9 * d);
      }
      for (let y = Math.max(0, Math.floor(yt)); y < VH; y++) {
        const cov = y + 1 - yt;
        if (cov <= 0) continue;
        const b0 = y < tipEnd ? tip : body, ia = 1 - WA[y];
        const dz = ((x * 7 + y * 13) & 7) * 0.35 - 1.2;          // tiny ordered dither against banding
        const r = b0[0] * ia + WR[y] + dz, gg = b0[1] * ia + WG[y] + dz, bb = b0[2] * ia + WB[y] + dz;
        px[y * W + x] = (((cov >= 1 ? 255 : cov * 255) | 0) << 24) | (clamp(bb, 0, 255) << 16) | (clamp(gg, 0, 255) << 8) | clamp(r, 0, 255);
      }
    }
    g.putImageData(img, 0, 0);
    g.lineJoin = 'round';
    g.strokeStyle = rgb(mixc(color, [255, 255, 255], 0.34)); g.lineWidth = 2;
    g.beginPath();
    for (let x = 0; x < W; x += 3) (x ? g.lineTo(x, tops[x]) : g.moveTo(x, tops[x]));
    g.stroke();
    g.strokeStyle = rgb(mixc(color, [255, 255, 255], 0.12)); g.lineWidth = 1;
    g.beginPath();
    for (let x = 0; x < W; x += 3) (x ? g.lineTo(x, tops[x] + 2) : g.moveTo(x, tops[x] + 2));
    g.stroke();
    return [c, tops];
  }

  /** Conifers planted along the near ridge, with an undergrowth band. */
  plantTrees(rng, canvas, tops) {
    const g = canvas.getContext('2d'), W = BG_W;
    let x = 6;
    while (x < W - 20) {
      const base = tops[x] + rng.uniform(-3, 7), hgt = rng.int(18, 44), wide = rng.int(9, 17);
      const col = rng.pick([PAL.TREE_DK, PAL.TREE_MID, shade(PAL.TREE_DK, 0.84)]);
      g.fillStyle = rgb([42, 32, 26]);
      g.fillRect(x + wide / 2 - 1, base - 2, 3, 9);
      g.fillStyle = rgb(col);
      g.beginPath(); g.moveTo(x, base); g.lineTo(x + wide / 2, base - hgt); g.lineTo(x + wide, base); g.closePath(); g.fill();
      g.fillStyle = rgb(mixc(col, [206, 236, 196], 0.20));
      g.beginPath(); g.moveTo(x + wide * 0.5, base - hgt); g.lineTo(x + wide * 0.14, base - hgt * 0.30); g.lineTo(x + wide * 0.5, base - hgt * 0.30); g.closePath(); g.fill();
      if (rng.next() < 0.16) {
        g.fillStyle = rgb(rng.pick([PAL.TREE_MID, shade(PAL.TREE_MID, 1.15)]));
        g.beginPath(); g.arc(x + wide + 6, base - 4, rng.int(4, 8), 0, TAU); g.fill();
      }
      x += rng.int(6, 19);
    }
    g.fillStyle = rgb(shade(PAL.TREE_DK, 0.92));
    for (let xx = 0; xx < W; xx += 2) {
      const base = tops[xx] | 0;
      for (let yy = base + 2; yy < Math.min(VH, base + 15); yy++) if (rng.next() < 0.42) g.fillRect(xx, yy, 2, 1);
    }
  }

  update(wind) {
    for (const c of this.clouds) c.update(wind);
    for (const b of this.birds) b.update();
  }

  /** Everything behind the terrain. ctx carries the world transform. */
  draw(ctx, view, t, camX, wind, quality) {
    const fx = clamp(camX - VW / 2, -VW / 2, VW / 2);
    const vx0 = view.x0 - 2, vy0 = view.y0 - 2, vx1 = view.x0 + view.vw + 2, vy1 = view.y0 + view.vh + 2;
    // sky beyond the baked layer
    ctx.fillStyle = rgb(PAL.SKY_TOP);
    if (vy0 < SKY_Y0) ctx.fillRect(vx0, vy0, vx1 - vx0, SKY_Y0 - vy0 + 1);
    if (vx0 < BG_X0) ctx.fillRect(vx0, vy0, BG_X0 - vx0 + 1, vy1 - vy0);
    if (vx1 > BG_X0 + BG_W) ctx.fillRect(BG_X0 + BG_W - 1, vy0, vx1 - (BG_X0 + BG_W) + 1, vy1 - vy0);
    ctx.drawImage(this.sky, BG_X0, SKY_Y0);
    ctx.drawImage(this.far, BG_X0 - fx * 0.05, 0);
    for (const c of this.clouds) {
      if (c.y >= 150) continue;
      ctx.globalAlpha = c.alpha;
      ctx.drawImage(c.sprite, c.x - fx * 0.07, c.y, c.w, c.h);
    }
    ctx.globalAlpha = 1;
    ctx.drawImage(this.mid, BG_X0 - fx * 0.09, 0);
    for (const c of this.clouds) {
      if (c.y < 150) continue;
      ctx.globalAlpha = c.alpha;
      ctx.drawImage(c.sprite, c.x - fx * 0.12, c.y, c.w, c.h);
    }
    ctx.globalAlpha = 1;
    const ox = BG_X0 - fx * 0.17;
    ctx.drawImage(this.near, ox, 0);
    // birds
    ctx.strokeStyle = 'rgb(44,52,66)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const b of this.birds) {
      const w = 5 + 2 * Math.sin(b.flap), x = b.x - fx * 0.08, y = b.y;
      ctx.moveTo(x - 5, y + w / 2); ctx.lineTo(x, y); ctx.lineTo(x + 5, y + w / 2);
    }
    ctx.stroke();
    this.drawFlag(ctx, ox, t, wind);
    if (quality.detail) this.drawMotes(ctx, t, wind);
  }

  drawFlag(ctx, layerOff, t, wind) {
    const li = clamp(Math.floor(this.flagX), 2, BG_W - 3);
    const px = this.flagX + layerOff, py = this.topsNear[li] - 34;
    ctx.strokeStyle = 'rgb(36,28,22)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px, py + 34); ctx.stroke();
    ctx.fillStyle = 'rgb(220,200,120)';
    ctx.beginPath(); ctx.arc(px, py - 1, 2, 0, TAU); ctx.fill();
    const segs = 12, strength = clamp(Math.abs(wind) * 9, 0.12, 1), dirn = wind >= 0 ? 1 : -1;
    const top = [], bot = [];
    for (let i = 0; i <= segs; i++) {
      const f = i / segs, x = px + dirn * (1 + 30 * f);
      const wave = Math.sin(t * 7.5 + f * 6.5) * (1.5 + 6 * f) * strength;
      const y = py + 2 + f * 4 + wave;
      top.push([x, y]); bot.push([x, y + 15 * (1 - 0.3 * f)]);
    }
    ctx.fillStyle = 'rgb(198,48,40)';
    ctx.beginPath();
    top.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    for (let i = bot.length - 1; i >= 0; i--) ctx.lineTo(bot[i][0], bot[i][1]);
    ctx.closePath(); ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgb(mixc([238, 92, 70], [255, 236, 220], 0.35));
    ctx.beginPath(); top.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
    ctx.strokeStyle = 'rgb(122,26,22)';
    ctx.beginPath(); bot.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
  }

  drawMotes(ctx, t, wind) {
    const palette = ['rgb(120,128,136)', 'rgb(158,166,172)', 'rgb(196,204,208)', 'rgb(228,234,226)', 'rgb(252,250,236)'];
    for (const [x0, y0, sp, ph] of this.motes) {
      let x = (x0 + t * sp * 42 * (1 + wind * 6)) % VW;
      if (x < 0) x += VW;
      const y = y0 + 9 * Math.sin(t * sp * 2 + ph);
      ctx.fillStyle = palette[clamp(Math.floor(2 + 2.6 * Math.sin(t * 0.8 + ph)), 0, 4)];
      ctx.fillRect(x, y, 2, 1);
    }
  }
}

// =================================================================== water ===
class Water {
  constructor(level) {
    this.level = level;
    this.t = R.uniform(0, 100);
    this.sparkles = [];
    for (let i = 0; i < 30; i++) this.sparkles.push([R.uniform(0, VW), R.uniform(0, 1), R.uniform(0, 6.28)]);
  }
  update() { this.t += 0.035; }
  surfaceY(x) { return this.level + 2.4 * Math.sin(x * 0.026 + this.t * 2.1) + 1.6 * Math.sin(x * 0.0071 - this.t * 1.4); }

  drawBody(ctx, view) {
    const lvl = this.level, x0 = view.x0 - 4, x1 = view.x0 + view.vw + 4, y1 = Math.max(VH, view.y0 + view.vh) + 4;
    if (lvl > y1) return;
    const grd = ctx.createLinearGradient(0, lvl, 0, VH);
    grd.addColorStop(0, rgba(PAL.WATER_TOP, 158 / 255));
    grd.addColorStop(1, rgba(PAL.WATER_DEEP, 244 / 255));
    ctx.fillStyle = grd;
    ctx.fillRect(x0, lvl, x1 - x0, y1 - lvl);
  }

  drawSurface(ctx, view, terr) {
    const x0 = Math.floor((view.x0 - 12) / 6) * 6, x1 = view.x0 + view.vw + 12;
    const line = (dy, col, w) => {
      ctx.strokeStyle = col; ctx.lineWidth = w;
      ctx.beginPath();
      for (let x = x0; x <= x1; x += 6) (x === x0 ? ctx.moveTo(x, this.surfaceY(x) + dy) : ctx.lineTo(x, this.surfaceY(x) + dy));
      ctx.stroke();
    };
    line(0, rgb(mixc(PAL.WATER_SKIN, PAL.WATER_TOP, 0.35)), 2.2);
    line(-0.4, rgb(PAL.WATER_SKIN), 1);
    line(5, rgb(mixc(PAL.WATER_MID, PAL.WATER_DEEP, 0.35)), 2);
    ctx.lineWidth = 1;
    for (const [sx0, scale, ph] of this.sparkles) {
      const x = (sx0 + this.t * 26 * scale) % VW, y = this.surfaceY(x) - 1;
      const b = 0.5 + 0.5 * Math.sin(this.t * 4.2 + ph);
      if (b > 0.55) {
        ctx.fillStyle = rgb(mixc(PAL.WATER_SKIN, [255, 255, 255], (b - 0.55) * 2.2));
        ctx.fillRect(x - 3, y, 6, 1);
        ctx.fillStyle = '#fff';
        ctx.fillRect(x - 1, y - 1, 2, 1);
      }
    }
    if (terr) {
      ctx.strokeStyle = rgb(mixc(PAL.FOAM, PAL.WATER_SKIN, 0.35));
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let x = 0; x < VW; x += 3) {
        if (Math.abs(terr.h[x] - this.level) < 7) {
          const fy = this.surfaceY(x), wob = 2 + 2 * Math.sin(x * 0.3 + this.t * 5);
          ctx.moveTo(x, fy); ctx.lineTo(x + wob, fy + 1);
        }
      }
      ctx.stroke();
    }
  }
}
