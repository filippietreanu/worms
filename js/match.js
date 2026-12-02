'use strict';
/* ============================================================================
   match.js — one battle: teams and turns, firing and ballistics, explosions
   and damage, supply drops, sudden death, the camera, and the CPU player.
   ============================================================================ */

class Match {
  constructor(game, setup, opts = {}) {
    this.game = game;
    this.settings = game.settings;
    this.demo = !!opts.demo;
    this.audio = this.demo ? SILENT_AUDIO : game.audio;
    const s = Object.assign({}, SETTING_DEFAULTS, setup || {});
    this.setup = s;
    this.quality = game.settings.q;
    this.turnSeconds = (s.turn_seconds | 0) || 30;
    this.difficulty = s.difficulty;
    this.suddenDeathOn = !!s.sudden_death;
    this.seed = s.seed ? (s.seed | 0) : R.int(1, 1 << 30);
    let style = s.map;
    if (style === 'random' || !MAP_STYLES.includes(style)) style = R.pick(MAP_STYLES);
    this.style = style;
    this.terrain = new Terrain(style, this.seed, this.quality.detail, opts.tres || 1);
    this.background = new Background(this.seed, this.quality);
    this.water = new Water(WATER_START);
    this.messages = []; this.msgId = 0;
    this.particles = []; this.texts = []; this.projectiles = []; this.planes = [];
    this.crates = []; this.fires = []; this.blasts = []; this.deaths = [];
    this.shake = 0; this.flash = 0; this.hitPulse = 0;
    this.wind = 0; this.windTarget = R.uniform(-0.08, 0.08);
    this.round = 1; this.turnTeam = -1; this.firstTeam = 0;
    this.turnFrames = 0;
    this.phase = 'intro'; this.phaseTimer = 30;
    this.active = null; this.winner = null;
    this.settle = 0; this.settleGuard = 240;
    this.banner = { text: '', color: [255, 255, 255], sub: '', timer: 0, id: 0 };
    this.cam = { x: VW / 2, y: VH / 2, z: 1 };
    this.userZoom = 1; this.camOff = [0, 0];
    this.ai = null; this.time = 0; this.frame = 0;
    this.weapon = 'bazooka'; this.muzzleFrames = 0;
    this.airX = VW / 2;
    this.confetti = 0;
    this.stats = { turns: 0, explosions: 0 };
    this.wormBand = VH;
    this.buildTeams(s);
    this.placeWorms();
    const bv = baseView(game.aspect || 16 / 9);
    this.cam.y = VH - bv.vh / 2;
    this.nextTurn(true);
  }

  // ----------------------------------------------------------------- setup --
  buildTeams(s) {
    const n = clamp(s.worms_per_team | 0, 1, 4);
    const a = (s.team_a | 0) % TEAM_PRESETS.length;
    let b = (s.team_b | 0) % TEAM_PRESETS.length;
    if (a === b) b = (b + 1) % TEAM_PRESETS.length;
    const names = R.sample(WORM_NAMES, 2 * n);
    this.teams = [a, b].map((pi, i) => {
      const [tname, color] = TEAM_PRESETS[pi];
      const isCpu = this.demo || s.mode === 'cpu' || (s.mode === 'pve' && i === 1);
      const team = new Team(i, tname, color, isCpu);
      for (let k = 0; k < n; k++) team.worms.push(new Worm(team, names[i * n + k], 0));
      return team;
    });
    this.worms = this.teams.flatMap((t) => t.worms);
  }

  placeWorms() {
    const n = this.teams[0].worms.length, taken = [], T = this.terrain;
    this.teams.forEach((team, ti) => {
      // each team spawns in its own half, so nobody starts next to an enemy
      const hint = VW * (ti === 0 ? 0.16 : 0.84);
      const [lo, hi] = ti === 0 ? [40, VW * 0.46] : [VW * 0.54, VW - 40];
      team.worms.forEach((w, wi) => {
        const want = clamp(hint + (wi - (n - 1) / 2) * 52, 40, VW - 40);
        let x = T.spawnXFor(want, lo, hi, taken, 34, 0.8);
        if (x === null) x = T.spawnXFor(want, lo, hi, taken, 32, 1.8);      // steep: a ledge gets cut
        if (x === null) x = T.spawnXFor(want, 40, VW - 40, taken, 28, 1.8);
        if (x === null) x = clamp(want, 30, VW - 30);
        if (T.slopeAt(x) > 0.45) T.flattenSpot(x, 30);
        taken.push(x);
        w.x = x; w.spawnX = x; w.facing = ti === 0 ? 1 : -1; w.grounded = true;
        w.y = T.heightAt(x) - w.radius + 4;
      });
    });
  }

  // ------------------------------------------------------------- messaging --
  showBanner(text, color, sub = '') { this.banner = { text, color, sub, timer: 110, id: this.banner.id + 1 }; }
  message(text, color = [228, 232, 240]) {
    this.messages.push({ text, color, life: 220, id: ++this.msgId });
    if (this.messages.length > 4) this.messages.shift();
  }
  addParticle(p) {
    this.particles.push(p);
    const cap = this.quality.maxParticles;
    if (this.particles.length > cap) this.particles.splice(0, this.particles.length - cap);
  }
  spawnProjectile(x, y, vx, vy, weapon, kind, owner, sub = false) {
    const p = new Projectile(x, y, vx, vy, weapon, kind, owner, sub);
    this.projectiles.push(p);
    return p;
  }
  haptic(ms) { if (!this.demo && this.game.haptic) this.game.haptic(ms); }

  // ----------------------------------------------------------------- turns --
  teamOfTurn() { return this.teams[Math.max(0, this.turnTeam)]; }
  haveAmmo(weapon) {
    const sp = WEAPONS[weapon];
    if (!sp) return false;
    return sp.ammo < 0 || (this.teamOfTurn().ammo[weapon] || 0) > 0;
  }
  isHumanTurn() { return !!(this.active && !this.teamOfTurn().isCpu && !this.demo); }

