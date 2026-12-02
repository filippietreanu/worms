'use strict';
/* ============================================================================
   actors.js — teams, worms, crates, graves, death effects, projectiles,
   the airstrike plane, and the weapon icons used by the HUD.
   ============================================================================ */

function fillCircle(ctx, color, x, y, r) {
  ctx.fillStyle = typeof color === 'string' ? color : colStr(color);
  ctx.beginPath(); ctx.arc(x, y, Math.max(0.5, r), 0, TAU); ctx.fill();
}
function roundRectPath(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
function poly(ctx, color, pts) {
  ctx.fillStyle = typeof color === 'string' ? color : colStr(color);
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath(); ctx.fill();
}

// ===================================================================== team ===
class Team {
  constructor(index, name, color, isCpu = false) {
    this.index = index; this.name = name; this.color = color;
    this.light = mixc(color, [255, 255, 255], 0.42);
    this.dark = shade(color, 0.52);
    this.lit = mixc(color, [255, 255, 255], 0.44);
    this.body = shade(color, 0.40);
    this.soft = mixc(color, [255, 255, 255], 0.14);
    this.cap = shade(color, 0.52);
    this.isCpu = isCpu;
    this.worms = [];
    this.ammo = {};
    for (const k in WEAPONS) this.ammo[k] = WEAPONS[k].ammo;
    this.lastWeapon = 'bazooka';
    this.kills = 0; this.damage = 0; this.shots = 0;
    this.next = 0;                       // whose turn it is inside this team
  }
  get alive() { return this.worms.filter((w) => w.alive); }
  totalHealth() { return this.worms.reduce((s, w) => s + (w.alive ? Math.max(0, w.health) : 0), 0); }
  giveAmmo(n = 1) {
    const pool = R.shuffle(WEAPON_ORDER.filter((k) => WEAPONS[k].ammo > 0));
    const got = [];
    for (const k of pool.slice(0, 2)) { this.ammo[k] = Math.min(9, (this.ammo[k] || 0) + n); got.push(WEAPONS[k].label); }
    return got;
  }
  /** Next living worm in this team's own rotation. */
  pickWorm() {
    const n = this.worms.length;
    for (let i = 0; i < n; i++) {
      const w = this.worms[(this.next + i) % n];
      if (w.alive) { this.next = (this.next + i + 1) % n; return w; }
    }
    return null;
  }
}

// ===================================================================== worm ===
class Worm {
  constructor(team, name, x) {
    this.team = team; this.name = name;
    this.x = x; this.y = 100; this.vx = 0; this.vy = 0; this.jvx = 0;
    this.radius = 12.5; this.health = 100; this.maxHealth = 100; this.alive = true; this.grounded = false;
    this.facing = 1; this.angle = 45; this.power = 11;
    this.breath = R.uniform(0, TAU); this.blink = R.uniform(40, 190);
    this.flash = 0; this.pain = 0; this.chop = 0; this.walking = 0;
    this.spawnX = x;
  }

  floorY(m) { return m.terrain.heightAt(this.x) - this.radius + 4; }

  /** Horizontal shove that refuses to pass through walls. */
  shift(m, dx) {
    const nx = clamp(this.x + dx, 14, VW - 14);
    const nf = m.terrain.heightAt(nx) - this.radius + 4;
    if (nf < this.y - (this.grounded ? 7 : 3)) return false;
    this.x = nx;
    return true;
  }

  update(m) {
    if (!this.alive) return;
    if (this.flash > 0) this.flash--;
    if (this.pain > 0) this.pain--;
    if (this.chop > 0) this.chop--;
    if (this.walking > 0) this.walking--;
    if (--this.blink < 0) this.blink = R.uniform(70, 240);
    const terr = m.terrain;
    const floor = this.floorY(m);
    if (this.vy < 0 || this.y < floor - 1) {
      // airborne (jumps and blast knock-ups really leave the ground now)
      const was = this.grounded;
      this.grounded = false;
      this.vy = Math.min(this.vy + GRAVITY, 14);
      this.y += this.vy;
      const f2 = this.floorY(m);
      if (this.vy >= 0 && this.y >= f2) {
        this.y = f2;
        if (this.vy > 5.5 && !was) m.landThud(this.x, this.y + this.radius);
        this.vy = 0; this.grounded = true; this.jvx = 0;
      }
    } else {
      this.vy = 0; this.y = floor; this.grounded = true; this.jvx = 0;
    }
    const dx = (Math.abs(this.vx) > 0.04 ? this.vx : 0) + this.jvx;
    if (dx !== 0 && !this.shift(m, dx)) { this.vx = 0; this.jvx = 0; }
    if (Math.abs(this.vx) > 0.04) this.vx *= 0.80; else this.vx = 0;
    if (!this.grounded) this.jvx *= 0.99;
    if (this.grounded) {
      // gravity-sliding on very steep faces (both directions)
      const slope = (terr.heightAt(this.x + 6) - terr.heightAt(this.x - 6)) / 12;
      if (Math.abs(slope) > 0.85) this.shift(m, Math.sign(slope) * 0.16 * Math.min(2.2, Math.abs(slope)));
      const f3 = this.floorY(m);
      if (f3 < this.y) this.y = f3;
    }
    if (this.y + 4 > m.water.level || (this.grounded && !terr.dryAt(this.x, m.water.level))) m.killWorm(this, true);
  }

  tryMove(m, dx) {
    if (!this.grounded) return false;
    this.facing = dx > 0 ? 1 : -1;
    const nx = clamp(this.x + 1.55 * dx, 14, VW - 14);
    const nf = m.terrain.heightAt(nx) - this.radius + 4;
    if (this.y - nf > 6) return false;            // a wall in the way: jump it
    this.x = nx;
    this.walking = 6;
    if (nf - this.y > 9) { this.grounded = false; this.vy = 0.4; }
    else { this.y = nf; this.grounded = true; }
    return true;
  }

  jump(m) {
    if (!this.grounded) return;
    this.vy = -5.1;
    this.jvx = this.facing * 1.5;
    this.grounded = false;
    m.audio.play('jump', 0.5);
    for (let i = 0; i < 4; i++) m.addParticle(new Particle(this.x, this.y + this.radius, [190, 190, 180], 'dust', 0.6));
  }

  segments(m, t) {
    const segs = [];
    const moving = Math.abs(this.vx) > 0.06 || !this.grounded || this.walking > 0;
    for (let i = 0; i < 6; i++) {
      const sx = this.x - this.facing * i * 8.1;
      let sy;
      if (this.grounded) {
        const ty = m.terrain.heightAt(sx) - this.radius + 4.4;
        const wob = moving ? 1.6 * Math.sin(t * 9 + i * 0.95 + this.breath) : 0.9 * Math.sin(t * 2.1 + i * 0.7 + this.breath);
        sy = lerp(ty, this.y, 0.45) + wob;
      } else {
        sy = this.y + i * 1.1 + 1.6 * Math.sin(t * 5 + i * 0.7);
      }
      segs.push([sx, sy, Math.max(3.4, this.radius - i * 1.65)]);
    }
    return segs;
  }

  draw(ctx, m, t, active) {
    if (!this.alive) return;
    const tm = this.team, base = tm.color;
    const segs = this.segments(m, t);
    const [hx, hy, hr] = segs[0];
    this.headY = hy;
    const gy = m.terrain.heightAt(this.x);
    if (gy < m.water.level + 6) {
      const gap = clamp(gy - (hy + this.radius), 0, 54), s = 1 + gap / 70, a = (120 / 255) * (1 - gap / 62);
      if (a > 0.02) {
        ctx.globalAlpha = a;
        ctx.drawImage(shadowSprite(), this.x - 17 * s, gy - 1 - 5.5 * s, 34 * s, 11 * s);
        ctx.globalAlpha = 1;
      }
    }
    for (let i = segs.length - 1; i >= 1; i--) {
      const [sx, sy, rr] = segs[i];
      fillCircle(ctx, tm.body, sx, sy, rr + 1);
      fillCircle(ctx, base, sx, sy, rr);
      fillCircle(ctx, tm.soft, sx - rr * 0.22, sy - rr * 0.34, Math.max(1, rr * 0.58));
      fillCircle(ctx, tm.lit, sx - rr * 0.34, sy - rr * 0.58, Math.max(1, rr * 0.3));
    }
    const [tx, ty, tr] = segs[segs.length - 1];
    poly(ctx, tm.body, [[tx - this.facing * 7, ty - 2], [tx + tr * 0.6, ty], [tx - this.facing * 7, ty + 4]]);
    // head
    fillCircle(ctx, tm.body, hx, hy, hr + 1);
    fillCircle(ctx, base, hx, hy, hr);
    fillCircle(ctx, tm.lit, hx - 4, hy - hr * 0.55, Math.max(1, hr * 0.34));
    ctx.lineCap = 'round';
    ctx.strokeStyle = colStr(tm.cap); ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(hx, hy - 1, hr - 1.5, -0.82 * Math.PI, -0.18 * Math.PI); ctx.stroke();
    ctx.strokeStyle = colStr(mixc(base, [255, 255, 255], 0.62)); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(hx, hy - 1, hr - 1.5, -0.72 * Math.PI, -0.28 * Math.PI); ctx.stroke();
    // antenna
    const wig = Math.sin(t * 2.6 + this.breath) * 2.4, ax = hx + this.facing, ay = hy - hr + 1;
    ctx.strokeStyle = colStr(tm.body); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax + wig, ay - 6); ctx.stroke();
    fillCircle(ctx, mixc(base, [255, 240, 180], 0.6), ax + wig, ay - 7, 2);
    // eyes follow the aim
    const blinking = this.blink < 7;
    const la = this.angle * Math.PI / 180, pxo = Math.cos(la) * this.facing * 1.6, pyo = -Math.sin(la) * 1.6;
    for (const off of [-3.4, 3.4]) {
      const ex = hx + off + this.facing * 3.2, ey = hy - 3.5;
      if (blinking) {
        ctx.strokeStyle = colStr(tm.body); ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(ex - 3, ey); ctx.lineTo(ex + 3, ey + 1); ctx.stroke();
      } else {
        fillCircle(ctx, [248, 248, 246], ex, ey, 3.1);
        fillCircle(ctx, [18, 18, 22], ex + pxo, ey + pyo, 1.45);
        fillCircle(ctx, [255, 255, 255], ex + pxo - 0.6, ey + pyo - 0.7, 0.55);
      }
    }
    // mouth
    if (this.chop > 0 || this.pain > 0) fillCircle(ctx, [60, 24, 26], hx + this.facing * 5, hy + 4, 2);
    else {
      ctx.strokeStyle = 'rgb(52,30,30)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(hx + this.facing * 2, hy + 4); ctx.quadraticCurveTo(hx + this.facing * 4.5, hy + 5.2, hx + this.facing * 7, hy + 3); ctx.stroke();
    }
    if (this.chop > 0) {                                 // karate fist
      const k = this.chop / 14, fx = hx + this.facing * (12 + 14 * Math.sin(Math.PI * (1 - k))), fy = hy + 2;
      fillCircle(ctx, [150, 108, 80], fx, fy, 4.6);
      fillCircle(ctx, [238, 214, 188], fx, fy, 3.8);
    }
    if (this.pain > 0) fillCircle(ctx, [170, 210, 255], hx + 8, hy - hr - 4 + Math.sin(t * 12) * 1.5, 2);
    if (this.flash > 0) {
      ctx.globalCompositeOperation = 'lighter';
      glowDot(ctx, hx, hy, hr + 6, [255, 220, 190], 0.6 * clamp(this.flash / 7, 0, 1));
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }
    if (active) {
      const rr = this.radius + 12 + 2 * Math.sin(t * 4);
      ctx.globalAlpha = (110 + 60 * Math.sin(t * 4)) / 255;
      ctx.strokeStyle = colStr(mixc(base, [255, 255, 255], 0.5)); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(this.x, this.y, rr, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
}

/** Name + health plates, laid out so that neighbours never overlap. */
function drawNamePlates(ctx, m, scale, t) {
  const fs = 12.5 * scale, padX = 5 * scale, barH = 4.2 * scale, plateH = fs + barH + 7 * scale;
  ctx.font = '700 ' + fs.toFixed(1) + 'px ' + UI_FONT;
  const plates = [];
  for (const w of m.worms) {
    if (!w.alive) continue;
    const tw = ctx.measureText(w.name).width;
    const pw = Math.max(40 * scale, tw + padX * 2);
    const top = (w.headY !== undefined ? w.headY : w.y) - w.radius - 10 * scale - plateH;
    plates.push({ w, x: w.x - pw / 2, y: top, pw, tw });
  }
  plates.sort((a, b) => b.y - a.y);
  const placed = [];
  for (const p of plates) {
    let moved = true, guard = 0;
    while (moved && guard++ < 8) {
      moved = false;
      for (const q of placed) {
        if (p.x < q.x + q.pw + 2 && p.x + p.pw + 2 > q.x && p.y < q.y + plateH + 2 && p.y + plateH + 2 > q.y) {
          p.y = q.y - plateH - 3; moved = true;
        }
      }
    }
    placed.push(p);
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (const p of placed) {
    const w = p.w, tm = w.team, isActive = w === m.active && (m.phase === 'aim' || m.phase === 'cpu' || m.phase === 'intro');
    ctx.globalAlpha = 0.9;
    roundRectPath(ctx, p.x, p.y, p.pw, plateH, 5 * scale);
    ctx.fillStyle = 'rgb(12,14,20)'; ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = isActive ? 1.6 * scale : 1;
    ctx.strokeStyle = isActive ? colStr(PAL.GOLD) : colStr(shade(tm.color, 0.6));
    ctx.stroke();
    ctx.fillStyle = colStr(mixc(tm.color, [255, 255, 255], 0.55));
    ctx.fillText(w.name, w.x, p.y + 2.5 * scale);
    const bx = p.x + padX * 0.8, bw = p.pw - padX * 1.6, by = p.y + plateH - barH - 2.8 * scale;
    const hp = clamp(w.health, 0, 100) / 100;
    roundRectPath(ctx, bx, by, bw, barH, barH / 2);
    ctx.fillStyle = 'rgb(28,30,38)'; ctx.fill();
    if (hp > 0) {
      const col = hp < 0.35 ? [226, 62, 52] : (hp < 0.7 ? [240, 190, 60] : [86, 214, 96]);
      roundRectPath(ctx, bx, by, Math.max(barH, bw * hp), barH, barH / 2);
      ctx.fillStyle = colStr(col); ctx.fill();
    }
  }
}

// ==================================================================== crate ===
class SupplyCrate {
  constructor(x, kind = 'heal') {
    this.x = x; this.y = -46; this.vy = 0; this.kind = kind;
    this.phase = R.uniform(0, TAU); this.landed = false;
    this.life = R.int(900, 1500); this.rot = 0; this.spin = R.uniform(-0.03, 0.03);
  }
  update(m) {
    const terr = m.terrain;
    if (!this.landed) {
      this.vy = Math.min(1.75, this.vy + 0.05);
      this.y += this.vy;
      this.phase += 0.045;
      this.x = clamp(this.x + m.wind * 2.4 + Math.sin(this.phase) * 0.35, 12, VW - 12);
      this.rot += this.spin;
      const gy = terr.heightAt(this.x);
      if (this.y + 11 >= gy) { this.y = gy - 11; this.landed = true; m.crateLanded(this); }
      else if (this.y + 8 >= m.water.level) { m.splash(this.x, true); return false; }
    } else {
      this.life--;
      const gy = terr.heightAt(this.x);
      this.y = lerp(this.y, gy - 11, 0.35);
      if (this.y + 4 > m.water.level) { m.splash(this.x, true); return false; }
      if (this.life <= 0) return false;
      if (Math.random() < 0.05) m.addParticle(new Particle(this.x, this.y - 10, [255, 250, 200], 'spark', 0.3));
    }
    return true;
  }
  draw(ctx, t) {
    const x = this.x, y = this.y;
    if (!this.landed) {
      const cw = 34, chh = 15, cx = x + Math.sin(this.phase) * 2, top = y - 34;
      ctx.strokeStyle = 'rgb(60,56,52)'; ctx.lineWidth = 1;
      ctx.beginPath();
      for (const dx of [-12, -4, 4, 12]) { ctx.moveTo(cx + dx, top + chh - 2); ctx.lineTo(x, y - 8); }
      ctx.stroke();
      ctx.fillStyle = 'rgb(226,74,62)';
      ctx.beginPath(); ctx.ellipse(cx, top + chh - 6, cw / 2 + 4, chh + 2, 0, Math.PI, TAU); ctx.fill();
      ctx.fillStyle = 'rgb(255,178,158)';
      ctx.beginPath(); ctx.ellipse(cx, top + chh - 6, cw / 2 - 4, chh - 2, 0, Math.PI, TAU); ctx.fill();
      poly(ctx, 'rgb(186,44,40)', [[cx - cw / 2 + 2, top + chh - 6], [cx, top + chh], [cx + cw / 2 - 2, top + chh - 6]]);
    }
    ctx.globalCompositeOperation = 'lighter';
    glowDot(ctx, x, y, 16, this.kind === 'heal' ? [255, 244, 170] : [170, 230, 255], (60 + 40 * Math.sin(t * 4 + this.phase)) / 255);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.translate(x, y);
    if (!this.landed) ctx.rotate(this.rot);
    roundRectPath(ctx, -13, -12, 26, 24, 4); ctx.fillStyle = 'rgb(96,66,40)'; ctx.fill();
    roundRectPath(ctx, -11, -10, 22, 20, 3); ctx.fillStyle = 'rgb(148,112,68)'; ctx.fill();
    ctx.fillStyle = 'rgb(74,50,30)'; ctx.fillRect(-13, -2, 26, 4); ctx.fillRect(-2, -12, 4, 24);
    roundRectPath(ctx, -9, -6, 18, 12, 2); ctx.fillStyle = 'rgb(240,244,250)'; ctx.fill();
    if (this.kind === 'heal') {
      ctx.fillStyle = 'rgb(214,52,46)'; ctx.fillRect(-2, -4, 4, 8); ctx.fillRect(-5, -2, 10, 4);
    } else {
      ctx.fillStyle = 'rgb(40,90,160)'; ctx.fillRect(-7, -4, 6, 8); fillCircle(ctx, [40, 90, 160], 4, 0, 3);
    }
    ctx.restore();
  }
}

// ==================================================================== grave ===
function drawGrave(ctx, g, scale) {
  ctx.save();
  ctx.translate(g.x, g.y + 2);
  ctx.rotate(g.tilt);
  roundRectPath(ctx, -10, -26, 20, 26, 6); ctx.fillStyle = 'rgb(96,96,104)'; ctx.fill();
  roundRectPath(ctx, -8, -24, 16, 22, 5); ctx.fillStyle = 'rgb(126,126,134)'; ctx.fill();
  ctx.fillStyle = 'rgb(78,78,86)'; ctx.fillRect(-1.5, -20, 3, 13); ctx.fillRect(-5.5, -16, 11, 3);
  ctx.restore();
  ctx.strokeStyle = colStr(PAL.GRASS_DK); ctx.lineWidth = 1;
  ctx.beginPath();
  [[-14, -1, 4], [-8, 1, 5], [9, -1, 3], [15, 1, 6]].forEach(([dx, lean, h]) => { ctx.moveTo(g.x + dx, g.y - 1); ctx.lineTo(g.x + dx + lean, g.y - h); });
  ctx.stroke();
  const fs = 9 * scale;
  ctx.font = '700 ' + fs.toFixed(1) + 'px ' + UI_FONT;
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.lineWidth = Math.max(1.5, fs * 0.2); ctx.strokeStyle = 'rgb(24,24,28)'; ctx.lineJoin = 'round';
  const tag = g.name.slice(0, 12).toUpperCase();
  ctx.strokeText(tag, g.x, g.y + 3);
  ctx.fillStyle = 'rgb(236,238,244)';
  ctx.fillText(tag, g.x, g.y + 3);
}

// ================================================================ death fx ===
class DeathFX {
  constructor(x, y, color) {
    this.x = x; this.y = y; this.vx = R.uniform(-1.6, 1.6); this.vy = -6.4;
    this.rot = 0; this.spin = R.uniform(-0.3, 0.3); this.color = color;
    this.life = 60; this.burst = false;
  }
  update(m) {
    this.life--;
    if (this.life <= 34 && !this.burst) {
      this.burst = true;
      m.audio.play('explode_small', 0.55);
      for (let i = 0; i < 14; i++) m.addParticle(new Particle(this.x, this.y, R.pick([PAL.BLOOD, [230, 90, 80], this.color]), 'blood', 1.0));
      for (let i = 0; i < 8; i++) m.addParticle(new Particle(this.x, this.y, PAL.SMOKE_LT, 'smoke', 0.8));
    }
    this.vy += 0.13; this.x += this.vx; this.y += this.vy; this.rot += this.spin;
    if (Math.random() < 0.35) m.addParticle(new Particle(this.x, this.y, PAL.BLOOD, 'blood', 0.4));
    if (this.y > m.water.level && !this.burst) { m.splash(this.x, true); this.life = 0; }
    return this.life > 0;
  }
  draw(ctx) {
    if (this.burst) return;
    ctx.save();
    ctx.translate(this.x, this.y); ctx.rotate(this.rot);
    const dark = shade(this.color, 0.45);
    for (const [ox, oy, rr] of [[9, -0, 9], [1, 1, 8], [-6, 1, 7], [-12, 2, 5]]) { fillCircle(ctx, dark, ox, oy, rr + 1); fillCircle(ctx, this.color, ox, oy, rr); }
    fillCircle(ctx, [248, 248, 246], 11, -3, 3);
    ctx.strokeStyle = 'rgb(18,18,22)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(9.5, -4.5); ctx.lineTo(12.5, -1.5); ctx.moveTo(12.5, -4.5); ctx.lineTo(9.5, -1.5); ctx.stroke();
    ctx.restore();
  }
}

// ============================================================== projectile ===
class Projectile {
  constructor(x, y, vx, vy, weapon, kind, owner, sub = false) {
    this.x = x; this.y = y; this.vx = vx; this.vy = vy;
    this.weapon = weapon; this.kind = kind; this.owner = owner; this.sub = sub;
    this.spec = WEAPONS[weapon];
    this.t = 0; this.fuse = null; this.stuck = false; this.inWater = false; this.arm = 0;
    this.rot = 0; this.spin = R.uniform(-0.12, 0.12); this.life = 999999;
    if (kind === 'bounce' && weapon === 'grenade') this.fuse = this.spec.fuse || 150;
    else if (kind === 'bounce' && weapon === 'cluster') this.fuse = R.int(48, 74);
    else if (kind === 'canister') { this.life = R.int(150, 240); this.fuse = R.int(20, 46); }
    else if (kind === 'mine') this.life = 2400;
    else if (kind === 'bomblet') { this.life = R.int(120, 200); this.fuse = R.int(90, 170); }
  }

  update(m) {
    this.t++;
    if (this.fuse !== null && this.kind !== 'mine') {
      // a resting grenade keeps burning its fuse; mines use their own timer
      this.fuse--;
      if (this.fuse <= 0) return this.detonate(m);
      if (!this.sub && (this.kind === 'bounce' || this.kind === 'canister') && this.fuse % 24 === 0) m.audio.play(this.fuse > 48 ? 'beep' : 'beep_hi', 0.4);
    }
    if (this.stuck) {
      if (this.inWater) {
        this.y = m.water.level + 4;
      } else if (m.terrain.heightAt(this.x) > this.y + 6) {
        this.stuck = false;                 // the ground under it was blown away: fall again
      }
    }
    if (this.kind === 'mine' && this.stuck) {
      if (this.arm > 0) {
        this.arm--;
        if (this.arm % 15 === 0) m.audio.play('beep', 0.22);
      } else {
        this.life--;
        if (this.life % 120 === 0) m.audio.play('beep', 0.14);
        if (this.life <= 0) return this.detonate(m);
        for (const w of m.worms) {
          if (w.alive && w.team !== this.owner.team && hypot(w.x - this.x, w.y - this.y) < 33) return this.detonate(m);
        }
      }
      return true;
    }
    if (this.stuck) return true;

    const windf = WIND_FACTOR[this.kind] !== undefined ? WIND_FACTOR[this.kind] : 0.3;
    this.vy = Math.min(this.vy + GRAVITY, 30);
    this.vx += m.wind * windf;
    const steps = Math.min(7, Math.max(1, Math.floor(hypot(this.vx, this.vy) / 7.5) + 1));
    const terr = m.terrain, band = m.wormBand;
    for (let s = 0; s < steps; s++) {
      const px = this.x, py = this.y;
      this.x += this.vx / steps; this.y += this.vy / steps;
      if (this.x < 0.5 || this.x > VW - 0.5) {
        // invisible walls at the edges of the map: ricochet, never leave sideways
        this.x = clamp(this.x, 0.6, VW - 0.6);
        this.vx = -this.vx * 0.45;
        if ((this.kind === 'shell' || this.kind === 'bounce' || this.kind === 'bomb') && Math.random() < 0.6) m.audio.play('ricochet', 0.3);
        continue;
      }
      if (this.y > m.water.level) return this.hitWater(m);
      const ix = clamp(this.x | 0, 0, VW - 1);
      if (this.y >= terr.h[ix]) {
        if (!this.handleGround(m, px, py)) return false;
        if (this.stuck) break;
        continue;
      }
      if (this.y >= band) {
        for (const w of m.worms) {
          if (!w.alive || (w === this.owner && this.t < 5)) continue;
          const dx = w.x - this.x, dy = w.y - this.y, rr = w.radius + 3.5;
          if (dx * dx + dy * dy < rr * rr) return this.hitWorm(m, w);
        }
      }
    }
    if (this.kind === 'shell' || this.kind === 'bomb') {
      if (this.t % 3 === 0) m.addParticle(new Particle(this.x - this.vx * 0.4, this.y - this.vy * 0.4, R.pick([PAL.SMOKE, PAL.SMOKE_LT]), 'smoke', 0.55));
    } else if (this.kind === 'canister') {
      if (this.t % 2 === 0) m.addParticle(new Particle(this.x, this.y, PAL.EMBER, 'ember', 0.5));
    }
    if ((this.kind === 'bounce' || this.kind === 'mine' || this.kind === 'bomblet') && this.t % 9 === 0) {
      m.addParticle(new Particle(this.x, this.y - 4, [255, 250, 210], 'spark', 0.35));
    }
    if ((this.kind === 'bomb' || this.kind === 'bomblet' || this.kind === 'canister') && this.vy > 4.5 && Math.random() < 0.04) m.audio.play('whistle', 0.55);
    this.rot = (this.kind === 'shell' || this.kind === 'bomb') ? Math.atan2(this.vy, this.vx) : this.rot + this.spin;
    if (this.life <= 0) return this.detonate(m);
    this.life--;
    if (this.y < -900 || this.y > VH + 40) return this.leave(m, 'off');
    return true;
  }

  /** Ground contact. Returns true to keep flying (bounce / stick). */
  handleGround(m, px, py) {
    const k = this.kind;
    if (k === 'pellet') {
      for (let i = 0; i < 3; i++) m.addParticle(new Particle(this.x, this.y, R.pick([PAL.DIRT, PAL.DIRT_DK, PAL.STONE]), 'dirt', 0.8));
      return this.leave(m, 'ground');
    }
    if (k === 'bounce') {
      this.x = px; this.y = py;
      if (hypot(this.vx, this.vy) > 1.6) m.audio.play('bounce', 0.45);
      const ix = clamp(this.x | 0, 1, VW - 2);
      let nx = -(m.terrain.h[ix + 1] - m.terrain.h[ix - 1]), ny = 2;
      const nl = hypot(nx, ny); nx /= nl; ny /= nl;
      const dot = this.vx * nx + this.vy * ny;
      this.vx = (this.vx - 2 * dot * nx) * 0.52;
      this.vy = (this.vy - 2 * dot * ny) * 0.52;
      if (hypot(this.vx, this.vy) < 1.1) {
        this.stuck = true; this.vx = this.vy = 0;
        if (this.weapon === 'cluster') return this.detonate(m);
      }
      return true;
    }
    if (k === 'mine') {
      this.y = m.terrain.h[clamp(this.x | 0, 0, VW - 1)] - 5;
      this.vx = this.vy = 0;
      if (!this.armedOnce) { this.arm = 45; this.life = 1500; this.armedOnce = true; m.audio.play('thump', 0.4); }
      this.stuck = true;
      return true;
    }
    if (k === 'canister') { m.explode(this.x, this.y, this.weapon, { sub: this.sub, flames: R.int(2, 4) }); return false; }
    if (k === 'bomblet') { m.explode(this.x, this.y, 'cluster', { sub: true }); return false; }
    if (k === 'shell') { m.explode(this.x, this.y, this.weapon); return false; }
    return this.detonate(m);
  }

  hitWorm(m, w) {
    if (this.kind === 'pellet') {
      m.damageWorm(w, this.spec.damage || 12, this.owner, true);
      w.vx += Math.sign(this.vx) * 0.9;
      m.addShotMarks(w, 3);
      return this.leave(m, 'worm');
    }
    if (this.kind === 'mine') {
      this.y = Math.max(this.y, m.terrain.h[clamp(this.x | 0, 0, VW - 1)] - 5);
      this.vx = this.vy = 0; this.stuck = true;
      if (!this.armedOnce) { this.arm = 40; this.life = 1500; this.armedOnce = true; m.audio.play('thump', 0.45); }
      return true;
    }
    if (this.kind === 'bomblet') { m.explode(this.x, this.y, 'cluster', { sub: true }); return false; }
    m.explode(this.x, this.y, this.weapon, { sub: this.sub });
    return false;
  }

  hitWater(m) {
    if (this.kind === 'pellet') { m.splash(this.x, true); return this.leave(m, 'water'); }
    if (this.kind === 'mine') {
      this.y = m.water.level + 4; this.vx = this.vy = 0; this.stuck = true; this.inWater = true;
      if (!this.armedOnce) { this.arm = 40; this.life = 1200; this.armedOnce = true; }
      m.splash(this.x, true);
      return true;
    }
    if (this.kind === 'bounce' && this.weapon === 'grenade') {
      m.splash(this.x, true);
      this.y = m.water.level + 6; this.vx = this.vy = 0; this.stuck = true; this.inWater = true;
      if (this.fuse !== null && this.fuse > 26) this.fuse = 26;
      return true;
    }
    m.explode(this.x, m.water.level - 4, this.kind === 'bomblet' ? 'cluster' : this.weapon,
      { sub: this.sub || this.kind === 'bomblet', underwater: true });
    return false;
  }

  detonate(m) {
    if (this.sub || this.kind === 'bomblet') m.explode(this.x, this.y, this.kind === 'bomblet' ? 'cluster' : this.weapon, { sub: true });
    else m.explode(this.x, this.y, this.weapon);
    return false;
  }

  leave(m, why) {
    if (why === 'off' && (this.kind === 'shell' || this.kind === 'bounce' || this.kind === 'bomb') && !this.sub) m.message('MISSED - LOST IN THE SKY', [210, 214, 226]);
    return false;
  }

  draw(ctx, t) {
    const x = this.x, y = this.y, k = this.kind;
    if (k === 'shell') {
      ctx.save(); ctx.translate(x, y); ctx.rotate(this.rot); ctx.translate(-13, -6);
      poly(ctx, 'rgb(232,232,238)', [[2, 2], [17, 2], [24, 6], [17, 10], [2, 10]]);
      ctx.fillStyle = 'rgb(86,90,100)'; ctx.fillRect(2, 4, 14, 5);
      poly(ctx, 'rgb(206,62,52)', [[17, 2], [24, 6], [17, 10]]);
      poly(ctx, 'rgb(60,66,76)', [[2, 1], [7, 4], [7, 8], [2, 11]]);
      poly(ctx, 'rgb(206,62,52)', [[6, 0], [11, 4], [11, 8], [6, 12]]);
      ctx.fillStyle = 'rgb(255,240,200)'; ctx.fillRect(4, 2.6, 12, 0.9);
      ctx.restore();
    } else if (k === 'bomb') {
      ctx.save(); ctx.translate(x, y); ctx.rotate(this.rot * 0.35);
      ctx.fillStyle = 'rgb(44,48,44)'; ctx.beginPath(); ctx.ellipse(-1, 1, 8, 5, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgb(76,86,70)'; ctx.beginPath(); ctx.ellipse(-2, -0.5, 5, 2.5, 0, 0, TAU); ctx.fill();
      poly(ctx, 'rgb(36,40,36)', [[5, -5], [10, -1], [5, 5]]);
      ctx.restore();
    } else if (k === 'bomblet') {
      fillCircle(ctx, [26, 30, 26], x, y, 5);
      fillCircle(ctx, [70, 118, 62], x - 1, y - 1, 3);
      if (((this.t / 5) | 0) % 2 === 0) fillCircle(ctx, PAL.FIRE_HI, x + 2, y - 5, 2);
    } else if (k === 'canister') {
      fillCircle(ctx, [60, 54, 48], x, y, 5);
      fillCircle(ctx, PAL.FIRE_HI, x, y - 3, 3);
    } else if (k === 'pellet') {
      ctx.strokeStyle = 'rgb(150,150,160)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - this.vx * 1.2, y - this.vy * 1.2); ctx.stroke();
      fillCircle(ctx, [54, 54, 60], x, y, 2);
    } else if (k === 'mine') {
      ctx.strokeStyle = 'rgb(46,48,52)'; ctx.lineWidth = 2;
      ctx.beginPath();
      for (let a = 0; a < 8; a++) { const r = a * Math.PI / 4; ctx.moveTo(x, y); ctx.lineTo(x + 9.5 * Math.cos(r), y + 9.5 * Math.sin(r)); }
      ctx.stroke();
      fillCircle(ctx, [28, 30, 34], x, y, 8);
      fillCircle(ctx, [52, 56, 62], x - 2, y - 2, 3);
      const on = (((this.t / 12) | 0) % 2 === 0) || this.arm > 0;
      fillCircle(ctx, on ? [220, 46, 40] : [90, 24, 22], x, y - 3, 2.2);
    } else {
      const blink = this.fuse !== null && this.fuse < 48 && ((this.t / 4) | 0) % 2 === 0;
      fillCircle(ctx, [18, 26, 18], x, y, 8);
      fillCircle(ctx, blink ? [120, 150, 90] : [44, 84, 44], x - 1, y - 1, 6);
      fillCircle(ctx, [96, 140, 90], x - 3, y - 3, 2);
      fillCircle(ctx, [26, 28, 24], x + 3, y - 8, 2);
      if (((this.t / 3) | 0) % 2 === 0) fillCircle(ctx, PAL.FIRE_CORE, x + 3, y - 10, 2);
      if (this.weapon === 'grenade' && this.fuse !== null && !this.inWater) {
        const secs = Math.ceil(this.fuse / FPS);
        ctx.font = '800 10px ' + UI_FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        ctx.lineWidth = 2.5; ctx.strokeStyle = 'rgb(10,10,14)'; ctx.strokeText(String(secs), x, y - 13);
        ctx.fillStyle = secs <= 1 ? 'rgb(255,110,90)' : 'rgb(255,236,170)'; ctx.fillText(String(secs), x, y - 13);
      }
    }
  }

  drawGlow(ctx) {
    if (this.kind === 'shell') glowDot(ctx, this.x - this.vx * 1.4, this.y - this.vy * 1.4, 9, PAL.FIRE_HI, 0.75);
    else if (this.kind === 'canister') glowDot(ctx, this.x, this.y - 3, 7, PAL.FIRE_HI, 0.6);
    else if (this.kind === 'bounce' && ((this.t / 3) | 0) % 2 === 0) glowDot(ctx, this.x + 3, this.y - 10, 6, PAL.FIRE_HI, 0.59);
    else if (this.kind === 'mine' && this.stuck && (((this.t / 12) | 0) % 2 === 0 || this.arm > 0)) glowDot(ctx, this.x, this.y - 3, 5, [255, 80, 60], 0.5);
  }
}

// =================================================================== plane ===
class Plane {
  constructor(targetX, dirn, bombs, weapon, owner) {
    this.dirn = dirn;
    this.x = dirn > 0 ? -70 : VW + 70;
    this.y = R.uniform(88, 132);
    this.speed = 7.2;
    const offs = R.shuffle(Array.from({ length: bombs }, (_, i) => -66 + i * 44));
    this.dropX = offs.map((o) => targetX + o).sort((a, b) => (dirn < 0 ? b - a : a - b));
    this.nextDrop = 0;
    this.weapon = weapon; this.owner = owner;
    this.flap = 0;
  }
  update(m) {
    this.x += this.speed * this.dirn;
    this.flap += 0.6;
    this.y += 0.35 * Math.sin(this.flap * 0.18);
    while (this.nextDrop < this.dropX.length) {
      const tx = this.dropX[this.nextDrop];
      const ready = this.dirn > 0 ? this.x >= tx - 12 : this.x <= tx + 12;
      if (!ready) break;
      this.nextDrop++;
      m.spawnProjectile(tx + this.dirn * 12, this.y + 12, this.dirn * 1.2, 1.2, this.weapon, 'bomb', this.owner, true);
      m.audio.play('whistle', 0.7);
    }
    if (this.x < -110 || this.x > VW + 110) return false;
    if (Math.random() < 0.55) m.addParticle(new Particle(this.x - this.dirn * 26, this.y + 4, PAL.SMOKE_LT, 'smoke', 0.5));
    return true;
  }
  draw(ctx) {
    const x = this.x, y = this.y, d = this.dirn;
    poly(ctx, 'rgb(62,66,74)', [[x - 20 * d, y - 2], [x - 6 * d, y - 8], [x + 14 * d, y - 7], [x + 22 * d, y], [x + 12 * d, y + 6], [x - 12 * d, y + 6]]);
    poly(ctx, 'rgb(92,98,108)', [[x - 4 * d, y - 6], [x + 10 * d, y - 6], [x + 6 * d, y - 12], [x - 8 * d, y - 10]]);
    poly(ctx, 'rgb(48,52,58)', [[x - 2 * d, y + 2], [x + 8 * d, y + 2], [x + 2 * d, y + 12], [x - 8 * d, y + 10]]);
    poly(ctx, 'rgb(204,62,52)', [[x - 20 * d, y - 2], [x - 26 * d, y - 12], [x - 14 * d, y - 4]]);
    const pw = 12 * Math.abs(Math.sin(this.flap));
    ctx.fillStyle = 'rgb(30,32,36)';
    ctx.beginPath(); ctx.ellipse(x + 20 * d, y, Math.max(1, pw / 2), 8, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgb(210,214,222)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x + 22 * d, y); ctx.lineTo(x + 25 * d, y); ctx.stroke();
  }
}

// ============================================================ weapon icons ===
const _iconCache = {};
/** Weapon icon drawn into a canvas (46 units square, rendered at `px` pixels). */
function weaponIconCanvas(weapon, px = 92) {
  const c = makeCanvas(px, px), s = c.getContext('2d'), u = px / 46;
  s.scale(u, u);
  s.lineCap = 'round';
  const steel = 'rgb(226,232,244)', steelDk = 'rgb(120,130,148)', gold = 'rgb(255,214,96)';
  if (weapon === 'bazooka') {
    s.save(); s.translate(23, 22); s.rotate(-40 * Math.PI / 180); s.scale(1.25, 1.25); s.translate(-13, -6);
    poly(s, 'rgb(232,232,238)', [[2, 2], [17, 2], [24, 6], [17, 10], [2, 10]]);
    s.fillStyle = 'rgb(86,90,100)'; s.fillRect(2, 4, 14, 5);
    poly(s, 'rgb(206,62,52)', [[17, 2], [24, 6], [17, 10]]);
    poly(s, 'rgb(60,66,76)', [[2, 1], [7, 4], [7, 8], [2, 11]]);
    poly(s, 'rgb(206,62,52)', [[6, 0], [11, 4], [11, 8], [6, 12]]);
    s.restore();
    for (let i = 0; i < 3; i++) fillCircle(s, gold, 7 + i * 3, 33 + i * 2, 2);
  } else if (weapon === 'grenade') {
    fillCircle(s, [28, 44, 28], 22, 28, 11); fillCircle(s, [74, 118, 66], 20, 26, 7);
    s.fillStyle = steelDk; s.fillRect(19, 13, 6, 5);
    s.strokeStyle = 'rgb(226,210,150)'; s.lineWidth = 2; s.beginPath(); s.moveTo(22, 13); s.lineTo(28, 7); s.stroke();
    fillCircle(s, PAL.FIRE_CORE, 29, 6, 3);
  } else if (weapon === 'shotgun') {
    s.fillStyle = 'rgb(92,62,40)'; roundRectPath(s, 4, 24, 16, 7, 3); s.fill();
    s.fillStyle = steel; roundRectPath(s, 18, 20, 22, 5, 2); s.fill();
    s.fillStyle = steelDk; roundRectPath(s, 18, 26, 18, 4, 2); s.fill();
    for (const dy of [-9, -3, 3, 9]) fillCircle(s, gold, 42, 23 + dy * 0.6, 2.2);
  } else if (weapon === 'airstrike') {
    poly(s, 'rgb(78,88,104)', [[6, 24], [18, 18], [34, 19], [40, 24], [32, 29], [12, 29]]);
    poly(s, steel, [[18, 22], [30, 22], [26, 12], [18, 16]]);
    poly(s, 'rgb(204,62,52)', [[6, 24], [2, 14], [12, 22]]);
    fillCircle(s, [40, 46, 56], 41, 24, 4);
    s.strokeStyle = gold; s.lineWidth = 2; s.beginPath(); s.moveTo(12, 34); s.lineTo(12, 40); s.stroke();
    fillCircle(s, [60, 66, 74], 12, 42, 3);
  } else if (weapon === 'cluster') {
    fillCircle(s, [28, 44, 28], 23, 20, 10); fillCircle(s, [74, 118, 66], 21, 18, 6);
    for (const [dx, dy] of [[-13, 22], [0, 27], [13, 22]]) { fillCircle(s, [34, 52, 34], 23 + dx, 20 + dy * 0.85, 5); fillCircle(s, gold, 23 + dx, 18 + dy * 0.85, 2); }
  } else if (weapon === 'napalm') {
    s.fillStyle = 'rgb(86,78,70)'; roundRectPath(s, 6, 22, 13, 16, 4); s.fill();
    s.fillStyle = steelDk; roundRectPath(s, 22, 24, 13, 14, 4); s.fill();
    poly(s, PAL.FIRE, [[37, 22], [41, 12], [43, 20], [39, 6], [35, 18]]);
    poly(s, PAL.FIRE_HI, [[37, 22], [39, 14], [41, 20]]);
  } else if (weapon === 'mine') {
    s.strokeStyle = 'rgb(54,58,64)'; s.lineWidth = 2;
    s.beginPath();
    for (let a = 0; a < 8; a++) { const r = a * Math.PI / 4; s.moveTo(23, 25); s.lineTo(23 + 13 * Math.cos(r), 25 + 13 * Math.sin(r)); }
    s.stroke();
    fillCircle(s, [26, 28, 32], 23, 25, 10); fillCircle(s, [226, 62, 52], 23, 22, 3);
  } else {
    s.fillStyle = 'rgb(232,206,178)'; roundRectPath(s, 12, 18, 20, 16, 6); s.fill();
    s.fillStyle = 'rgb(210,178,148)'; roundRectPath(s, 12, 14, 20, 8, 5); s.fill();
    for (let i = 0; i < 4; i++) fillCircle(s, [238, 214, 188], 14 + i * 5.4, 14, 2.6);
    s.fillStyle = steelDk; roundRectPath(s, 30, 26, 10, 6, 3); s.fill();
  }
  return c;
}
function weaponIconURL(weapon) {
  if (!_iconCache[weapon]) _iconCache[weapon] = weaponIconCanvas(weapon, 96).toDataURL();
  return _iconCache[weapon];
}
