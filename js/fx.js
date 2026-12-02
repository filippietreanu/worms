'use strict';
/* ============================================================================
   fx.js — particles, floating text, explosion blasts, ground fires,
   and the cached glow sprites they share.
   ============================================================================ */

//                 speed        gravity  drag   life        size        shrink glow
const PARTICLE_KINDS = {
  fire:     [[1.0, 6.5], 0.06, 0.955, [24, 46], [3.0, 6.5], 0.94, true],
  ember:    [[0.4, 2.4], -0.03, 0.985, [50, 120], [1.4, 3.0], 0.98, true],
  smoke:    [[0.3, 1.9], -0.018, 0.972, [46, 96], [6.0, 14.0], 1.015, false],
  dust:     [[0.4, 2.2], -0.008, 0.975, [26, 52], [3.0, 7.0], 1.005, false],
  dirt:     [[2.0, 7.5], 0.30, 0.992, [28, 62], [2.0, 4.5], 0.985, false],
  clod:     [[1.5, 5.0], 0.34, 0.995, [40, 90], [3.0, 7.0], 1.0, false],
  splash:   [[2.0, 6.5], 0.24, 0.985, [18, 40], [2.0, 4.2], 0.96, true],
  spark:    [[4.0, 9.5], 0.10, 0.95, [8, 20], [1.4, 3.0], 0.90, true],
  blood:    [[1.2, 5.0], 0.28, 0.99, [30, 70], [1.6, 4.0], 0.99, false],
  confetti: [[0.5, 2.2], 0.035, 0.992, [90, 190], [2.2, 4.4], 1.0, false],
  bubble:   [[0.2, 0.9], -0.06, 0.99, [40, 90], [1.5, 3.5], 1.0, true],
};

// ---------------------------------------------------------- sprite caches --
const _glowCache = new Map();
/** Soft additive light blob tinted towards the fire core (bloom). */
function glowSprite(c) {
  const key = (c[0] << 16) | (c[1] << 8) | c[2];
  let s = _glowCache.get(key);
  if (!s) {
    const core = mixc(c, PAL.FIRE_CORE, 0.5);
    s = radialSprite(64, [[0, core, 1], [0.28, core, 0.85], [0.5, c, 0.42], [0.75, c, 0.12], [1, c, 0]]);
    _glowCache.set(key, s);
  }
  return s;
}
const _puffCache = new Map();
/** Soft round puff in one colour (smoke, dust). */
function puffSprite(c) {
  const key = (c[0] << 16) | (c[1] << 8) | c[2];
  let s = _puffCache.get(key);
  if (!s) {
    const hi = [Math.min(255, c[0] + 30), Math.min(255, c[1] + 30), Math.min(255, c[2] + 30)];
    s = radialSprite(64, [[0, hi, 0.92], [0.35, c, 0.78], [0.7, c, 0.32], [1, c, 0]]);
    _puffCache.set(key, s);
  }
  return s;
}
let _whitePuff = null;
function whitePuff() {
  if (!_whitePuff) _whitePuff = radialSprite(256, [[0, [255, 248, 230], 0.94], [0.34, [255, 236, 200], 0.59], [0.66, [240, 214, 186], 0.17], [1, [230, 206, 180], 0]]);
  return _whitePuff;
}
let _shadow = null;
function shadowSprite() {
  if (!_shadow) _shadow = radialSprite(64, [[0, [0, 0, 0], 0.82], [0.42, [0, 0, 0], 0.59], [0.72, [0, 0, 0], 0.2], [1, [0, 0, 0], 0]]);
  return _shadow;
}

/** Additive glow dot (call while ctx.globalCompositeOperation is 'lighter'). */
function glowDot(ctx, x, y, radius, color, alpha) {
  if (radius < 1 || alpha <= 0.012) return;
  ctx.globalAlpha = clamp(alpha, 0, 1);
  const d = radius * 2.4;
  ctx.drawImage(glowSprite(color), x - d / 2, y - d / 2, d, d);
}

// ---------------------------------------------------------------- particle --
const _colorStrCache = new Map();
function colStr(c) {
  const key = (c[0] << 16) | (c[1] << 8) | c[2];
  let s = _colorStrCache.get(key);
  if (!s) { s = rgb(c); _colorStrCache.set(key, s); }
  return s;
}

