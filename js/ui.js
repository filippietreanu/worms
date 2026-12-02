'use strict';
/* ============================================================================
   ui.js — everything drawn with HTML: menus, the battle HUD, the touch
   controls, the weapon picker, banners, messages and screen effects.
   ============================================================================ */

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
// write-through caches so per-frame HUD updates only touch the DOM on change
function setTxt(e, s) { if (e._t !== s) { e._t = s; e.textContent = s; } }
function setSty(e, p, v) { const k = '_s_' + p; if (e[k] !== v) { e[k] = v; e.style[p] = v; } }
function setVar(e, p, v) { const k = '_v_' + p; if (e[k] !== v) { e[k] = v; e.style.setProperty(p, v); } }
function setCls(e, c, on) { on = !!on; const k = '_c_' + c; if (e[k] !== on) { e[k] = on; e.classList.toggle(c, on); } }

// ======================================================================= menu ===
class Menu {
  constructor(ui, root, rows) {
    this.ui = ui; this.g = ui.g; this.root = root; this.rows = rows; this.i = 0;
    this.build();
  }

  build() {
    this.root.innerHTML = '';
    this.items = this.rows.map((row, idx) => {
      const r = el('div', 'row ' + row.kind);
      r.setAttribute('role', 'button');
      r.appendChild(el('span', 'label', row.label));
      if (row.kind === 'action') {
        r.appendChild(el('span', 'enter', row.badge || ''));
      } else {
        const v = el('span', 'val');
        v.appendChild(el('span', 'arr arr-l', '‹'));
        if (row.kind === 'vol') { const bar = el('span', 'vbar'); bar.appendChild(el('i')); v.appendChild(bar); }
        v.appendChild(el('span', 'txt'));
        v.appendChild(el('span', 'arr arr-r', '›'));
        r.appendChild(v);
      }
      r.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && this.i !== idx) this.select(idx); });
      r.addEventListener('click', (e) => {
        if (this.i !== idx) this.select(idx, true);
        if (e.target.closest('.arr-l')) this.adjust(-1);
        else if (e.target.closest('.arr-r')) this.adjust(1);
        else this.activate();
      });
      this.root.appendChild(r);
      return r;
    });
    this.refresh();
  }

  isHidden(idx) { const r = this.rows[idx]; return !!(r.hidden && r.hidden()); }

  select(idx, silent) {
    this.i = idx;
    if (!silent) this.g.audio.play('swoosh', 0.22);
    this.refresh();
  }

  move(d) {
    const n = this.rows.length;
    let j = this.i;
    for (let k = 0; k < n; k++) { j = (j + d + n) % n; if (!this.isHidden(j)) break; }
    if (j !== this.i) this.select(j);
  }

  valueText(row) {
    const v = this.g.settings.get(row.key);
    if (row.kind === 'bool') return v ? 'ON' : 'OFF';
    if (row.kind === 'choice') { const o = row.options.find((p) => p[0] === v); return o ? o[1] : String(v).toUpperCase(); }
    if (row.kind === 'vol') return Math.round(clamp(+v, 0, 1) * 100) + '%';
    return String(v) + (row.unit || '');
  }

  adjust(dir) {
    const row = this.rows[this.i];
    if (row.kind === 'action' || !row.key) return;
    const s = this.g.settings, v = s.get(row.key);
    let nv;
    if (row.kind === 'bool') nv = !v;
    else if (row.kind === 'choice') {
      const vals = row.options.map((o) => o[0]);
      const idx = Math.max(0, vals.indexOf(v));
      nv = vals[(idx + dir + vals.length) % vals.length];
    } else if (row.kind === 'vol') nv = clamp(Math.round((+v + dir * 0.1) * 10) / 10, 0, 1);
    else nv = clamp((v | 0) + dir * (row.step || 1), row.lo, row.hi);
    s.set(row.key, nv);
    this.g.audio.play('click', 0.4);
    if (row.apply) row.apply(nv);
    this.refresh();
  }

  activate() {
    const row = this.rows[this.i];
    if (row.kind === 'action') { this.g.audio.play('swoosh', 0.45); row.action(); return; }
    this.adjust(1);
  }

  key(code) {
    if (code === 'ArrowUp' || code === 'KeyW') this.move(-1);
    else if (code === 'ArrowDown' || code === 'KeyS') this.move(1);
    else if (code === 'ArrowLeft' || code === 'KeyA') this.adjust(-1);
    else if (code === 'ArrowRight' || code === 'KeyD') this.adjust(1);
    else if (code === 'Enter' || code === 'NumpadEnter' || code === 'Space') this.activate();
    else return false;
    return true;
  }

  refresh() {
    if (this.isHidden(this.i)) this.move(1);
    this.items.forEach((r, idx) => {
      const row = this.rows[idx];
      setCls(r, 'hidden', this.isHidden(idx));
      setCls(r, 'sel', idx === this.i);
      if (row.labelFn) setTxt(r.firstChild, row.labelFn());
      if (row.kind !== 'action') {
        const txt = r.querySelector('.txt');
        setTxt(txt, this.valueText(row));
        if (row.colorFn) setSty(txt, 'color', row.colorFn());
        if (row.kind === 'vol') setSty(r.querySelector('.vbar i'), 'width', Math.round(clamp(+this.g.settings.get(row.key), 0, 1) * 100) + '%');
      }
    });
  }
}