  nextTurn(first = false) {
    if (this.phase === 'over') return;
    const aliveTeams = this.teams.filter((t) => t.alive.length);
    if (aliveTeams.length <= 1) { this.finish(aliveTeams[0] || null); return; }
    let ti;
    if (first) {
      // the human starts against the CPU; otherwise a coin toss
      ti = (this.setup.mode === 'pve' && !this.demo) ? 0 : R.int(0, 1);
      this.firstTeam = ti;
    } else {
      ti = (this.turnTeam + 1) % this.teams.length;
      if (!this.teams[ti].alive.length) ti = (ti + 1) % this.teams.length;
      if (ti === this.firstTeam || !this.teams[this.firstTeam].alive.length) { this.round++; this.onNewRound(); }
    }
    const team = this.teams[ti];
    const picked = team.pickWorm();
    if (!picked) { this.finish(this.teams.find((t) => t.alive.length) || null); return; }
    this.turnTeam = ti;
    this.active = picked;
    this.stats.turns++;
    this.turnFrames = this.turnSeconds * FPS;
    this.phase = 'intro';
    this.phaseTimer = first ? 44 : 26;
    this.windTarget = clamp(R.uniform(-0.14, 0.14) * (1 + 0.12 * this.round), -0.16, 0.16);
    this.settle = 0;
    this.camOff = [0, 0];
    this.showBanner(team.name, team.light, picked.name.toUpperCase() + '  ·  ROUND ' + this.round);
    this.audio.play('bell', 0.5);
    this.ai = team.isCpu ? new AIController(this, this.demo ? 'normal' : this.difficulty) : null;
    this.weapon = this.haveAmmo(team.lastWeapon) ? team.lastWeapon : 'bazooka';
    this.airX = clamp(picked.x + picked.facing * 260, 40, VW - 40);
  }

  aiStart() {
    if (!this.ai) this.phase = 'aim';
    else { this.phase = 'cpu'; this.ai.think(); }
  }

  onNewRound() {
    if (this.suddenDeathOn && this.round >= 9) {
      this.water.level = Math.max(300, this.water.level - WATER_RISE);
      this.showBanner('SUDDEN DEATH', [255, 214, 96], 'THE RIVER IS RISING');
      this.message('SUDDEN DEATH - WATER RISING', PAL.GOLD);
      this.audio.play('siren', 0.7);
    }
    if (this.round >= 2 && this.crates.length < 3) {
      const n = R.int(1, 2);
      for (let i = 0; i < n; i++) this.crates.push(new SupplyCrate(R.uniform(VW * 0.22, VW * 0.78), R.pick(['heal', 'heal', 'ammo'])));
      this.message('SUPPLY DROP INCOMING', [180, 220, 255]);
    }
  }

  endTurn(reason = '') {
    if (this.phase === 'over' || this.phase === 'resolve') return;
    this.phase = 'resolve';
    this.settle = 34;
    if (reason) this.message(reason, [240, 240, 240]);
  }

  // ---------------------------------------------------------------- firing --
  muzzlePos(w, facing = w.facing, angle = w.angle) {
    const rad = angle * Math.PI / 180, dist = w.radius + 13;
    return [w.x + Math.cos(rad) * dist * facing, w.y - 8 - Math.sin(rad) * dist];
  }

  selectWeapon(weapon, silent = false) {
    const spec = WEAPONS[weapon];
    if (!spec) return false;
    const have = this.teamOfTurn().ammo[weapon] || 0;
    if (spec.ammo > 0 && have <= 0) {
      if (!silent) { this.audio.play('click', 0.5); this.message('NO ' + spec.label + ' LEFT', [240, 150, 120]); }
      return false;
    }
    this.weapon = weapon;
    if (!silent) this.audio.play('click', 0.35);
    if (weapon === 'airstrike' && this.active) this.airX = clamp(this.active.x + this.active.facing * 260, 40, VW - 40);
    return true;
  }

  cycleWeapon(step) {
    const team = this.teamOfTurn();
    const avail = WEAPON_ORDER.filter((k) => WEAPONS[k].ammo < 0 || (team.ammo[k] || 0) > 0);
    if (!avail.length) return;
    const i = Math.max(0, avail.indexOf(this.weapon));
    this.selectWeapon(avail[(i + step + avail.length) % avail.length]);
  }

  fire() {
    const w = this.active;
    if (!w || !w.alive || (this.phase !== 'aim' && this.phase !== 'cpu')) return;
    let spec = WEAPONS[this.weapon];
    const team = w.team;
    if (spec.ammo > 0) {
      if ((team.ammo[this.weapon] || 0) <= 0) { this.weapon = 'bazooka'; spec = WEAPONS.bazooka; }
      else team.ammo[this.weapon]--;
    }
    team.shots++;
    team.lastWeapon = this.weapon;
    this.settleGuard = 240;
    this.fired = true;
    const rad = w.angle * Math.PI / 180;
    const [mx, my] = this.muzzlePos(w);
    const speed = clamp(w.power, 3, 26);
    const kind = weaponKind(this.weapon);
    if (this.weapon === 'chop') { this.doChop(w); return; }
    if (this.weapon === 'airstrike') {
      const tx = clamp(this.airX, 14, VW - 14);
      this.planes.push(new Plane(tx, w.facing > 0 ? 1 : -1, spec.bombs || 3, this.weapon, w));
      this.audio.play('siren', 0.9);
      this.audio.play('plane', 0.7);
      this.showBanner('AIRSTRIKE INBOUND', [255, 120, 90]);
      this.shake = Math.max(this.shake, 3);
      this.phase = 'flight';
      return;
    }
    this.muzzleFrames = 5;
    if (this.weapon === 'shotgun') {
      this.audio.play('shotgun', 0.85);
      for (let i = 0; i < (spec.pellets || 6); i++) {
        const a2 = rad + R.uniform(-7.5, 7.5) * Math.PI / 180, p2 = speed * R.uniform(0.62, 1.15);
        this.spawnProjectile(mx, my, Math.cos(a2) * p2 * w.facing, -Math.sin(a2) * p2, 'shotgun', 'pellet', w);
      }
      for (let i = 0; i < 10; i++) this.addParticle(new Particle(mx, my, R.pick([PAL.FIRE_HI, PAL.FIRE_CORE]), 'spark', 1.2, this.aimSpread(w, 0.5)));
      this.shake = Math.max(this.shake, 5);
      this.phase = 'flight';
      return;
    }
    const vx = Math.cos(rad) * speed * w.facing, vy = -Math.sin(rad) * speed;
    if (this.weapon === 'bazooka') {
      this.audio.play('muzzle', 0.8);
      w.vx -= vx * 0.16; w.vy -= 0.9; w.grounded = false;
    } else {
      this.audio.play('muzzle', ({ grenade: 0.35, cluster: 0.55, napalm: 0.6 })[this.weapon] || 0.3);
    }
    for (let i = 0; i < 9; i++) this.addParticle(new Particle(mx, my, R.pick([PAL.FIRE_HI, PAL.FIRE_CORE, PAL.FIRE]), 'spark', 1.1, this.aimSpread(w, 0.45)));
    for (let i = 0; i < 5; i++) this.addParticle(new Particle(mx, my, PAL.SMOKE_LT, 'smoke', 0.6));
    this.spawnProjectile(mx, my, vx, vy, this.weapon, kind, w);
    this.shake = Math.max(this.shake, 4);
    this.phase = 'flight';
  }