class Particle {
  constructor(x, y, color, kind = 'fire', speedScale = 1, spread = null) {
    const k = PARTICLE_KINDS[kind];
    this.kind = kind;
    this.x = x; this.y = y;
    const ang = spread ? R.uniform(spread[0], spread[1]) : R.uniform(0, TAU);
    const sp = R.uniform(k[0][0], k[0][1]) * speedScale;
    this.vx = Math.cos(ang) * sp; this.vy = Math.sin(ang) * sp;
    this.g = k[1]; this.drag = k[2]; this.shrink = k[5]; this.glow = k[6];
    this.life = this.maxLife = R.int(k[3][0], k[3][1]);
    this.size = R.uniform(k[4][0], k[4][1]);
    this.color = color;
    this.alpha = 1;
    this.spin = R.uniform(0, TAU);
  }
  update() {
    this.vy += this.g;
    this.vx *= this.drag; this.vy *= this.drag;
    this.x += this.vx; this.y += this.vy;
    this.size *= this.shrink;
    this.life--;
    if (this.kind === 'clod' && this.size < 2) this.life = Math.min(this.life, 6);
  }
  draw(ctx) {
    const f = clamp(this.life / this.maxLife, 0, 1), a = f * this.alpha;
    if (a <= 0.01) return;
    const r = Math.max(1, this.size), c = this.color;
    ctx.globalAlpha = a;
    if (this.kind === 'confetti' || this.kind === 'clod' || this.kind === 'dirt') {
      this.spin += this.vx * 0.3;
      ctx.fillStyle = colStr(c);
      ctx.beginPath();
      ctx.ellipse(this.x, this.y, r + 1, Math.max(1, r * 0.9), this.spin, 0, TAU);
      ctx.fill();
      return;
    }
    if (this.kind === 'smoke' || this.kind === 'dust') {
      const d = r * 2.7;
      ctx.globalAlpha = a * 0.85;
      ctx.drawImage(puffSprite(c), this.x - d / 2, this.y - d / 2, d, d);
      return;
    }
    ctx.fillStyle = colStr(c);
    ctx.beginPath(); ctx.arc(this.x, this.y, r, 0, TAU); ctx.fill();
  }
  drawGlow(ctx) {
    const f = clamp(this.life / this.maxLife, 0, 1), a = f * this.alpha;
    if (a <= 0.01) return;
    const r = Math.max(1, this.size) * 1.25;
    ctx.globalAlpha = a;
    ctx.drawImage(glowSprite(this.color), this.x - r * 1.3, this.y - r * 1.3, r * 2.6, r * 2.6);
  }
}

// ----------------------------------------------------------- floating text --
class FloatingText {
  constructor(x, y, text, color, size = 22, vy = -0.9, life = 64) {
    this.x = x; this.y = y; this.text = text; this.color = color; this.size = size;
    this.vy = vy; this.life = this.maxLife = life;
  }
  update() { this.y += this.vy; this.vy *= 0.94; this.life--; }
  draw(ctx, minScale) {
    const f = clamp(this.life / this.maxLife, 0, 1);
    const a = f < 0.55 ? f / 0.55 : 1;
    const size = this.size * minScale;
    ctx.globalAlpha = a;
    ctx.font = '800 ' + size.toFixed(1) + 'px ' + UI_FONT;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2, size * 0.16);
    ctx.strokeStyle = 'rgb(8,8,12)';
    ctx.strokeText(this.text, this.x, this.y);
    ctx.fillStyle = rgb(this.color);
    ctx.fillText(this.text, this.x, this.y);
  }
}

// ------------------------------------------------------------------- blast --
/** Explosion visual: fireball, shockwave ring, light spike. */
class Blast {
  constructor(x, y, radius, big = false) {
    this.x = x; this.y = y; this.r = radius; this.big = big;
    this.t = 0; this.life = Math.floor(14 + radius * 0.22);
    this.balls = [];
  }
  update(match) {
    this.t++;
    if (this.t % 2 === 0 && this.t < 11) {
      for (let i = 0; i < 2; i++) {
        const ang = R.uniform(0, TAU);
        match.addParticle(new Particle(this.x, this.y, PAL.FIRE_HI, 'ember', 1.6, [ang - 0.3, ang + 0.3]));
      }
    }
    return this.t < this.life;
  }
  draw(ctx) {
    const f = this.t / this.life, r = this.r * (0.55 + 1.7 * f);
    ctx.globalAlpha = (140 / 255) * Math.pow(1 - f, 1.6);
    ctx.strokeStyle = 'rgb(255,244,220)'; ctx.lineWidth = Math.max(1, 5 * (1 - f));
    ctx.beginPath(); ctx.arc(this.x, this.y, r, 0, TAU); ctx.stroke();
    ctx.globalAlpha = (110 / 255) * Math.pow(1 - f, 2);
    ctx.strokeStyle = 'rgb(255,190,120)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(this.x, this.y, r * 0.72, 0, TAU); ctx.stroke();
    if (this.t < 7) {
      const k = 1 - this.t / 7, rad = Math.max(3, this.r * (0.55 + 0.45 * k));
      ctx.globalAlpha = 1;
      const cols = [PAL.FIRE_CORE, PAL.FIRE_HI, PAL.FIRE, PAL.FIRE_DK];
      for (let i = 0; i < 7; i++) {
        const ang = R.uniform(0, TAU), dd = R.uniform(0, rad * 0.55);
        const rr = Math.max(2, rad * R.uniform(0.35, 0.85) * (0.4 + 0.6 * k));
        ctx.fillStyle = colStr(R.pick(cols));
        ctx.beginPath(); ctx.arc(this.x + Math.cos(ang) * dd, this.y + Math.sin(ang) * dd * 0.8, rr, 0, TAU); ctx.fill();
      }
    }
    if (f < 0.3) {
      ctx.globalAlpha = (110 / 255) * (1 - f / 0.3);
      const d = this.r * 2.6;
      ctx.drawImage(whitePuff(), this.x - d / 2, this.y - d / 2, d, d);
    }
  }
  drawGlow(ctx) {
    if (this.t < 7) {
      const k = 1 - this.t / 7, rad = Math.max(3, this.r * (0.55 + 0.45 * k));
      glowDot(ctx, this.x, this.y, rad * 2.0, this.big ? [255, 226, 156] : [255, 202, 130], 0.84 * k);
    } else if (this.t < 14) {
      glowDot(ctx, this.x, this.y, this.r * (1.2 - 0.06 * this.t), [255, 176, 96], 0.47 * (1 - this.t / 14));
    }
  }
}

