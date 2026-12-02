'use strict';
/* ============================================================================
   main.js — the game shell: state machine, fixed-step loop, keyboard /
   mouse / touch input, screen sizing (incl. portrait phones), fullscreen.
   ============================================================================ */

const HELD_KEYS = {
  left: ['KeyA'], right: ['KeyD'],
  aimLeft: ['ArrowLeft'], aimRight: ['ArrowRight'], powerUp: ['ArrowUp'], powerDown: ['ArrowDown'],
};
const ACTION_KEYS = {
  Space: 'fire', KeyW: 'jump', Enter: 'jump', KeyQ: 'turn', KeyS: 'skip', KeyF: 'fart', KeyX: 'mines', KeyE: 'cycle', Tab: 'cycle',
  Digit1: 'weapon:bazooka', Digit2: 'weapon:grenade', Digit3: 'weapon:shotgun', Digit4: 'weapon:airstrike',
  Digit5: 'weapon:cluster', Digit6: 'weapon:napalm', Digit7: 'weapon:mine', Digit8: 'weapon:chop',
};

class Game {
  constructor() {
    this.settings = new Settings();
    this.audio = new AudioSys(this.settings);
    this.app = $('#app');
    this.canvas = $('#game');
    this.renderer = new Renderer(this.canvas, this);
    this.state = 'title';
    this.paused = false;
    this.returnTo = 'title';
    this.match = null;
    this.demo = null;
    this.demoTimer = 0;
    this.victoryDelay = 0;
    this.keys = new Set();
    this.hold = { left: false, right: false };
    this.time = 0;
    this.acc = 0;
    this.last = performance.now();
    this.fps = 60; this.frameMs = 0; this._fpsN = 0; this._fpsT = 0;
    this.aspect = 16 / 9;
    this.rotated = false;
    this.sawTouch = false;
    this.hintShown = false;
    this.ui = null;
    this.resize();
    this.ui = new UI(this);
    this.resize();
    this.bindInput();
    this.newDemo();
    this.goTitle();
    requestAnimationFrame((t) => this.frame(t));
  }

  // ---------------------------------------------------------------- layout --
  useTouchLayout() {
    const mode = this.settings.get('touch_controls', 'auto');
    return mode === 'on' || (mode === 'auto' && (PREFERS_TOUCH || this.sawTouch));
  }

  resize() {
    const vv = window.visualViewport;
    const iw = Math.round(window.innerWidth), ih = Math.round(vv && PREFERS_TOUCH ? vv.height : window.innerHeight);
    const touch = this.useTouchLayout();
    // a phone held upright (or with rotation locked) gets the game turned sideways
    const rot = touch && ih > iw * 1.08;
    this.rotated = rot;
    const cssW = rot ? ih : iw, cssH = rot ? iw : ih;
    this.cssW = cssW; this.cssH = cssH;
    this.aspect = cssW / cssH;
    const st = this.app.style;
    st.width = cssW + 'px';
    st.height = cssH + 'px';
    st.transform = rot ? 'translateX(' + iw + 'px) rotate(90deg)' : '';
    st.fontSize = clamp(cssH / 720 * 16, 11, 22).toFixed(2) + 'px';
    document.body.classList.toggle('rotated', rot);
    if (rot && this.ui && !this.rotateHinted) { this.rotateHinted = true; setTimeout(() => this.ui.toast('↻  Turn your phone sideways to play', 4000), 400); }
    document.body.classList.toggle('touch', touch);
    document.body.classList.toggle('short', cssH < 540);
    document.body.classList.toggle('narrow', cssW < 760);
    const dpr = Math.min(window.devicePixelRatio || 1, this.settings.q.dpr);
    this.renderer.resize(cssW, cssH, dpr);
    if (this.ui) {
      if (this.ui.touch !== touch) { this.ui.touch = touch; this.ui.refreshBadges(); }
      requestAnimationFrame(() => this.ui.layout());
    }
  }

  /** Pointer position in game (app) coordinates, undoing the portrait rotation. */
  toLocal(e) {
    if (this.rotated) return [e.clientY, window.innerWidth - e.clientX];
    return [e.clientX, e.clientY];
  }