  /** Particle spread cone pointing along the aim (screen angles, y down). */
  aimSpread(w, half) {
    const rad = w.angle * Math.PI / 180;
    const a = w.facing > 0 ? -rad : Math.PI + rad;
    return [a - half, a + half];
  }

  doChop(w) {
    this.audio.play('swoosh', 0.7);
    w.chop = 14;
    const reach = 40;
    let best = null;
    for (const t of this.worms) {
      if (t === w || !t.alive) continue;
      const dx = (t.x - w.x) * w.facing, dy = t.y - w.y;
      if (dx > 0 && dx < reach + t.radius && Math.abs(dy) < t.radius + 16 && (!best || dx < best[0])) best = [dx, t];
    }
    if (best) {
      const t = best[1];
      this.audio.play('thump', 0.9);
      this.damageWorm(t, WEAPONS.chop.damage, w);
      t.vx += w.facing * 4.2; t.vy -= 3.4; t.jvx = w.facing * 1.6; t.grounded = false;
      t.lastHitBy = w; t.lastHitTurn = this.stats.turns;
      for (let i = 0; i < 12; i++) this.addParticle(new Particle(t.x - w.facing * 6, t.y, R.pick([PAL.DIRT, PAL.DIRT_DK, PAL.GRASS]), 'dirt', 1.1, [-1.4, 1.4]));
      this.shake = Math.max(this.shake, 7);
      this.blasts.push(new Blast(t.x, t.y, 16, false));
      this.haptic(30);
    } else {
      for (let i = 0; i < 6; i++) this.addParticle(new Particle(w.x + w.facing * 22, w.y + 8, PAL.DIRT, 'dust', 0.6));
    }
    this.phase = 'flight';
    this.settle = 26;
  }

  teamMines(team) { return this.projectiles.filter((p) => p.kind === 'mine' && p.stuck && p.owner.team === team); }

  detonateMines() {
    const mines = this.teamMines(this.teamOfTurn());
    if (!mines.length) { this.message('NO MINES TO DETONATE', [210, 214, 226]); this.audio.play('click', 0.4); return; }
    for (const p of mines) { p.detonate(this); this.projectiles.splice(this.projectiles.indexOf(p), 1); }
  }

  fart() {
    const w = this.active;
    if (!w) return;
    this.audio.play('fart', 0.9);
    for (let i = 0; i < 14; i++) {
      this.addParticle(new Particle(w.x - w.facing * 10, w.y + 4, R.pick([[148, 186, 96], [120, 160, 88]]), 'smoke', 0.7,
        w.facing > 0 ? [Math.PI * 0.8, Math.PI * 1.2] : [-Math.PI * 0.2, Math.PI * 0.2]));
    }
    this.texts.push(new FloatingText(w.x, w.y - 52, 'PFFFT!', [176, 214, 120], 20));
    this.endTurn('FARTED - TURN OVER');
  }

  // ------------------------------------------------------------ ballistics --
  /** Shared by the aim preview and the CPU, so they never disagree about a shot. */
  simPath(w, facing, angle, power, weapon, maxSteps = 340, bounces = 3, pts = null, every = 3, maxPts = 100) {
    const rad = angle * Math.PI / 180;
    let [x, y] = this.muzzlePos(w, facing, angle);
    let vx = Math.cos(rad) * power * facing, vy = -Math.sin(rad) * power;
    const kind = weaponKind(weapon), windf = WIND_FACTOR[kind] !== undefined ? WIND_FACTOR[kind] : 0.3;
    const terrh = this.terrain.h, level = this.water.level;
    const worms = this.worms.filter((q) => q.alive);
    let band = VH;
    for (const q of worms) band = Math.min(band, q.y);
    band -= 46;
    let left = bounces, fuse = null;
    if (kind === 'bounce') fuse = weapon === 'grenade' ? (WEAPONS.grenade.fuse || 150) : 61;
    else if (kind === 'canister') fuse = 33;
    for (let step = 0; step < maxSteps; step++) {
      if (fuse !== null && step >= fuse) return { x, y, kind: 'airburst' };
      if (pts && y < -60) return { x, y, kind: 'off' };
      vy = Math.min(vy + GRAVITY, 30);
      vx += this.wind * windf;
      const n = Math.min(6, Math.max(1, Math.floor(hypot(vx, vy) / 7.5) + 1));
      for (let k = 0; k < n; k++) {
        const px = x, py = y;
        x += vx / n; y += vy / n;
        if (x < 0.5 || x > VW - 0.5) { x = clamp(x, 0.6, VW - 0.6); vx = -vx * 0.45; continue; }
        if (y > level) return { x, y, kind: 'water' };
        const ix = clamp(x | 0, 0, VW - 1);
        if (y >= terrh[ix]) {
          if (kind === 'bounce' && left > 0) {
            left--;
            x = px; y = py;
            let nx = -(terrh[clamp(ix + 1, 0, VW - 1)] - terrh[clamp(ix - 1, 0, VW - 1)]), ny = 2;
            const nl = hypot(nx, ny) || 1; nx /= nl; ny /= nl;
            const dot = vx * nx + vy * ny;
            vx = (vx - 2 * dot * nx) * 0.52; vy = (vy - 2 * dot * ny) * 0.52;
            if (hypot(vx, vy) < 1.1) return { x, y, kind: 'rest' };
            break;
          }
          return { x, y, kind: 'ground' };
        }
        if (y >= band) {
          for (const q of worms) {
            if (q === w && step < 5) continue;
            const ddx = q.x - x, ddy = q.y - y, rr = q.radius + 3.5;
            if (ddx * ddx + ddy * ddy < rr * rr) return { x, y, kind: 'worm', worm: q };
          }
        }
      }
      if (pts && step % every === 0) {
        pts.push(x, y);
        if (pts.length >= maxPts * 2) return { x, y, kind: 'cap' };
      }
    }
    return { x, y, kind: 'timeout' };
  }