// -------------------------------------------------------------- fire patch --
/** Lingering ground fire that keeps burning anything standing in it. */
class FirePatch {
  constructor(x, width = 30, life = 180) {
    this.x = x; this.w = width; this.life = this.maxLife = life;
    this.phase = R.uniform(0, 6.28); this.tick = R.int(0, 18);
  }
  y(match) { return match.terrain.heightAt(this.x) - 3; }
  update(match) {
    this.life--; this.tick--;
    if (this.tick <= 0) {
      this.tick = 17;
      for (const w of match.worms) {
        if (w.alive && Math.abs(w.x - this.x) < this.w * 0.72 && Math.abs(w.y - this.y(match)) < 26) match.damageWorm(w, 5, null, false, 'burnt');
      }
    }
    if (Math.random() < 0.55) {
      const x = this.x + R.uniform(-this.w, this.w) * 0.5, y = this.y(match) - R.uniform(0, 10);
      match.addParticle(new Particle(x, y, R.pick([PAL.EMBER, PAL.FIRE_HI]), 'ember', 0.7));
      if (Math.random() < 0.4) match.addParticle(new Particle(x, y - 8, R.pick([PAL.SMOKE, PAL.SMOKE_LT]), 'smoke', 0.7));
    }
    // a fire sitting on a column that has flooded goes out
    if (this.y(match) > match.water.level) this.life = Math.min(this.life, 4);
    return this.life > 0;
  }
  draw(ctx, match, t) {
    const fade = clamp(this.life / 45, 0, 1), n = Math.max(3, Math.floor(this.w / 8));
    ctx.globalAlpha = 1;
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n, px = this.x + (f - 0.5) * this.w * 1.15;
      const gy = match.terrain.heightAt(px) - 2;
      const flick = Math.abs(Math.sin(t * 9 + i * 1.9 + this.phase)) * 0.55 + Math.abs(Math.sin(t * 4.3 + i * 0.7)) * 0.45;
      const hh = (12 + 22 * flick) * fade * R.uniform(0.85, 1.15), wd = Math.max(5, hh * 0.62);
      ctx.fillStyle = colStr(PAL.FIRE_DK);
      ctx.beginPath(); ctx.moveTo(px - wd, gy); ctx.lineTo(px - wd * 0.55, gy - hh * 0.45); ctx.lineTo(px, gy - hh);
      ctx.lineTo(px + wd * 0.55, gy - hh * 0.45); ctx.lineTo(px + wd, gy); ctx.closePath(); ctx.fill();
      ctx.fillStyle = colStr(PAL.FIRE);
      ctx.beginPath(); ctx.moveTo(px - wd * 0.68, gy); ctx.lineTo(px - wd * 0.34, gy - hh * 0.4); ctx.lineTo(px, gy - hh * 0.78);
      ctx.lineTo(px + wd * 0.34, gy - hh * 0.4); ctx.lineTo(px + wd * 0.68, gy); ctx.closePath(); ctx.fill();
      ctx.fillStyle = colStr(PAL.FIRE_HI);
      ctx.beginPath(); ctx.moveTo(px - wd * 0.34, gy); ctx.lineTo(px, gy - hh * 0.52); ctx.lineTo(px + wd * 0.34, gy); ctx.closePath(); ctx.fill();
    }
  }
  drawGlow(ctx, match) {
    const fade = clamp(this.life / 45, 0, 1), n = Math.max(3, Math.floor(this.w / 8));
    glowDot(ctx, this.x, match.terrain.heightAt(this.x) - 10, (this.w * 1.4 * fade + 26) * 0.5, [255, 160, 70], 0.5 * fade);
    for (let i = 0; i < n; i += 2) {
      const px = this.x + ((i + 0.5) / n - 0.5) * this.w * 1.15;
      glowDot(ctx, px, match.terrain.heightAt(px) - 8, 9 * fade + 2, PAL.FIRE_HI, 0.55 * fade);
    }
  }
}