// ========================================================================= UI ===
class UI {
  constructor(game) {
    this.g = game;
    this.touch = false;
    this.insets = { top: 70, bottom: 80 };
    this.sheetOpen = false;
    this.menus = {};
    this.active = null;
    this.screens = {
      title: $('#scr-title'), setup: $('#scr-setup'), options: $('#scr-options'),
      help: $('#scr-help'), pause: $('#scr-pause'), victory: $('#scr-victory'),
    };
    this.hud = $('#hud');
    this.buildMenus();
    this.buildHud();
    this.bindButtons();
  }

  // ------------------------------------------------------------------ menus --
  buildMenus() {
    const g = this.g;
    const de = document.documentElement;
    const fsOK = !!(de.requestFullscreen || de.webkitRequestFullscreen);
    const fsRow = { label: 'FULLSCREEN', kind: 'action', action: () => g.toggleFullscreen(), labelFn: () => (g.isFullscreen() ? 'EXIT FULLSCREEN' : 'FULLSCREEN') };
    const choice = (vals, labels) => vals.map((v, i) => [v, labels ? labels[i] : String(v).toUpperCase()]);
    this.menus.title = new Menu(this, $('#menu-title'), [
      { label: 'PLAY A BATTLE', kind: 'action', action: () => g.goSetup() },
      { label: 'QUICK MATCH', kind: 'action', action: () => g.startMatch() },
      { label: 'OPTIONS', kind: 'action', action: () => g.goOptions() },
      { label: 'HOW TO PLAY', kind: 'action', action: () => g.goHelp() },
    ].concat(fsOK ? [fsRow] : []));
    this.menus.setup = new Menu(this, $('#menu-setup'), [
      { label: 'BATTLE MODE', kind: 'choice', key: 'mode', options: choice(['pve', 'pvp', 'cpu'], ['PLAYER vs CPU', '2 PLAYERS', 'CPU vs CPU']) },
      { label: 'CPU SKILL', kind: 'choice', key: 'difficulty', options: choice(['easy', 'normal', 'hard'], ['GREENHORN', 'SOLDIER', 'VETERAN']), hidden: () => g.settings.get('mode') === 'pvp' },
      { label: 'WORMS PER TEAM', kind: 'int', key: 'worms_per_team', lo: 1, hi: 4, step: 1 },
      { label: 'TEAM 1', kind: 'choice', key: 'team_a', options: TEAM_PRESETS.map((p, i) => [i, p[0]]), colorFn: () => rgb(mixc(TEAM_PRESETS[g.settings.get('team_a')][1], [255, 255, 255], 0.35)) },
      { label: 'TEAM 2', kind: 'choice', key: 'team_b', options: TEAM_PRESETS.map((p, i) => [i, p[0]]), colorFn: () => rgb(mixc(TEAM_PRESETS[g.settings.get('team_b')][1], [255, 255, 255], 0.35)) },
      { label: 'BATTLE MAP', kind: 'choice', key: 'map', options: choice(['random'].concat(MAP_STYLES), ['SURPRISE'].concat(MAP_STYLES.map((m) => m.toUpperCase()))) },
      { label: 'SUDDEN DEATH', kind: 'bool', key: 'sudden_death' },
      { label: 'TURN SECONDS', kind: 'choice', key: 'turn_seconds', options: choice([15, 20, 30, 45, 60], ['15 · BLITZ', '20 · FAST', '30 · CLASSIC', '45 · CHILL', '60 · RELAXED']) },
      { label: 'START BATTLE', kind: 'action', action: () => g.startMatch() },
      { label: 'BACK', kind: 'action', action: () => g.back() },
    ]);
    this.menus.options = new Menu(this, $('#menu-options'), [
      { label: 'MUSIC VOLUME', kind: 'vol', key: 'music', apply: () => g.audio.applyVolumes() },
      { label: 'SOUND EFFECTS', kind: 'vol', key: 'sfx', apply: () => { g.audio.applyVolumes(); g.audio.play('bounce', 0.8); } },
      { label: 'GRAPHICS QUALITY', kind: 'choice', key: 'quality', options: choice(QUALITY_LEVELS), apply: () => g.applyQuality() },
      { label: 'CINEMATIC CAMERA', kind: 'bool', key: 'zoom' },
      { label: 'AIM GUIDE (dotted line)', kind: 'bool', key: 'aim_guide' },
      { label: 'SCREEN SHAKE', kind: 'bool', key: 'shake' },
      { label: 'TOUCH CONTROLS', kind: 'choice', key: 'touch_controls', options: choice(['auto', 'on', 'off']), apply: () => g.resize() },
      { label: 'VIBRATION', kind: 'bool', key: 'vibrate', hidden: () => !navigator.vibrate },
      { label: 'FPS COUNTER', kind: 'bool', key: 'show_fps' },
      { label: 'BACK', kind: 'action', action: () => g.back() },
    ]);
    this.menus.help = new Menu(this, $('#menu-help'), [{ label: 'BACK', kind: 'action', action: () => g.back() }]);
    this.menus.pause = new Menu(this, $('#menu-pause'), [
      { label: 'RESUME BATTLE', kind: 'action', action: () => g.togglePause() },
      { label: 'HOW TO PLAY', kind: 'action', action: () => g.goHelp() },
      { label: 'OPTIONS', kind: 'action', action: () => g.goOptions() },
      { label: 'RESTART BATTLE', kind: 'action', action: () => g.startMatch() },
      { label: 'QUIT TO MENU', kind: 'action', action: () => g.goTitle() },
    ].concat(fsOK ? [fsRow] : []));
    this.menus.victory = new Menu(this, $('#menu-victory'), [
      { label: 'REMATCH', kind: 'action', action: () => g.startMatch() },
      { label: 'NEW BATTLE SETUP', kind: 'action', action: () => g.goSetup() },
      { label: 'MAIN MENU', kind: 'action', action: () => g.goTitle() },
    ]);
  }