  /** Dotted arc for the aim guide. Returns flat [x0,y0,x1,y1,...] and the end point. */
  previewPoints(w) {
    const kind = weaponKind(this.weapon), pts = [];
    const hit = this.simPath(w, w.facing, w.angle, w.power, this.weapon, 320, kind === 'bounce' ? 2 : 0, pts, 3, 100);
    const end = (hit.kind === 'cap' || hit.kind === 'timeout' || hit.kind === 'off' || hit.kind === 'rest') ? null : hit;
    return { pts, end };
  }

  // ---------------------------------------------------------------- damage --
  explode(x, y, weapon, opts = {}) {
    const sub = !!opts.sub, flames = opts.flames || 0, underwater = !!opts.underwater, big = opts.big;
    const spec = WEAPONS[weapon];
    let radius = spec.radius || 40, maxdmg = spec.damage || 40;
    if (sub) { radius *= 0.6; maxdmg *= 0.55; }
    let owner = this.active;
    for (const pr of this.projectiles) {
      if (pr.weapon === weapon && hypot(pr.x - x, pr.y - y) < radius) { owner = pr.owner; break; }
    }
    this.stats.explosions++;
    this.audio.play(big || radius > 60 ? 'explode_big' : 'explode_small', underwater ? 0.55 : 0.95);
    this.terrain.carve(x, y, radius * 0.72);
    this.blasts.push(new Blast(x, y, radius, !!big || ((weapon === 'airstrike' || weapon === 'cluster') && !sub)));
    if (this.settings.get('shake', true)) this.shake = Math.max(this.shake, 10 + radius * 0.16);
    this.flash = Math.max(this.flash, sub ? 0.12 : 0.32);
    const ps = this.quality.particles;
    for (let i = 0; i < 24 * ps; i++) this.addParticle(new Particle(x, y, R.pick([PAL.FIRE, PAL.FIRE_HI, PAL.FIRE_CORE, [255, 92, 30]]), 'fire', 1.1));
    for (let i = 0; i < 14 * ps; i++) this.addParticle(new Particle(x, y, R.pick([PAL.SMOKE, PAL.SMOKE_LT, [90, 86, 84]]), 'smoke', 1.0));
    for (let i = 0; i < 18 * ps; i++) this.addParticle(new Particle(x, y, R.pick([PAL.DIRT, PAL.DIRT_DK, PAL.DIRT_MID, PAL.SCORCH]), 'clod', 1.15));
    for (let i = 0; i < 12 * ps; i++) this.addParticle(new Particle(x, y, R.pick([PAL.FIRE_HI, PAL.EMBER]), 'ember', 1.4));
    for (let i = 0; i < 9; i++) this.addParticle(new Particle(x, y, PAL.FIRE_CORE, 'spark', 1.0));
    if (underwater) this.splash(x, false, true);
    this.haptic(sub ? 12 : 35);
    for (const w of this.worms) {
      if (!w.alive) continue;
      const d = hypot(w.x - x, w.y - y), reach = radius + 30;
      if (d < reach) {
        const frac = 1 - d / reach;
        const dmg = Math.floor(maxdmg * frac * frac * 1.15) + (frac > 0.2 ? 1 : 0);
        if (dmg > 0) this.damageWorm(w, dmg, owner);
        if (d > 1 && w.alive) {
          if (owner) { w.lastHitBy = owner; w.lastHitTurn = this.stats.turns; }
          w.vx += (w.x - x) / d * frac * 8.5;
          w.vy -= frac * 5.5 + 0.6;
          w.grounded = false;
        }
      }
    }
    for (const crate of this.crates.slice()) {
      if (crate.landed && hypot(crate.x - x, crate.y - y) < radius + 12) {
        this.crates.splice(this.crates.indexOf(crate), 1);
        this.openCrate(crate, null);
      }
    }
    for (let i = 0; i < flames; i++) {
      this.fires.push(new FirePatch(x + R.uniform(-radius, radius) * 0.8, R.uniform(20, 34), R.int(150, 240)));
    }
    if (weapon === 'cluster' && !sub) {
      for (let i = 0; i < (spec.sub || 6); i++) {
        const ang = R.uniform(-Math.PI * 0.95, -Math.PI * 0.05), sp = R.uniform(3.2, 7.2);
        this.spawnProjectile(x, y - 4, Math.cos(ang) * sp, Math.sin(ang) * sp, 'cluster', 'bomblet', owner, true);
      }
    }
    if (weapon === 'napalm' && !sub) {
      for (let i = 0; i < (spec.flames || 4); i++) {
        const ang = R.uniform(-Math.PI * 0.85, -Math.PI * 0.15), sp = R.uniform(2.4, 6.0);
        this.spawnProjectile(x, y - 6, Math.cos(ang) * sp * 0.8, Math.sin(ang) * sp, 'napalm', 'canister', owner, true);
      }
    }
  }

  damageWorm(w, dmg, attacker = null) {
    if (!w.alive || dmg <= 0) return;
    w.health -= dmg;
    w.flash = 8;
    w.pain = Math.min(40, 10 + dmg);
    this.texts.push(new FloatingText(w.x, w.y - w.radius - 34, '-' + dmg, dmg >= 25 ? [255, 120, 110] : [255, 208, 140], 22));
    this.audio.play('hurt', 0.6);
    for (let i = 0; i < 4; i++) this.addParticle(new Particle(w.x, w.y, R.pick([PAL.BLOOD, [226, 86, 76]]), 'blood', 0.7));
    if (attacker && attacker.team) {
      if (attacker.team !== w.team) attacker.team.damage += dmg;
      else this.hitPulse = 26;
    }
    if (w.health <= 0) this.killWorm(w, false, attacker);
  }

