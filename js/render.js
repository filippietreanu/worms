'use strict';
/* ============================================================================
   render.js — draws a match into a canvas: camera view, world layers,
   water reflection, the additive glow pass, aim guides, name plates and
   the off-screen worm markers.
   ============================================================================ */

class Renderer {
  constructor(canvas, game) {
    this.canvas = canvas;
    this.game = game;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.mirror = makeCanvas(4, 4);
    this.mctx = this.mirror.getContext('2d', { alpha: false });
    this.small = makeCanvas(4, 4);
    this.sctx = this.small.getContext('2d', { alpha: false });
    this.cssW = 1; this.cssH = 1; this.dpr = 1;
    this.view = null;
  }

  resize(cssW, cssH, dpr) {
    this.cssW = cssW; this.cssH = cssH; this.dpr = dpr;
    const W = Math.max(1, Math.round(cssW * dpr)), H = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    const mh = Math.ceil(H * 0.62);
    if (this.mirror.width !== W || this.mirror.height !== mh) { this.mirror.width = W; this.mirror.height = mh; }
  }

  /** World rectangle to show for the match camera on a W x H target. */
  computeView(m, W, H, shake) {
    const bv = baseView(this.cssW / this.cssH);
    const z = m.cam.z < 1.005 ? 1 : m.cam.z;
    const vw = bv.vw / z, vh = bv.vh / z;
    let cx = vw >= VW ? VW / 2 : clamp(m.cam.x, vw / 2, VW - vw / 2);
    const minCy = CAM_TOP + vh / 2, maxCy = VH - vh / 2;
    let cy = maxCy < minCy ? maxCy : clamp(m.cam.y, minCy, maxCy);
    if (shake > 0.2) { cx += R.uniform(-1, 1) * shake / z; cy += R.uniform(-1, 1) * shake / z; }
    return { S: W / vw, x0: cx - vw / 2, y0: cy - vh / 2, vw, vh, W, H, z };
  }

  screenToWorld(cssX, cssY) {
    const v = this.view;
    if (!v) return [cssX, cssY];
    const k = (v.W / this.cssW) / v.S;
    return [v.x0 + cssX * k, v.y0 + cssY * k];
  }

  worldToScreen(x, y) {
    const v = this.view;
    if (!v) return [x, y];
    const k = v.S / (v.W / this.cssW);
    return [(x - v.x0) * k, (y - v.y0) * k];
  }