  show(name) {
    for (const k in this.screens) setCls(this.screens[k], 'on', k === name);
    this.active = name ? this.menus[name] : null;
    if (this.active) {
      if (this.active.isHidden(this.active.i)) this.active.i = 0;
      this.active.refresh();
    }
    this.closeSheet();
  }

  refreshBadges() {
    // keyboard hints only make sense with a keyboard
    for (const k in this.menus) {
      this.menus[k].items.forEach((r, idx) => {
        const row = this.menus[k].rows[idx];
        if (row.kind === 'action') setTxt(r.querySelector('.enter'), this.touch ? '' : 'ENTER');
      });
    }
  }

  // -------------------------------------------------------------------- hud --
  buildHud() {
    this.timerFill = $('#timerfill');
    this.clock = $('#clock'); this.clockNum = $('#clock-num'); this.clockArc = $('#clock-arc');
    this.windFill = $('#wind-fill'); this.windVal = $('#wind-val');
    this.rosters = [$('#roster-a'), $('#roster-b')];
    this.banner = $('#banner'); this.bannerTitle = $('#banner-title'); this.bannerSub = $('#banner-sub');
    this.msgs = $('#msgs');
    this.cpuThink = $('#cpu-think');
    this.whoAvatar = $('#who-avatar'); this.whoTeam = $('#who-team'); this.whoWorm = $('#who-worm');
    this.whoHp = $('#who-hp'); this.whoHpNum = $('#who-hpnum');
    this.roundLine = $('#round-line'); this.keysLine = $('#keys-line');
    this.weaponHint = $('#weapon-hint');
    this.needle = $('#dial-needle'); this.angleNum = $('#angle-num');
    this.powerFill = $('#power-fill'); this.powerLbl = $('#power-lbl');
    this.tcAim = $('#tc-aim'); this.tbWeaponImg = $('#tb-weapon-img'); this.tbWeaponAmmo = $('#tb-weapon-ammo');
    this.touchEl = $('#touch');
    this.red = $('#redfx'); this.flashEl = $('#flashfx');
    this.fpsEl = $('#fps');
    this.toastEl = $('#toast');
    // weapon tray (desktop) and weapon sheet (touch)
    const tray = $('#tray'), grid = $('#sheet-grid');
    this.trayBtns = {}; this.cards = {};
    WEAPON_ORDER.forEach((k, i) => {
      const b = el('button', 'wbtn');
      b.title = WEAPONS[k].label + ' (' + (i + 1) + ')';
      b.style.backgroundImage = 'url(' + weaponIconURL(k) + ')';
      b.appendChild(el('span', 'num', String(i + 1)));
      b.appendChild(el('span', 'ammo'));
      b.addEventListener('click', () => this.g.matchAction('weapon:' + k));
      tray.appendChild(b);
      this.trayBtns[k] = b;
      const c = el('button', 'wcard');
      const img = el('img'); img.src = weaponIconURL(k); img.alt = '';
      c.appendChild(img);
      c.appendChild(el('span', 'nm', WEAPONS[k].label));
      c.appendChild(el('span', 'am'));
      c.addEventListener('click', () => { this.g.matchAction('weapon:' + k); this.closeSheet(); });
      grid.appendChild(c);
      this.cards[k] = c;
    });
  }