  killWorm(w, drowned = false, attacker = null) {
    if (!w.alive) return;
    if (!attacker && drowned && w.lastHitBy && w.lastHitTurn === this.stats.turns) attacker = w.lastHitBy;
    w.alive = false;
    w.health = 0;
    if (drowned) {
      this.splash(w.x, false, true);
      this.audio.play('drown', 0.9);
      for (let i = 0; i < 10; i++) this.addParticle(new Particle(w.x, this.water.level, [210, 236, 255], 'splash', 1.2));
      for (let i = 0; i < 8; i++) this.addParticle(new Particle(w.x, this.water.level - 6, [200, 230, 255], 'bubble', 0.8));
      this.texts.push(new FloatingText(w.x, this.water.level - 44, 'DROWNED', [180, 226, 255], 22));
    } else {
      this.audio.play('explode_small', 0.85);
      for (let i = 0; i < 18; i++) this.addParticle(new Particle(w.x, w.y, R.pick([PAL.FIRE, PAL.FIRE_HI, w.team.color]), 'fire', 1.0));
      for (let i = 0; i < 10; i++) this.addParticle(new Particle(w.x, w.y, PAL.SMOKE_LT, 'smoke', 0.9));
      this.terrain.carve(w.x, w.y + 6, 16);
      this.deaths.push(new DeathFX(w.x, w.y, w.team.color));
      this.blasts.push(new Blast(w.x, w.y, 24, false));
      if (this.settings.get('shake', true)) this.shake = Math.max(this.shake, 12);
      this.terrain.addGrave(w.x, w.name);
    }
    if (attacker && attacker.team && attacker.team !== w.team) attacker.team.kills++;
    const by = attacker && attacker !== w ? attacker.name.toUpperCase() : '';
    const sub = drowned ? (by ? 'KNOCKED IN BY ' + by : 'DROWNED IN THE RIVER') : (by ? 'KILLED BY ' + by : '');
    this.showBanner(w.name.toUpperCase() + ' HAS FALLEN', w.team.light, sub);
    this.message(w.name.toUpperCase() + ' - ' + (drowned ? 'DROWNED' : 'KILLED'), w.team.light);
    this.flash = Math.max(this.flash, 0.18);
    this.haptic(60);
    this.checkVictory();
  }

  splash(x, small = false, big = false) {
    this.audio.play('splash', small ? 0.5 : 0.9);
    const n = small ? 8 : (big ? 26 : 16);
    for (let i = 0; i < n; i++) this.addParticle(new Particle(x, this.water.level, R.pick([[214, 238, 255], [160, 210, 246]]), 'splash', small ? 0.8 : 1.2));
    if (big && this.settings.get('shake', true)) this.shake = Math.max(this.shake, 6);
  }

  landThud(x, y) {
    this.audio.play('thump', 0.5);
    for (let i = 0; i < 7; i++) this.addParticle(new Particle(x, y, R.pick([PAL.DIRT, PAL.DIRT_DK, PAL.GRASS_DK]), 'dust', 0.7));
  }

  addShotMarks(w, n) {
    for (let i = 0; i < n; i++) this.addParticle(new Particle(w.x, w.y, R.pick([PAL.DIRT, [150, 150, 150]]), 'dust', 0.5));
  }

  /** Open a crate. `taker` is the worm that picked it up (null when blown open). */
  openCrate(crate, taker) {
    let target = taker;
    if (!target) {
      let best = 1e9;
      for (const w of this.worms) {
        if (!w.alive) continue;
        const d = hypot(w.x - crate.x, w.y - crate.y);
        if (d < best) { best = d; target = w; }
      }
    }
    if (crate.kind === 'heal') {
      if (target && target.health < target.maxHealth) {
        const heal = Math.min(30, target.maxHealth - target.health);
        target.health += heal;
        this.texts.push(new FloatingText(crate.x, crate.y - 30, '+' + heal + ' HP', [110, 236, 140], 22));
      }
      this.audio.play('heal', 0.7);
      for (let i = 0; i < 12; i++) this.addParticle(new Particle(crate.x, crate.y, R.pick([[255, 255, 255], [150, 240, 170]]), 'spark', 0.7));
    } else {
      // the team that grabs the crate gets the goodies
      const team = target ? target.team : this.teamOfTurn();
      const got = team.giveAmmo(1);
      this.audio.play('heal', 0.5);
      if (got.length) {
        this.texts.push(new FloatingText(crate.x, crate.y - 30, '+' + got.join(' +'), [150, 210, 255], 18));
        this.message(team.name + ' GOT ' + got.join(' + '), team.light);
      }
      for (let i = 0; i < 12; i++) this.addParticle(new Particle(crate.x, crate.y, R.pick([[160, 220, 255], [255, 255, 255]]), 'spark', 0.7));
    }
  }

  crateLanded(crate) {
    this.message('SUPPLY CRATE LANDED', [190, 226, 255]);
    this.audio.play('thump', 0.45);
    for (let i = 0; i < 6; i++) this.addParticle(new Particle(crate.x, crate.y + 8, PAL.DIRT, 'dust', 0.6));
  }

  collectCrates() {
    for (const crate of this.crates.slice()) {
      if (!crate.landed) continue;
      for (const w of this.worms) {
        if (w.alive && Math.abs(w.x - crate.x) < w.radius + 10 && Math.abs(w.y - crate.y) < w.radius + 14) {
          this.crates.splice(this.crates.indexOf(crate), 1);
          this.openCrate(crate, w);
          break;
        }
      }
    }
  }

  // --------------------------------------------------------------- victory --
  checkVictory() {
    if (this.phase === 'over') return;
    const alive = this.teams.filter((t) => t.alive.length);
    if (alive.length <= 1) this.finish(alive[0] || null);
  }

  finish(team) {
    this.phase = 'over';
    this.winner = team;
    this.phaseTimer = 0;
    this.settle = 0;
    this.confetti = team ? 240 : 0;
    if (team) { this.showBanner(team.name + ' WIN!', team.light); this.audio.play('win', 0.9); }
    else this.showBanner('DRAW', [255, 255, 255], 'MUTUAL ANNIHILATION');
  }