  /** Render a match. blur=true draws it small and soft behind the menus. */
  render(m, t, blur) {
    const ctx = this.ctx, W = this.canvas.width, H = this.canvas.height;
    if (blur) {
      const sw = Math.max(80, Math.round(this.cssW / 3)), sh = Math.max(45, Math.round(this.cssH / 3));
      if (this.small.width !== sw || this.small.height !== sh) { this.small.width = sw; this.small.height = sh; }
      const v = this.computeView(m, sw, sh, 0);
      this.drawWorld(this.sctx, this.small, v, m, t, true);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.small, 0, 0, W, H);
      ctx.fillStyle = 'rgba(6,12,22,0.42)';
      ctx.fillRect(0, 0, W, H);
      this.view = null;
      return;
    }
    const shake = this.game.settings.get('shake', true) ? m.shake : 0;
    const v = this.computeView(m, W, H, shake);
    this.view = v;
    this.drawWorld(ctx, this.canvas, v, m, t, false);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (m.phase !== 'over') this.drawOffscreen(ctx, v, m, t);
  }

  drawWorld(ctx, canvas, v, m, t, lowres) {
    const q = m.quality, S = v.S;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    ctx.setTransform(S, 0, 0, S, -v.x0 * S, -v.y0 * S);
    m.background.draw(ctx, v, t, m.cam.x, m.wind, q);
    ctx.drawImage(m.terrain.canvas, 0, 0, VW, VH);
    if (v.x0 < 0 || v.x0 + v.vw > VW) {                    // beyond the invisible walls
      ctx.fillStyle = 'rgba(4,10,24,0.28)';
      if (v.x0 < 0) ctx.fillRect(v.x0 - 2, v.y0 - 2, -v.x0 + 2, v.vh + 4);
      if (v.x0 + v.vw > VW) ctx.fillRect(VW, v.y0 - 2, v.x0 + v.vw - VW + 2, v.vh + 4);
    }
    const cssPerWorld = S / (canvas.width / this.cssW);
    const plateScale = lowres ? 1 : clamp(10.5 / (12.5 * cssPerWorld), 1, 2.2);
    const textScale = lowres ? 1 : clamp(15 / (22 * cssPerWorld), 1, 2);
    for (const g of m.terrain.graves) drawGrave(ctx, g, plateScale);
    for (const c of m.crates) c.draw(ctx, t);
    ctx.globalAlpha = 1;
    for (const w of m.worms) w.draw(ctx, m, t, w === m.active && (m.phase === 'aim' || m.phase === 'cpu'));
    for (const d of m.deaths) d.draw(ctx);
    this.drawWater(ctx, canvas, v, m, q, lowres);
    for (const pl of m.planes) pl.draw(ctx);
    for (const pr of m.projectiles) pr.draw(ctx, t);
    const bloom = q.bloom;
    for (const p of m.particles) if (!bloom || !p.glow) p.draw(ctx);
    ctx.globalAlpha = 1;
    for (const f of m.fires) f.draw(ctx, m, t);
    for (const b of m.blasts) b.draw(ctx);
    ctx.globalAlpha = 1;
    if (m.muzzleFrames > 0 && m.active) {
      const [mx, my] = m.muzzlePos(m.active), k = m.muzzleFrames / 5;
      fillCircle(ctx, PAL.FIRE_CORE, mx, my, Math.max(2, 7 * k));
    }
    if (bloom) {
      ctx.globalCompositeOperation = 'lighter';
      for (const p of m.particles) if (p.glow) p.drawGlow(ctx);
      for (const b of m.blasts) b.drawGlow(ctx);
      for (const f of m.fires) f.drawGlow(ctx, m);
      for (const pr of m.projectiles) pr.drawGlow(ctx);
      if (m.muzzleFrames > 0 && m.active) {
        const [mx, my] = m.muzzlePos(m.active), k = m.muzzleFrames / 5;
        glowDot(ctx, mx, my, 16 * k + 4, PAL.FIRE_HI, 0.78 * k);
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }
    drawNamePlates(ctx, m, plateScale, t);
    ctx.globalAlpha = 1;
    if ((m.phase === 'aim' || m.phase === 'cpu') && m.active && m.active.alive && !lowres) this.drawAimHelpers(ctx, m, t, plateScale);
    ctx.globalAlpha = 1;
    for (const tx of m.texts) tx.draw(ctx, textScale);
    ctx.globalAlpha = 1;
  }

  drawWater(ctx, canvas, v, m, q, lowres) {
    const water = m.water, S = v.S;
    water.drawBody(ctx, v);
    if (q.reflections && !lowres) {
      const W = canvas.width, H = canvas.height;
      const wy = (water.level - v.y0) * S, band = 118 * S;
      if (wy > 2 && wy < H - 2) {
        const srcTop = Math.max(0, Math.floor(wy - band)), srcH = Math.min(Math.floor(wy) - srcTop, this.mirror.height);
        const depth = Math.min(band, H - wy);
        if (srcH > 4 && depth > 2) {
          const mc = this.mctx;
          mc.setTransform(1, 0, 0, -1, 0, srcH);
          mc.drawImage(canvas, 0, srcTop, W, srcH, 0, 0, W, srcH);
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          const strip = 8 * S, lim = Math.min(srcH, depth), wt = water.t;
          for (let i = 0; i * strip < lim; i++) {
            const sy = i * strip, sh = Math.min(strip, lim - sy);
            if (sh < 0.5) break;
            const wyW = water.level + i * 8;
            const off = (4.5 * Math.sin(wyW * 0.075 + wt * 2.6) + 2.5 * Math.sin(wyW * 0.19 - wt * 1.7)) * S;
            ctx.globalAlpha = (112 / 255) * (1 - (i * 8) / 118);
            ctx.drawImage(this.mirror, 0, sy, W, sh, off, wy + sy, W, sh);
          }
          ctx.globalAlpha = 1;
          ctx.setTransform(S, 0, 0, S, -v.x0 * S, -v.y0 * S);
        }
      }
    }
    water.drawSurface(ctx, v, m.terrain);
  }

  drawAimHelpers(ctx, m, t, sc) {
    const w = m.active, wp = m.weapon;
    const guide = m.settings.get('aim_guide', true);
    const rad = w.angle * Math.PI / 180;
    if (wp === 'bazooka' || wp === 'grenade' || wp === 'cluster' || wp === 'napalm' || wp === 'mine') {
      if (guide) {
        const { pts, end } = m.previewPoints(w);
        const n = pts.length / 2;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.1 * sc;
        for (let i = 0; i < n; i++) {
          const a = (225 / 255) * Math.pow(1 - i / Math.max(1, n), 1.3);
          if (a < 0.05) continue;
          ctx.globalAlpha = a;
          ctx.beginPath(); ctx.arc(pts[2 * i], pts[2 * i + 1], (i % 6 === 0 ? 3 : 2) * sc, 0, TAU); ctx.stroke();
        }
        if (end) {
          const col = end.kind === 'worm' ? 'rgb(255,236,120)' : 'rgb(255,96,72)';
          ctx.globalAlpha = 0.85;
          ctx.strokeStyle = col; ctx.lineWidth = 2 * Math.sqrt(sc);
          ctx.beginPath(); ctx.arc(end.x, end.y, 13, 0, TAU); ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(end.x - 20, end.y); ctx.lineTo(end.x - 11, end.y);
          ctx.moveTo(end.x + 20, end.y); ctx.lineTo(end.x + 11, end.y);
          ctx.moveTo(end.x, end.y - 16); ctx.lineTo(end.x, end.y - 4);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      this.drawCrosshair(ctx, w, rad, t, sc);
    } else if (wp === 'airstrike') {
      const tx = m.airX, gy = Math.min(m.terrain.heightAt(tx), m.water.level);
      ctx.strokeStyle = 'rgb(255,120,90)'; ctx.lineWidth = 1;
      for (let i = 0, yy = 46; yy < gy; i++, yy += 20) {
        ctx.globalAlpha = Math.max(0.1, (150 - i * 8) / 255);
        ctx.beginPath(); ctx.arc(tx, yy, 4, 0, TAU); ctx.stroke();
      }
      const pulse = 0.75 + 0.25 * Math.sin(t * 6);
      ctx.globalAlpha = 0.86 * pulse;
      ctx.strokeStyle = 'rgb(255,96,72)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(tx, gy - 2, 16, 0, TAU); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(tx - 24, gy - 2); ctx.lineTo(tx + 24, gy - 2); ctx.moveTo(tx, gy - 24); ctx.lineTo(tx, gy + 18); ctx.stroke();
      // bomb footprint
      ctx.globalAlpha = 0.18 * pulse;
      ctx.fillStyle = 'rgb(255,96,72)';
      ctx.fillRect(tx - 92, gy - 6, 184, 8);
      ctx.globalAlpha = 1;
    } else if (wp === 'shotgun') {
      const [mx, my] = m.muzzlePos(w);
      ctx.strokeStyle = 'rgb(255,236,160)'; ctx.lineWidth = 1; ctx.globalAlpha = 0.85;
      ctx.beginPath();
      for (const spread of [-8, -4, 0, 4, 8]) {
        const a2 = rad + spread * Math.PI / 180;
        ctx.moveTo(mx, my); ctx.lineTo(mx + Math.cos(a2) * 96 * w.facing, my - Math.sin(a2) * 96);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
      this.drawCrosshair(ctx, w, rad, t, sc);
    } else if (wp === 'chop') {
      const x = w.x + w.facing * 34;
      ctx.globalAlpha = 0.6; ctx.strokeStyle = 'rgb(255,244,190)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, w.y, 22, 0, TAU); ctx.stroke();
      ctx.beginPath();
      for (const d of [-1, 1]) { ctx.moveTo(w.x + w.facing * 16, w.y + d * 12); ctx.lineTo(w.x + w.facing * 44, w.y + d * 12); }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  drawCrosshair(ctx, w, rad, t, sc = 1) {
    const k = Math.sqrt(sc), d = 52 * k, cx = w.x + Math.cos(rad) * d * w.facing, cy = w.y - 8 - Math.sin(rad) * d;
    const r = 6.5 * k, a = 4 * k, b = 10 * k;
    ctx.globalAlpha = 0.95;
    ctx.lineWidth = 3.4 * k; ctx.strokeStyle = 'rgba(20,10,10,0.55)';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.stroke();
    ctx.lineWidth = 1.9 * k; ctx.strokeStyle = 'rgb(255,70,60)';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU);
    ctx.moveTo(cx - b, cy); ctx.lineTo(cx - a, cy); ctx.moveTo(cx + a, cy); ctx.lineTo(cx + b, cy);
    ctx.moveTo(cx, cy - b); ctx.lineTo(cx, cy - a); ctx.moveTo(cx, cy + a); ctx.lineTo(cx, cy + b);
    ctx.stroke();
    // power pips behind the crosshair
    const pw = clamp(w.power / 25, 0, 1), n = 8;
    for (let i = 0; i < n; i++) {
      const f = (i + 1) / n;
      if (f > pw + 0.001) break;
      const pd = (20 + i * 4) * k, px = w.x + Math.cos(rad) * pd * w.facing, py = w.y - 8 - Math.sin(rad) * pd;
      ctx.globalAlpha = 0.85;
      fillCircle(ctx, mixc([255, 214, 96], [255, 80, 60], f), px, py, (1.3 + f * 1.5) * k);
    }
    ctx.globalAlpha = 1;
  }

  /** Little tags at the screen edge for worms (and high shells) out of view. */
  drawOffscreen(ctx, v, m, t) {
    const dpr = v.W / this.cssW, ins = this.game.ui ? this.game.ui.insets : { top: 70, bottom: 80 };
    const top = (ins.top + 8) * dpr, bottom = v.H - (ins.bottom + 8) * dpr;
    const k = v.S;
    for (const w of m.worms) {
      if (!w.alive || w === m.active) continue;
      let sx = (w.x - v.x0) * k, sy = (w.y - v.y0) * k;
      if (sx > 10 * dpr && sx < v.W - 10 * dpr && sy > top && sy < bottom) continue;
      sx = clamp(sx, 22 * dpr, v.W - 22 * dpr);
      sy = clamp(sy, top + 14 * dpr, Math.max(top + 14 * dpr, bottom - 14 * dpr));
      const s = 28 * dpr;
      ctx.globalAlpha = 0.9;
      roundRectPath(ctx, sx - s / 2, sy - s / 2, s, s, 9 * dpr);
      ctx.fillStyle = 'rgb(8,12,20)'; ctx.fill();
      ctx.lineWidth = 2 * dpr; ctx.strokeStyle = colStr(w.team.light); ctx.stroke();
      ctx.globalAlpha = 1;
      fillCircle(ctx, w.team.color, sx, sy - 1 * dpr, 6 * dpr);
      const hp = clamp(w.health, 0, 100) / 100;
      ctx.fillStyle = 'rgb(30,30,36)'; ctx.fillRect(sx - 10 * dpr, sy + 8 * dpr, 20 * dpr, 3 * dpr);
      ctx.fillStyle = hp < 0.35 ? 'rgb(226,62,52)' : 'rgb(120,236,120)';
      ctx.fillRect(sx - 10 * dpr, sy + 8 * dpr, 20 * dpr * hp, 3 * dpr);
    }
    for (const p of m.projectiles) {
      if (p.y >= v.y0 || p.kind === 'pellet') continue;
      const sx = clamp((p.x - v.x0) * k, 16 * dpr, v.W - 16 * dpr), sy = top + 4 * dpr;
      ctx.globalAlpha = 0.6 + 0.4 * Math.sin(t * 10);
      poly(ctx, 'rgb(255,214,96)', [[sx, sy], [sx - 8 * dpr, sy + 12 * dpr], [sx + 8 * dpr, sy + 12 * dpr]]);
      ctx.globalAlpha = 1;
    }
  }
}