  bindButtons() {
    const g = this.g;
    const press = (sel, fn) => {
      const b = $(sel);
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); fn(e); });
      b.addEventListener('click', (e) => e.preventDefault());
    };
    const hold = (sel, key) => {
      const b = $(sel);
      const on = (e) => {
        e.preventDefault(); e.stopPropagation();
        try { b.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        g.hold[key] = true; b.classList.add('on');
      };
      const off = () => { g.hold[key] = false; b.classList.remove('on'); };
      b.addEventListener('pointerdown', on);
      b.addEventListener('pointerup', off);
      b.addEventListener('pointercancel', off);
      b.addEventListener('lostpointercapture', off);
    };
    hold('#tb-left', 'left');
    hold('#tb-right', 'right');
    press('#tb-jump', () => g.matchAction('jump'));
    press('#tb-fire', () => g.matchAction('fire'));
    // opened on click (not pointerdown) so the tap's own click can't land on the new backdrop
    $('#tb-weapon').addEventListener('pointerdown', (e) => e.stopPropagation());
    $('#tb-weapon').addEventListener('click', (e) => { e.stopPropagation(); if (this.sheetOpen) this.closeSheet(); else this.openSheet(); });
    press('#tb-zoom', () => g.toggleZoom());
    $('#btn-pause').addEventListener('click', (e) => { e.stopPropagation(); g.togglePause(); });
    $('#btn-sheet').addEventListener('click', () => (this.sheetOpen ? this.closeSheet() : this.openSheet()));
    $('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') this.closeSheet(); });
    $('#sheet-close').addEventListener('click', () => this.closeSheet());
    $$('#sheet [data-act]').forEach((b) => b.addEventListener('click', () => { g.matchAction(b.dataset.act); this.closeSheet(); }));
  }

  openSheet() {
    const m = this.g.match;
    if (!m || !m.isHumanTurn() || m.phase !== 'aim') return;
    this.sheetOpen = true;
    this.updateSheet(m);
    setCls($('#sheet'), 'hidden', false);
    this.g.audio.play('swoosh', 0.3);
  }
  closeSheet() {
    if (!this.sheetOpen) return;
    this.sheetOpen = false;
    setCls($('#sheet'), 'hidden', true);
  }
  updateSheet(m) {
    const team = m.teamOfTurn();
    for (const k of WEAPON_ORDER) {
      const c = this.cards[k], spec = WEAPONS[k], have = team.ammo[k] || 0;
      setCls(c, 'sel', k === m.weapon);
      setCls(c, 'empty', spec.ammo > 0 && have <= 0);
      setTxt(c.querySelector('.am'), spec.ammo < 0 ? '∞' : '× ' + have);
    }
    setCls($('#sa-mines'), 'hidden', m.teamMines(team).length === 0);
  }

  onMatchStart(m) {
    m.teams.forEach((team, i) => {
      const r = this.rosters[i];
      setTxt(r.querySelector('.r-name'), team.name + (team.isCpu && !m.demo ? ' · CPU' : ''));
      setSty(r.querySelector('.r-name'), 'color', rgb(team.light));
      const cells = r.querySelector('.r-cells');
      cells.innerHTML = '';
      r._cells = team.worms.map(() => { const c = el('span', 'cell'); c.appendChild(el('i')); cells.appendChild(c); return c; });
    });
    this.lastBanner = -1;
    this.msgIds = '';
    this.layout();
  }

  toast(text, ms = 3500, untilFire = false) {
    const t = this.toastEl;
    t.textContent = text;
    this.toastUntilFire = untilFire;
    t.classList.add('show');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => t.classList.remove('show'), ms);
  }

  layout() {
    const touch = this.touch;
    const top = $('#topbar');
    this.insets.top = top.offsetTop + top.offsetHeight;
    if (touch) {
      this.insets.bottom = 6;            // touch buttons sit in the corners, not across the bottom
    } else {
      const c = $('#console');
      this.insets.bottom = c.offsetHeight + 12;
    }
  }

  // --------------------------------------------------------------- per frame --
  frame(t) {
    const g = this.g, m = g.match;
    const inBattle = !!m && (g.state === 'match' || g.state === 'victory');
    setCls(this.hud, 'hidden', !inBattle);
    setCls(this.hud, 'over', g.state === 'victory');
    setCls(this.hud, 'paused', !!g.paused);
    if (this.toastUntilFire && (!inBattle || m.phase !== 'aim')) { this.toastUntilFire = false; this.toastEl.classList.remove('show'); }
    if (inBattle) this.updateHud(m, t);
    setSty(this.red, 'opacity', inBattle ? (clamp(m.hitPulse / 26, 0, 1) * 0.69).toFixed(3) : '0');
    setSty(this.flashEl, 'opacity', inBattle ? (clamp(m.flash, 0, 1) * 0.72).toFixed(3) : '0');
    if (g.settings.get('show_fps')) setTxt(this.fpsEl, Math.round(g.fps) + ' FPS · ' + g.frameMs.toFixed(1) + ' ms');
    else setTxt(this.fpsEl, '');
  }

  updateHud(m, t) {
    const team = m.teamOfTurn(), w = m.active;
    const human = m.isHumanTurn();
    const timing = m.phase === 'aim' || m.phase === 'cpu' || m.phase === 'intro';
    const tf = clamp(m.turnFrames / (m.turnSeconds * FPS), 0, 1);
    const secs = Math.max(0, Math.ceil(m.turnFrames / FPS));
    setSty(this.timerFill, 'transform', 'scaleX(' + (timing ? tf : 0).toFixed(3) + ')');
    setCls(this.timerFill, 'low', tf < 0.2);
    setTxt(this.clockNum, timing ? String(secs) : '·');
    setSty(this.clockArc, 'strokeDashoffset', (97.4 * (1 - (timing ? tf : 0))).toFixed(1));
    setCls(this.clock, 'urgent', timing && m.phase === 'aim' && secs <= 5);
    setVar(this.clock, '--tc', rgb(team.color));
    // wind
    const strength = clamp(Math.abs(m.wind) / 0.16, 0, 1), east = m.wind >= 0;
    setSty(this.windFill, 'width', (strength * 50).toFixed(1) + '%');
    setSty(this.windFill, 'left', east ? '50%' : (50 - strength * 50).toFixed(1) + '%');
    setCls(this.windFill, 'west', !east);
    setTxt(this.windVal, (east ? '▶ ' : '◀ ') + String(Math.round(strength * 99)).padStart(2, '0'));
    // rosters
    m.teams.forEach((tm, i) => {
      const r = this.rosters[i];
      if (!r._cells) return;
      setTxt(r.querySelector('.r-count'), tm.alive.length + '/' + tm.worms.length);
      setCls(r, 'turn', tm === team && m.phase !== 'over');
      tm.worms.forEach((wm, k) => {
        const c = r._cells[k];
        const hp = clamp(wm.health, 0, 100) / 100;
        setCls(c, 'dead', !wm.alive);
        setCls(c, 'active', wm === w && timing);
        const bar = c.firstChild;
        setSty(bar, 'width', Math.round(hp * 100) + '%');
        setSty(bar, 'background', hp < 0.35 ? '#e23e34' : (hp < 0.7 ? '#f0be3c' : '#56d660'));
      });
    });
    // banner
    const b = m.banner;
    if (b.id !== this.lastBanner) {
      this.lastBanner = b.id;
      setTxt(this.bannerTitle, b.text);
      setTxt(this.bannerSub, b.sub || '');
      setVar(this.bannerTitle, '--c1', rgb(mixc(b.color, [255, 255, 255], 0.62)));
      setVar(this.bannerTitle, '--c2', rgb(shade(b.color, 0.62)));
      this.banner.classList.remove('pop');
      void this.banner.offsetWidth;          // restart the pop-in animation
      this.banner.classList.add('pop');
    }
    setCls(this.banner, 'show', b.timer > 0 || m.phase === 'over');
    // messages
    const ids = m.messages.map((x) => x.id).join(',');
    if (ids !== this.msgIds) {
      this.msgIds = ids;
      this.msgs.innerHTML = '';
      for (const msg of m.messages) {
        const d = el('div', 'msg', msg.text);
        d.style.color = rgb(msg.color);
        d._id = msg.id;
        this.msgs.appendChild(d);
      }
    }
    Array.from(this.msgs.children).forEach((d, i) => {
      const msg = m.messages[i];
      if (msg) setSty(d, 'opacity', (0.3 + 0.7 * clamp(msg.life / 60, 0, 1)).toFixed(2));
    });
    setCls(this.cpuThink, 'show', m.phase === 'cpu' && !m.demo);
    if (m.phase === 'cpu') setTxt(this.cpuThink, team.name + ' IS AIMING…');
    // desktop console
    if (w) {
      setVar(this.whoAvatar, '--c', rgb(team.color));
      setVar(this.whoAvatar, '--l', rgb(team.light));
      setVar(this.whoAvatar, '--d', rgb(team.body));
      setTxt(this.whoTeam, team.name);
      setSty(this.whoTeam, 'color', rgb(team.light));
      setTxt(this.whoWorm, w.name.toUpperCase() + (team.isCpu ? '  (CPU)' : ''));
      const hp = clamp(w.health, 0, 100);
      setSty(this.whoHp, 'width', hp + '%');
      setTxt(this.whoHpNum, String(Math.round(hp)));
      setSty(this.needle, 'transform', 'rotate(' + (w.facing > 0 ? -w.angle : 180 + w.angle).toFixed(1) + 'deg)');
      setTxt(this.angleNum, String(Math.round(clamp(w.angle, -20, 89))) + '°');
      setSty(this.powerFill, 'width', Math.round(clamp(w.power / 25, 0, 1) * 100) + '%');
      setTxt(this.powerLbl, 'POWER ' + Math.round(w.power));
    }
    const sd = m.suddenDeathOn && m.round >= 9;
    setTxt(this.roundLine, 'ROUND ' + m.round + (sd ? '  ·  SUDDEN DEATH' : ''));
    setCls(this.roundLine, 'sd', sd);
    const spec = WEAPONS[m.weapon];
    setTxt(this.weaponHint, spec.label + ' — ' + spec.hint);
    for (const k of WEAPON_ORDER) {
      const btn = this.trayBtns[k], sp = WEAPONS[k], have = team.ammo[k] || 0;
      setCls(btn, 'sel', k === m.weapon);
      setCls(btn, 'empty', sp.ammo > 0 && have <= 0);
      setTxt(btn.lastChild, sp.ammo < 0 ? '' : String(have));
    }
    // touch controls
    const canAct = human && m.phase === 'aim';
    setCls(this.touchEl, 'idle', !canAct);
    setCls($('#console'), 'idle', !canAct);
    if (w) setTxt(this.tcAim, m.weapon === 'airstrike' ? 'TAP A TARGET' : (m.weapon === 'chop' ? 'GET CLOSE!' : Math.round(w.angle) + '° · ' + Math.round(w.power)));
    if (this.tbWeaponImg._w !== m.weapon) { this.tbWeaponImg._w = m.weapon; this.tbWeaponImg.src = weaponIconURL(m.weapon); }
    setTxt(this.tbWeaponAmmo, spec.ammo < 0 ? '∞' : String(team.ammo[m.weapon] || 0));
    if (this.sheetOpen) {
      if (!canAct) this.closeSheet();
      else this.updateSheet(m);
    }
  }

  // ----------------------------------------------------------------- victory --
  fillVictory(m) {
    const win = m.winner;
    const title = $('#v-title');
    title.textContent = win ? win.name + ' WIN!' : 'DRAW!';
    const c = win ? win.color : [255, 214, 96];
    title.style.setProperty('--c1', rgb(mixc(win ? win.light : [255, 246, 214], [255, 255, 255], 0.45)));
    title.style.setProperty('--c2', rgb(shade(c, 0.55)));
    $('#v-sub').textContent = 'BATTLE OVER AFTER ' + m.round + ' ROUND' + (m.round === 1 ? '' : 'S');
    const tb = $('#v-stats');
    tb.innerHTML = '';
    const head = el('tr');
    ['TEAM', 'WORMS', 'KILLS', 'DAMAGE', 'SHOTS'].forEach((h) => head.appendChild(el('th', '', h)));
    tb.appendChild(head);
    for (const team of m.teams) {
      const tr = el('tr');
      const td = el('td', 'tname', team.name);
      td.style.color = rgb(team.light);
      tr.appendChild(td);
      [team.alive.length + ' / ' + team.worms.length, team.kills, team.damage, team.shots].forEach((v) => tr.appendChild(el('td', '', String(v))));
      tb.appendChild(tr);
    }
    $('#v-foot').textContent = 'map ' + m.style + '  ·  ' + m.stats.turns + ' turns  ·  ' + m.stats.explosions + ' explosions';
  }
}