  updateWind() {
    this.wind = approach(this.wind, this.windTarget, 0.02);
    if (Math.random() < 0.004) this.windTarget = clamp(this.windTarget + R.uniform(-0.06, 0.06), -0.16, 0.16);
  }

  // ------------------------------------------------------------------ tick --
  update(input) {
    this.time += 1 / FPS;
    this.frame++;
    this.updateWind();
    this.background.update(this.wind);
    this.water.update();
    if (this.phase === 'intro') {
      if (--this.phaseTimer <= 0) this.aiStart();
    } else if (this.phase === 'aim') {
      if (input) this.humanControl(input);
    } else if (this.phase === 'cpu') {
      this.turnFrames--;
      this.ai.step();
      if (this.turnFrames <= 0) this.ai.forceFire();
    }
    for (const w of this.worms) w.update(this);
    this.separateWorms();
    let band = VH;
    for (const w of this.worms) if (w.alive) band = Math.min(band, w.y);
    this.wormBand = band - 42;
    const stepList = (list, fn) => {
      const snap = list.slice();
      let dead = null;
      for (const it of snap) if (!fn(it)) (dead || (dead = new Set())).add(it);
      return dead;
    };
    let dead = stepList(this.projectiles, (p) => p.update(this));
    if (dead) this.projectiles = this.projectiles.filter((p) => !dead.has(p));
    dead = stepList(this.planes, (p) => p.update(this));
    if (dead) this.planes = this.planes.filter((p) => !dead.has(p));
    dead = stepList(this.blasts, (b) => b.update(this));
    if (dead) this.blasts = this.blasts.filter((b) => !dead.has(b));
    dead = stepList(this.fires, (f) => f.update(this));
    if (dead) this.fires = this.fires.filter((f) => !dead.has(f));
    dead = stepList(this.crates, (c) => c.update(this));
    if (dead) this.crates = this.crates.filter((c) => !dead.has(c));
    this.collectCrates();
    dead = stepList(this.deaths, (d) => d.update(this));
    if (dead) this.deaths = this.deaths.filter((d) => !dead.has(d));
    const ps = this.particles;
    let j = 0;
    for (let i = 0; i < ps.length; i++) { const p = ps[i]; p.update(); if (p.life > 0) ps[j++] = p; }
    ps.length = j;
    for (const tx of this.texts) tx.update();
    this.texts = this.texts.filter((tx) => tx.life > 0);
    for (const m of this.messages) m.life--;
    if (this.messages.length && this.messages[0].life <= 0) this.messages = this.messages.filter((m) => m.life > 0);
    for (const g of this.terrain.graves) {
      const gy = this.terrain.heightAt(g.x);
      if (gy > g.y) g.y = Math.min(gy, g.y + 3);              // graves drop into new craters
    }
    if (this.terrain.graves.some((g) => g.y > this.water.level - 4)) this.terrain.graves = this.terrain.graves.filter((g) => g.y <= this.water.level - 4);
    if (this.confetti > 0) {
      this.confetti--;
      const bv = baseView(this.game.aspect || 16 / 9), top = VH - bv.vh - 10;
      const cols = [this.winner.color, this.winner.light, PAL.GOLD, [255, 255, 255], [120, 220, 255]];
      for (let i = 0; i < 3; i++) this.addParticle(new Particle(R.uniform(0, VW), top + R.uniform(-20, 0), R.pick(cols), 'confetti', 1.6, [Math.PI * 0.3, Math.PI * 0.7]));
    }
    if (this.muzzleFrames > 0) this.muzzleFrames--;
    this.shake *= 0.88;
    if (this.shake < 0.25) this.shake = 0;
    this.flash *= 0.84;
    if (this.flash < 0.004) this.flash = 0;
    if (this.hitPulse > 0) this.hitPulse--;
    if (this.banner.timer > 0) this.banner.timer--;
    this.updateCamera();
    if (this.phase === 'flight') {
      // a mine stuck in a wall is inert - it must not hold the turn open forever
      const live = this.projectiles.some((p) => !(p.kind === 'mine' && p.stuck));
      if (!live && !this.planes.length) {
        if (this.settle <= 0) this.settle = 26;
        else {
          const calm = !this.deaths.length && this.worms.every((w) => !w.alive || w.grounded);
          this.settleGuard--;
          if (calm || this.settleGuard <= 0) {
            if (--this.settle <= 0) { this.checkVictory(); if (this.phase !== 'over') this.nextTurn(); }
          }
        }
      }
    } else if (this.phase === 'resolve') {
      if (--this.settle <= 0) { this.checkVictory(); if (this.phase !== 'over') this.nextTurn(); }
    }
  }

  separateWorms() {
    const ws = this.worms;
    for (let i = 0; i < ws.length; i++) {
      const a = ws[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < ws.length; j++) {
        const b = ws[j];
        if (!b.alive) continue;
        const dx = b.x - a.x, dy = b.y - a.y, d = hypot(dx, dy), minD = a.radius + b.radius - 3;
        if (d < minD && d > 0.001) {
          const push = (minD - d) * 0.5, ux = dx / d, uy = dy / d;
          a.shift(this, -ux * push); b.shift(this, ux * push);
          a.y -= uy * push * 0.4; b.y += uy * push * 0.4;
        }
      }
    }
  }

  // ----------------------------------------------------------- player input --
  humanControl(inp) {
    const w = this.active;
    if (!w || inp.frozen) return;            // weapon picker open: the clock waits
    const dx = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
    if (dx) w.tryMove(this, dx);
    if (this.weapon === 'airstrike') {
      if (inp.aimLeft) this.airX = clamp(this.airX - 5, 14, VW - 14);
      if (inp.aimRight) this.airX = clamp(this.airX + 5, 14, VW - 14);
    } else {
      if (inp.aimLeft) w.angle = clamp(w.angle + 1.15, -20, 89);
      if (inp.aimRight) w.angle = clamp(w.angle - 1.15, -20, 89);
    }
    if (inp.powerUp) w.power = clamp(w.power + 0.22, 3, 25);
    if (inp.powerDown) w.power = clamp(w.power - 0.22, 3, 25);
    if (--this.turnFrames <= 0) this.endTurn('TIME UP');
  }