  isFullscreen() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }

  toggleFullscreen() {
    const de = document.documentElement;
    try {
      if (this.isFullscreen()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else {
        const req = de.requestFullscreen || de.webkitRequestFullscreen;
        const p = req && req.call(de, { navigationUI: 'hide' });
        if (p && p.then) p.then(() => { try { screen.orientation.lock('landscape').catch(() => {}); } catch (e) { /* not supported */ } }).catch(() => {});
      }
    } catch (e) { /* fullscreen not allowed here */ }
    setTimeout(() => { if (this.ui && this.ui.active) this.ui.active.refresh(); }, 300);
  }

  haptic(ms) {
    if (this.settings.get('vibrate', true) && navigator.vibrate && this.sawTouch) {
      try { navigator.vibrate(ms); } catch (e) { /* ignore */ }
    }
  }

  applyQuality() {
    const q = this.settings.q;
    for (const m of [this.match, this.demo]) {
      if (!m) continue;
      m.quality = q;
      m.terrain.detail = q.detail;
      m.terrain.rebuild();
      m.background = new Background(m.seed, q);
    }
    this.resize();
  }

  // ---------------------------------------------------------------- states --
  newDemo() {
    this.demo = new Match(this, { mode: 'cpu', worms_per_team: 3, map: R.pick(MAP_STYLES), sudden_death: true, turn_seconds: 30 }, { demo: true, tres: 1 });
  }

  goTitle() {
    this.state = 'title';
    this.paused = false;
    this.match = null;
    if (!this.demo) this.newDemo();
    this.ui.show('title');
    this.audio.setDuck(1);
  }
  goSetup() { this.state = 'setup'; this.paused = false; this.match = null; this.ui.show('setup'); this.audio.setDuck(1); }
  // Options and the manual open over a paused battle, or as their own screens from the title.
  goOptions() { if (!(this.match && this.paused)) this.state = 'options'; this.ui.show('options'); }
  goHelp() { if (!(this.match && this.paused)) this.state = 'help'; this.ui.show('help'); }
  back() {
    if (this.match && this.paused) { this.ui.show('pause'); return; }
    this.goTitle();
  }

  startMatch() {
    const setup = {};
    for (const k of ['mode', 'difficulty', 'worms_per_team', 'team_a', 'team_b', 'map', 'sudden_death', 'turn_seconds']) setup[k] = this.settings.get(k);
    const q = this.settings.q;
    const bv = baseView(this.aspect);
    const sharp = (this.cssW / bv.vw) * this.renderer.dpr;
    const tres = q === QUALITY.high && sharp >= 1.6 ? 2 : 1;
    this.match = new Match(this, setup, { tres });
    this.state = 'match';
    this.paused = false;
    this.victoryDelay = 0;
    this.ui.show(null);
    this.ui.onMatchStart(this.match);
    this.audio.setDuck(0.5);
    this.keys.clear();
    this.hold.left = this.hold.right = false;
    if (this.useTouchLayout() && !this.isFullscreen() && this.settings.get('touch_controls') !== 'off') {
      const de = document.documentElement;
      if ((de.requestFullscreen || de.webkitRequestFullscreen) && !this.triedFs) { this.triedFs = true; this.toggleFullscreen(); }
    }
  }

  togglePause() {
    if (this.state !== 'match' || !this.match) return;
    this.paused = !this.paused;
    if (this.paused) { this.ui.show('pause'); this.keys.clear(); this.hold.left = this.hold.right = false; }
    else this.ui.show(null);
  }

  showVictory() {
    this.state = 'victory';
    this.ui.fillVictory(this.match);
    this.ui.show('victory');
    this.audio.setDuck(1);
  }

  toggleZoom() {
    const m = this.match;
    if (!m) return;
    m.userZoom = m.userZoom > 1.05 ? 1 : 1.8;
    m.camOff = [0, 0];
    this.audio.play('click', 0.3);
  }

  /** Battle actions from keys, the touch pad, the weapon tray and the sheet. */
  matchAction(a) {
    const m = this.match;
    if (!m || this.state !== 'match' || this.paused || !m.isHumanTurn()) return;
    m.action(a);
  }

  // ----------------------------------------------------------------- input --
  bindInput() {
    const unlock = () => { this.audio.unlock(); this.audio.startMusic(); };
    ['pointerup', 'keydown', 'touchend', 'click'].forEach((ev) => window.addEventListener(ev, unlock, { capture: true, passive: true }));
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.hold.left = this.hold.right = false; });
    window.addEventListener('resize', () => this.resize());
    if (window.visualViewport) window.visualViewport.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 250));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.audio.suspend();
        if (this.state === 'match' && !this.paused) this.togglePause();
      } else this.audio.resume();
    });
    document.addEventListener('fullscreenchange', () => this.resize());
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' && !this.sawTouch) { this.sawTouch = true; this.resize(); }
    }, { capture: true });
    // battlefield pointer handling
    const c = this.canvas;
    this.touches = new Map();
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    c.addEventListener('pointermove', (e) => this.onPointerMove(e));
    c.addEventListener('pointerup', (e) => this.onPointerUp(e));
    c.addEventListener('pointercancel', (e) => this.onPointerUp(e));
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const m = this.match;
      if (!m || this.state !== 'match' || this.paused || !m.isHumanTurn()) return;
      if (e.ctrlKey || e.shiftKey) { m.userZoom = clamp(m.userZoom * (e.deltaY < 0 ? 1.1 : 0.9), 1, 2.6); if (m.userZoom < 1.04) m.userZoom = 1; }
      else m.aimNudge(0, e.deltaY < 0 ? 0.9 : -0.9);
    }, { passive: false });
  }

  onKeyDown(e) {
    const code = e.code;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(code)) e.preventDefault();
    if (code === 'F1') { e.preventDefault(); if (this.state === 'match' && !this.paused) { this.togglePause(); this.goHelp(); } else if (this.state !== 'match') this.goHelp(); return; }
    if (code === 'F11') return;                        // browser fullscreen
    if (this.ui.sheetOpen && code === 'Escape') { this.ui.closeSheet(); return; }
    // ---- in battle
    if (this.state === 'match' && this.match && !this.paused) {
      if (code === 'Escape' || code === 'KeyP') { this.togglePause(); return; }
      const m = this.match;
      if (code === 'KeyZ') { this.toggleZoom(); return; }
      if (code === 'Equal' || code === 'NumpadAdd') { m.userZoom = clamp(m.userZoom + 0.2, 1, 2.6); return; }
      if (code === 'Minus' || code === 'NumpadSubtract') { m.userZoom = clamp(m.userZoom - 0.2, 1, 2.6); if (m.userZoom < 1.05) m.userZoom = 1; return; }
      this.keys.add(code);
      if (e.repeat) return;
      let a = ACTION_KEYS[code];
      if (a === 'cycle' && e.shiftKey) a = 'cycle-';
      if (a) this.matchAction(a);
      return;
    }
    // ---- victory shortcuts
    if (this.state === 'victory') {
      if (code === 'KeyR') { this.startMatch(); return; }
      if (code === 'KeyN') { this.goSetup(); return; }
      if (code === 'KeyM' || code === 'Escape') { this.goTitle(); return; }
    }
    // ---- menus
    if (code === 'Escape') {
      if (this.match && this.paused) {
        if (this.ui.active === this.ui.menus.pause) this.togglePause(); else this.back();
        return;
      }
      if (this.state === 'setup' || this.state === 'options' || this.state === 'help') { this.back(); return; }
      return;
    }
    if (this.ui.active && this.ui.active.key(code)) return;
  }

  onPointerDown(e) {
    const m = this.match;
    if (!m || this.state !== 'match' || this.paused) return;
    const [x, y] = this.toLocal(e);
    if (e.pointerType === 'mouse') {
      if (!m.isHumanTurn()) return;
      const [wx, wy] = this.renderer.screenToWorld(x, y);
      if (e.button === 0) { m.aimAt(wx, wy); m.action('fire'); }
      else if (e.button === 2) m.action('turn');
      return;
    }
    e.preventDefault();
    try { this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    this.touches.set(e.pointerId, [x, y]);
    if (this.touches.size === 1) {
      this.aimingId = e.pointerId;
      if (m.isHumanTurn()) { const [wx, wy] = this.renderer.screenToWorld(x, y); m.aimAt(wx, wy); }
    } else if (this.touches.size === 2) {
      this.aimingId = null;
      const pts = Array.from(this.touches.values());
      this.pinch = { d0: Math.max(10, hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1])), z0: m.userZoom, mid: [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2] };
    }
  }

  onPointerMove(e) {
    const m = this.match;
    if (!m || this.state !== 'match' || this.paused) return;
    const [x, y] = this.toLocal(e);
    if (e.pointerType === 'mouse') {
      if (m.isHumanTurn() && m.phase === 'aim') { const [wx, wy] = this.renderer.screenToWorld(x, y); m.aimAt(wx, wy); }
      return;
    }
    if (!this.touches.has(e.pointerId)) return;
    this.touches.set(e.pointerId, [x, y]);
    if (this.touches.size >= 2 && this.pinch) {
      const pts = Array.from(this.touches.values()).slice(0, 2);
      const d = hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]);
      m.userZoom = clamp(this.pinch.z0 * d / this.pinch.d0, 1, 2.6);
      if (m.userZoom < 1.04) m.userZoom = 1;
      const mid = [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2];
      const v = this.renderer.view;
      if (v && m.userZoom > 1) {
        const k = (v.W / this.cssW) / v.S;
        m.camOff[0] = clamp(m.camOff[0] - (mid[0] - this.pinch.mid[0]) * k, -VW, VW);
        m.camOff[1] = clamp(m.camOff[1] - (mid[1] - this.pinch.mid[1]) * k, -VH, VH);
      }
      this.pinch.mid = mid;
    } else if (e.pointerId === this.aimingId && m.isHumanTurn()) {
      const [wx, wy] = this.renderer.screenToWorld(x, y);
      m.aimAt(wx, wy);
    }
  }

  onPointerUp(e) {
    if (e.pointerType === 'mouse') return;
    this.touches.delete(e.pointerId);
    if (this.touches.size < 2) this.pinch = null;
    if (e.pointerId === this.aimingId) this.aimingId = null;
  }

  buildInput() {
    const k = this.keys, h = this.hold;
    const any = (codes) => codes.some((c) => k.has(c));
    return {
      left: any(HELD_KEYS.left) || h.left,
      right: any(HELD_KEYS.right) || h.right,
      aimLeft: any(HELD_KEYS.aimLeft), aimRight: any(HELD_KEYS.aimRight),
      powerUp: any(HELD_KEYS.powerUp), powerDown: any(HELD_KEYS.powerDown),
      frozen: this.ui.sheetOpen,
    };
  }

  // ------------------------------------------------------------------ loop --
  frame(now) {
    requestAnimationFrame((t) => this.frame(t));
    let dt = now - this.last;
    this.last = now;
    if (dt > 250) dt = 250;
    if (dt < 0) dt = 0;
    this.acc += dt;
    let steps = 0;
    const t0 = performance.now();
    while (this.acc >= STEP_MS * 0.96 && steps < 4) { this.update(); this.acc -= STEP_MS; steps++; }
    if (steps >= 4) this.acc = 0;
    this.render();
    const ms = performance.now() - t0;
    this.frameMs = this.frameMs * 0.9 + ms * 0.1;
    this._fpsN++; this._fpsT += dt;
    if (this._fpsT >= 500) { this.fps = this._fpsN * 1000 / this._fpsT; this._fpsN = 0; this._fpsT = 0; }
  }

  update() {
    this.time += 1 / FPS;
    const m = this.match;
    if (m && (this.state === 'match' || this.state === 'victory')) {
      if (!this.paused) {
        const human = m.isHumanTurn() && m.phase === 'aim';
        m.update(human ? this.buildInput() : null);
        if (human && !this.hintShown && m.phase === 'aim' && m.banner.timer <= 0) {
          this.hintShown = true;
          this.ui.toast(this.ui.touch ? 'Drag on the battlefield to aim · tap FIRE to shoot' : 'Aim with the mouse · click or SPACE to fire · 1-8 picks a weapon', 7000, true);
        }
        if (m.phase === 'over' && this.state === 'match' && ++this.victoryDelay > 75) this.showVictory();
      }
    } else if (this.demo) {
      if (this.demo.phase === 'over') { if (++this.demoTimer > 170) { this.demoTimer = 0; this.newDemo(); } }
      else this.demoTimer = 0;
      this.demo.update(null);
    }
  }

  render() {
    const m = this.match;
    if (m && (this.state === 'match' || this.state === 'victory')) this.renderer.render(m, this.time, false);
    else if (this.demo) this.renderer.render(this.demo, this.time, true);
    this.ui.frame(this.time);
  }
}

// ------------------------------------------------------------------- boot ---
window.addEventListener('DOMContentLoaded', () => {
  try {
    window.game = new Game();
  } catch (err) {
    const box = document.getElementById('boot-error');
    if (box) { box.textContent = 'Sorry - the game could not start: ' + err.message; box.hidden = false; }
    throw err;
  }
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && location.hostname !== '') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
});