  action(a) {
    const w = this.active;
    if (this.phase === 'aim' && w) {
      if (a === 'fire') this.fire();
      else if (a === 'jump') w.jump(this);
      else if (a === 'turn') w.facing = -w.facing;
      else if (a === 'skip') this.endTurn('TURN SKIPPED');
      else if (a === 'fart') this.fart();
      else if (a === 'mines') this.detonateMines();
      else if (a === 'cycle') this.cycleWeapon(1);
      else if (a === 'cycle-') this.cycleWeapon(-1);
      else if (a.startsWith('weapon:')) this.selectWeapon(a.slice(7));
    } else if (this.phase === 'flight' && a === 'mines') {
      this.detonateMines();
    }
  }

  /** Point the shot at a world position (mouse / finger). */
  aimAt(mx, my) {
    const w = this.active;
    if (!w || this.phase !== 'aim') return;
    if (this.weapon === 'airstrike') {
      this.airX = clamp(mx, 14, VW - 14);
      if (Math.abs(mx - w.x) > 6) w.facing = mx >= w.x ? 1 : -1;
      return;
    }
    if ((mx - w.x) * w.facing < -6) w.facing = -w.facing;
    const dx = (mx - w.x) * w.facing, dy = my - (w.y - 8);
    w.angle = clamp(Math.atan2(-dy, Math.max(dx, 0.001)) * 180 / Math.PI, -20, 89);
    w.power = clamp(hypot(mx - w.x, my - w.y) / 9, 3, 25);
  }

  aimNudge(dangle, dpower) {
    const w = this.active;
    if (!w || this.phase !== 'aim') return;
    w.angle = clamp(w.angle + dangle, -20, 89);
    w.power = clamp(w.power + dpower, 3, 25);
  }

  // ---------------------------------------------------------------- camera --
  /** Cinematic follow: zooms in on whatever is flying, then eases back out. */
  updateCamera() {
    const bv = baseView(this.game.aspect || 16 / 9);
    let focus = null, zoom = 1;
    if (this.settings.get('zoom', true)) {
      let pr = null;
      for (const p of this.projectiles) { if (p.kind === 'mine' && p.stuck) continue; if (!pr || p.t > pr.t) pr = p; }
      if (pr) { focus = [pr.x, pr.y]; zoom = (pr.kind === 'bounce' && pr.stuck) ? 1.10 : (pr.kind === 'pellet' ? 1.08 : 1.15); }
      if (!focus && this.planes.length) { focus = [this.planes[0].x, Math.max(150, this.planes[0].y + 70)]; zoom = 1.05; }
      if (!focus && this.deaths.length) { const d = this.deaths[this.deaths.length - 1]; focus = [d.x, d.y - 24]; zoom = 1.08; }
    }
    const uz = this.userZoom;
    if (focus) zoom = Math.max(zoom, uz);
    else if (uz > 1.02 && this.active && this.active.alive && this.phase !== 'over') {
      focus = [this.active.x + this.camOff[0], this.active.y - 60 / uz + this.camOff[1]];
      zoom = uz;
    }
    if (!focus) {
      this.cam.z = approach(this.cam.z, Math.max(1, uz), 0.06);
      this.cam.x = approach(this.cam.x, VW / 2 + this.camOff[0], 0.08);
      this.cam.y = approach(this.cam.y, VH - bv.vh / 2 + this.camOff[1], 0.08);
      return;
    }
    this.cam.z = approach(this.cam.z, zoom, 0.06);
    this.cam.x = approach(this.cam.x, clamp(focus[0], 0, VW), 0.09);
    this.cam.y = approach(this.cam.y, clamp(focus[1], CAM_TOP, VH), 0.09);
  }
}

// ======================================================================= cpu ===
const AI_GRIDS = { easy: [9.0, 3.0], normal: [5.0, 2.0], hard: [2.5, 1.0] };

function mkCombos(facing, aLo, aHi, aStep, pLo, pHi, pStep) {
  const out = [];
  for (let a = aLo; a <= aHi + 1e-6; a += aStep) for (let p = pLo; p <= pHi + 1e-6; p += pStep) out.push([facing, Math.round(a * 100) / 100, Math.round(p * 100) / 100]);
  return out;
}

class AIController {
  constructor(m, difficulty) {
    this.m = m;
    this.diff = AI_GRIDS[difficulty] ? difficulty : 'normal';
    [this.aStep, this.pStep] = AI_GRIDS[this.diff];
    this.plan = null; this.combos = []; this.ci = 0; this.best = null;
    this.fireIn = 0; this.wait = 0; this.moveDir = 0; this.moveFor = 0; this.repositioned = 0;
    this.weapon = 'bazooka'; this.state = 'plan'; this.stage = 1;
  }

  enemies() { const w = this.m.active; return this.m.worms.filter((e) => e.alive && e.team !== w.team); }
  nearestEnemy() {
    const w = this.m.active;
    let best = null;
    for (const e of this.enemies()) if (!best || Math.abs(e.x - w.x) < Math.abs(best.x - w.x)) best = e;
    return best;
  }

  think() {
    const m = this.m, w = m.active;
    this.state = 'plan'; this.stage = 1; this.ci = 0; this.best = null; this.combos = []; this.plan = null;
    const enemies = this.enemies();
    if (!enemies.length) { m.endTurn(); return; }
    const team = w.team, has = (k) => (team.ammo[k] || 0) > 0;
    const nearest = this.nearestEnemy(), dist = Math.abs(nearest.x - w.x);
    let weapon = 'bazooka';
    if (this.diff !== 'easy' && dist < 36 && Math.abs(nearest.y - w.y) < 22 && has('chop') && Math.random() < 0.8) weapon = 'chop';
    else if (this.diff === 'hard' && dist < 150 && has('shotgun')) weapon = 'shotgun';
    else if (dist > 460 && has('airstrike') && Math.random() < 0.5) weapon = 'airstrike';
    else if (Math.random() < (this.diff === 'hard' ? 0.35 : 0.12) && has('grenade')) weapon = 'grenade';
    else if (this.diff !== 'easy' && Math.random() < 0.15 && has('cluster')) weapon = 'cluster';
    m.selectWeapon(weapon, true);
    this.weapon = m.weapon;
    if (this.weapon === 'chop') {
      this.plan = [nearest.x >= w.x ? 1 : -1, 20, w.power];
      this.state = 'aim'; this.fireIn = 30; this.wait = 24;
      return;
    }
    if (this.weapon === 'airstrike') {
      const target = enemies.reduce((a, e) => (e.health < a.health ? e : a));
      m.airX = clamp(target.x + R.gauss(0, ({ easy: 90, normal: 40, hard: 14 })[this.diff]), 20, VW - 20);
      this.plan = [m.airX >= w.x ? 1 : -1, w.angle, w.power];
      this.state = 'aim'; this.fireIn = 40; this.wait = 36;
      return;
    }
    this.coarseA = Math.max(3, this.aStep * 2.2);
    this.coarseP = Math.max(1.2, this.pStep * 2.2);
    const toward = nearest.x >= w.x ? 1 : -1;
    this.combos = mkCombos(toward, -12, 88, this.coarseA, 4, 25, this.coarseP).concat(mkCombos(-toward, -12, 88, this.coarseA, 4, 25, this.coarseP));
    if (Math.random() < 0.5) this.combos.reverse();
    this.state = 'search';
  }

  scoreShot(facing, angle, power) {
    const m = this.m, w = m.active;
    const hit = m.simPath(w, facing, angle, power, this.weapon, this.stage === 1 ? 150 : 280, 3);
    const spec = WEAPONS[this.weapon];
    const radius = spec.radius || 40, maxdmg = spec.damage || 30;
    let score = 0;
    if (hit.kind === 'worm' && hit.worm) score += hit.worm.team !== w.team ? 55 : -70;
    if (this.weapon === 'shotgun') {
      for (const e of m.worms) {
        if (!e.alive) continue;
        const d = hypot(e.x - hit.x, e.y - hit.y);
        if (d < 40) score += (e.team !== w.team ? 42 : -58) * (1 - d / 40);
      }
    } else {
      const reach = radius + 30;
      for (const e of m.worms) {
        if (!e.alive) continue;
        const d = hypot(e.x - hit.x, e.y - hit.y);
        if (d < reach) {
          const frac = 1 - d / reach, dmg = maxdmg * frac * frac * 1.15;
          if (e === w) score -= dmg * 1.35;
          else if (e.team === w.team) score -= dmg * 0.95;
          else { score += dmg; if (e.health - dmg <= 0) score += 60; }
        }
      }
    }
    if (hit.kind === 'off' || hit.kind === 'timeout') score -= 26;
    if (hit.kind === 'water') score -= 10;
    if (hit.kind === 'rest') score += 4;
    if (m.terrain.heightAt(w.x) > m.water.level - 26) score -= 18;
    return score;
  }

  step() {
    const m = this.m, w = m.active;
    if (this.state === 'search') {
      let budget = this.diff === 'hard' ? 16 : 20;
      while (budget-- > 0 && this.ci < this.combos.length) {
        const [f, a, p] = this.combos[this.ci++];
        const sc = this.scoreShot(f, a, p);
        if (!this.best || sc > this.best[0]) this.best = [sc, f, a, p];
      }
      if (this.ci < this.combos.length) return;
      if (this.stage === 1 && this.best) {
        const [, bf, ba, bp] = this.best;
        this.combos = mkCombos(bf, clamp(ba - this.coarseA, -15, 88), clamp(ba + this.coarseA, -15, 88), Math.max(1, this.aStep * 0.5),
          clamp(bp - this.coarseP, 3, 25), clamp(bp + this.coarseP, 3, 25), Math.max(0.4, this.pStep * 0.5));
        this.stage = 2; this.ci = 0;
        return;
      }
      if (!this.best) this.plan = [w.facing, R.uniform(25, 70), R.uniform(8, 20)];
      else {
        const ea = R.gauss(0, ({ easy: 7.0, normal: 2.6, hard: 0.9 })[this.diff]);
        const ep = R.gauss(0, ({ easy: 2.4, normal: 1.0, hard: 0.35 })[this.diff]);
        this.plan = [this.best[1], clamp(this.best[2] + ea, -15, 88), clamp(this.best[3] + ep, 4, 25)];
      }
      if (this.best && this.best[0] < 16 && this.repositioned < 2 && w.grounded && m.turnFrames > 200) {
        const nearest = this.nearestEnemy();
        if (nearest) { this.moveDir = nearest.x > w.x ? 1 : -1; this.moveFor = R.int(24, 50); this.state = 'reposition'; return; }
      }
      this.state = 'aim';
      this.fireIn = R.int(18, 42);
      this.wait = R.int(6, 16);
      return;
    }
    if (!this.plan) { this.think(); return; }
    const [tf, ta, tp] = this.plan;
    if (this.state === 'aim') {
      if (w.facing !== tf) w.facing = tf;
      const da = ta - w.angle, dp = tp - w.power;
      w.angle = clamp(w.angle + da * 0.28, -20, 89);
      w.power = clamp(w.power + dp * 0.28, 3, 25);
      if (this.wait > 0) { this.wait--; return; }
      this.fireIn--;
      if (this.fireIn <= 0 || (Math.abs(da) < 1.4 && Math.abs(dp) < 0.5)) {
        if (Math.abs(da) < 2 && Math.abs(dp) < 1) this.state = 'ready';
        else this.fireIn = 6;
      }
      return;
    }
    if (this.state === 'reposition') {
      this.moveFor--;
      const ahead = m.terrain.heightAt(w.x + this.moveDir * 10);
      if (ahead > m.water.level - 24 || !w.tryMove(m, this.moveDir)) {
        // blocked by a wall: hop it once, otherwise give up and shoot from here
        if (w.grounded && ahead <= m.water.level - 24 && !this.hopped) { this.hopped = true; w.facing = this.moveDir; w.jump(m); }
        else this.moveFor = 0;
      }
      if (this.moveFor <= 0 && w.grounded) { this.repositioned++; this.hopped = false; this.think(); }
      return;
    }
    if (this.state === 'ready') m.fire();
  }

  forceFire() {
    const w = this.m.active;
    if (this.best) this.plan = [this.best[1], clamp(this.best[2], -15, 88), clamp(this.best[3], 4, 25)];
    else if (!this.plan) this.plan = [w.facing, R.uniform(30, 70), R.uniform(9, 21)];
    const [f, a, p] = this.plan;
    w.facing = f; w.angle = a; w.power = p;
    this.state = 'ready';
  }
}
