'use strict';
/* ============================================================================
   audio.js — every sound is synthesised in code (no audio files to download),
   ported from the pygame version, played through the Web Audio API.
   ============================================================================ */

const AR = 22050;                                  // synthesis sample rate
const nS = (d) => Math.max(1, Math.floor(AR * d));
function noiseGen(seed) { const r = new RNG(seed); return () => r.next() * 2 - 1; }
function clipBuf(a) { for (let i = 0; i < a.length; i++) a[i] = a[i] > 1 ? 1 : (a[i] < -1 ? -1 : a[i]); return a; }
function normBuf(a, peakTo) {
  let pk = 1e-6;
  for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > pk) pk = v; }
  const g = peakTo / pk;
  for (let i = 0; i < a.length; i++) a[i] *= g;
  return a;
}

function sfxExplosion(big) {
  const dur = big ? 1.15 : 0.62, n = nS(dur), rnd = noiseGen(12345), out = new Float32Array(n);
  let lp1 = 0, lp2 = 0, phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const env = big ? Math.exp(-2.6 * t) : Math.exp(-4.5 * t);
    phase += TAU * (110 - 78 * t) / AR;
    const rumble = Math.sin(phase) + 0.4 * Math.sin(phase * 2.7);
    const white = rnd();
    lp1 = lp1 * 0.90 + white * 0.10;
    lp2 = lp2 * 0.72 + lp1 * 0.28;
    const crack = white * Math.exp(-16 * t);
    let s = rumble * 0.55 + lp2 * 2.1 + crack * 0.5;
    if (big) s += Math.sin(i * TAU * 26 / AR) * 0.35 * Math.exp(-1.2 * t);
    out[i] = s * env * (big ? 1.15 : 0.95);
  }
  return clipBuf(out);
}

function sfxNoise(dur, fFrom, fTo, amp = 0.7, seed = 3, q = 0.9, attack = 0.02) {
  const n = nS(dur), rnd = noiseGen(seed), out = new Float32Array(n);
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    lp = lp * q + rnd() * (1 - q);
    const cutoff = fFrom + (fTo - fFrom) * t;
    lp = lp * 0.7 + lp * 0.3 * Math.sin(TAU * cutoff * t * 0.5);
    const env = Math.exp(-4 * t) * Math.min(1, t / Math.max(attack, 1e-3));
    out[i] = lp * amp * env;
  }
  return clipBuf(out);
}

function sfxTone(dur, fFrom, fTo, amp = 0.55, wave = 'sine', vib = 0, vibRate = 0, decay = 4, harmonics = 1, attack = 0.01, seed = 1) {
  const n = nS(dur), rnd = noiseGen(seed), out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    let f = fFrom + (fTo - fFrom) * t;
    if (vib) f *= 1 + vib * Math.sin(TAU * vibRate * t);
    phase += TAU * f / AR;
    let v = 0;
    for (let hk = 1; hk <= harmonics; hk++) {
      const gain = hk === 1 ? 1 : 0.4 / hk;
      const s = Math.sin(phase * hk);
      if (wave === 'square') v += gain * (s >= 0 ? 1 : -1);
      else if (wave === 'tri') v += gain * (2 / Math.PI) * Math.asin(s);
      else v += gain * s;
    }
    const env = Math.exp(-decay * t) * Math.min(1, t / Math.max(attack, 1e-3));
    out[i] = v * env * amp + rnd() * 0.02 * env;
  }
  return clipBuf(out);
}

function sfxNotes(notes, dur, amp = 0.42, wave = 'tri', decay = 4) {
  const n = nS(dur), out = new Float32Array(n);
  for (const [start, freq, len0] of notes) {
    const s0 = Math.floor(start * AR), ln = Math.max(0.03, len0), nn = Math.floor(ln * AR);
    let phase = 0;
    for (let k = 0; k < nn; k++) {
      const i = s0 + k;
      if (i >= n) break;
      const t = k / nn;
      const env = Math.exp(-decay * t) * Math.min(1, t * 60);
      const v = wave === 'sine' ? Math.sin(phase) : Math.sin(phase) + 0.45 * Math.sin(phase * 2) + 0.2 * Math.sin(phase * 3);
      phase += TAU * freq / AR;
      out[i] += v * env * amp;
    }
  }
  return normBuf(out, 0.8);
}

function sfxFart(seed) {
  const rnd = noiseGen(seed), n = nS(0.42), out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const f = 90 + 40 * Math.sin(t * 24) + rnd() * 8;
    phase += TAU * f / AR;
    const env = Math.exp(-3.2 * t) * Math.min(1, t * 40);
    out[i] = (Math.sin(phase) + 0.5 * Math.sin(2 * phase)) * env * 0.55;
  }
  return clipBuf(out);
}

function sfxDrown() {
  const n = nS(0.7), out = new Float32Array(n);
  [0.0, 0.16, 0.31, 0.45].forEach((start, j) => {
    const s0 = Math.floor(start * AR), nn = Math.floor(0.11 * AR);
    for (let k = 0; k < nn; k++) {
      const i = s0 + k;
      if (i >= n) break;
      const t = k / nn, f = 300 + 500 * t + j * 60;
      out[i] += Math.sin(TAU * f * k / AR) * Math.sin(Math.PI * t) * 0.4;
    }
  });
  for (let i = 0; i < n; i++) out[i] *= 0.8;
  return out;
}

function sfxPlane() {
  const n = nS(2.6), out = new Float32Array(n), rnd = noiseGen(5);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const f = 78 + 16 * Math.sin(TAU * 3.1 * t);
    phase += TAU * f / AR;
    const body = Math.sin(phase) + 0.6 * Math.sin(2 * phase) + 0.35 * Math.sin(3 * phase);
    const chop = 0.5 * ((Math.floor(i / (AR / 22)) % 2) ? 1 : -1);
    const env = Math.min(1, t * 3) * Math.min(1, (1 - t) * 3);
    out[i] = (body * 0.5 + chop * 0.18 + rnd() * 0.1) * env * 0.6;
  }
  return clipBuf(out);
}

function sfxSiren() {
  const n = nS(1.6), out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const f = 520 + 260 * Math.sin(TAU * 1.6 * t);
    phase += TAU * f / AR;
    const env = Math.min(1, t * 6) * Math.min(1, (1 - t) * 4);
    out[i] = (Math.sin(phase) + 0.3 * Math.sin(2 * phase)) * env * 0.35;
  }
  return out;
}

function sfxWhistle() {
  const n = nS(0.9), out = new Float32Array(n), rnd = noiseGen(31);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const f = 2100 - 1300 * t + rnd() * 30;
    phase += TAU * f / AR;
    const env = Math.min(1, t * 8) * (1 - t * 0.6);
    out[i] = (Math.sin(phase) + 0.25 * rnd()) * env * 0.3;
  }
  return out;
}

function sfxMuzzle(big) {
  const dur = big ? 0.24 : 0.16, n = nS(dur), rnd = noiseGen(99), out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    phase += TAU * (240 - 150 * t) / AR;
    const pop = Math.exp(-22 * t);
    const crackle = rnd() * Math.exp(-7 * t);
    const env = Math.min(1, t * 90);
    out[i] = (Math.sin(phase) * 0.7 * pop + crackle * 0.85) * env * (big ? 0.95 : 0.7);
  }
  return clipBuf(out);
}

const SFX_BUILDERS = {
  explode_small: () => sfxExplosion(false),
  explode_big: () => sfxExplosion(true),
  muzzle: () => sfxMuzzle(false),
  shotgun: () => sfxMuzzle(true),
  bounce: () => sfxTone(0.09, 320, 150, 0.45, 'sine', 0, 0, 12),
  ricochet: () => sfxTone(0.28, 2100, 380, 0.35, 'sine', 0.5, 26, 9),
  splash: () => sfxNoise(0.5, 900, 120, 0.85, 8, 0.55),
  drown: sfxDrown,
  whistle: sfxWhistle,
  beep: () => sfxTone(0.07, 1400, 1400, 0.3, 'square', 0, 0, 9),
  beep_hi: () => sfxTone(0.07, 1900, 1900, 0.3, 'square', 0, 0, 9),
  plane: sfxPlane,
  siren: sfxSiren,
  heal: () => sfxNotes([[0, 660, 0.16], [0.10, 880, 0.16], [0.20, 1320, 0.34]], 0.6, 0.5, 'tri', 5),
  bell: () => sfxNotes([[0, 990, 0.5], [0, 1480, 0.35], [0.14, 1980, 0.6]], 0.9, 0.42, 'sine', 3.2),
  win: () => sfxNotes([[523, 0], [659, 0.13], [784, 0.26], [1047, 0.39], [784, 0.55], [1047, 0.68], [1319, 0.82]]
    .map(([f, t]) => [t, f, 0.42]), 1.6, 0.5, 'tri', 2.6),
  click: () => sfxTone(0.05, 1250, 900, 0.35, 'square', 0, 0, 22),
  swoosh: () => sfxNoise(0.22, 400, 2600, 0.45, 17, 0.6),
  fart: () => sfxFart(7), fart2: () => sfxFart(91), fart3: () => sfxFart(4242),
  thump: () => sfxTone(0.18, 180, 60, 0.7, 'sine', 0, 0, 14),
  hurt: () => sfxTone(0.34, 620, 180, 0.5, 'sine', 0.6, 17, 6),
  jump: () => sfxTone(0.12, 300, 560, 0.28, 'sine', 0, 0, 9),
};

// small random pitch spread keeps repeated sounds from sounding mechanical
const PITCH_SPREAD = { explode_small: 0.08, explode_big: 0.05, bounce: 0.12, muzzle: 0.06, thump: 0.1, hurt: 0.1, splash: 0.08, click: 0.04 };

// ------------------------------------------------------------- the theme ---
// A 16-bar heroic loop in A minor (i - VI - III - VII ... V), built from the same
// pad / bass / arpeggio / kick voices as the original, rendered one bar per tick.
function* themeRenderer() {
  const bpm = 104, spb = 60 / bpm, barLen = 4 * spb, bars = 16;
  const total = Math.floor(bars * barLen * AR);
  const tail = Math.floor(1.2 * AR);
  const out = new Float32Array(total + tail);
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const CH = {
    Am: { bass: 45, notes: [57, 60, 64, 67] }, F: { bass: 41, notes: [53, 57, 60, 64] },
    C: { bass: 48, notes: [55, 60, 64, 67] }, G: { bass: 43, notes: [55, 59, 62, 65] },
    E: { bass: 40, notes: [56, 59, 64, 68] }, Dm: { bass: 38, notes: [53, 57, 62, 65] },
  };
  const PROG = ['Am', 'F', 'C', 'G', 'Am', 'F', 'G', 'E', 'F', 'G', 'Am', 'Am', 'Dm', 'G', 'E', 'E'];
  // lead melody for the second half: [bar, beat, midi, beats]
  const LEAD = [
    [8, 0, 72, 2], [8, 2, 69, 1], [8, 3, 72, 1], [9, 0, 74, 2], [9, 2, 71, 1], [9, 3, 74, 1],
    [10, 0, 76, 3], [10, 3, 72, 1], [11, 0, 76, 1], [11, 1, 74, 1], [11, 2, 72, 1], [11, 3, 71, 1],
    [12, 0, 74, 2], [12, 2, 77, 2], [13, 0, 79, 2], [13, 2, 74, 2], [14, 0, 76, 3], [14, 3, 71, 1],
    [15, 0, 68, 2], [15, 2, 71, 1], [15, 3, 76, 1],
  ];
  const ARP = [0, 1, 2, 3, 2, 1, 2, 3];
  function add(start, dur, freq, amp, kind) {
    const s0 = Math.floor(start * AR), nn = Math.floor(dur * AR);
    let phase = 0;
    const inc = TAU * freq / AR;
    for (let k = 0; k < nn; k++) {
      const i = s0 + k;
      if (i >= out.length) break;
      const t = k / nn;
      if (kind === 'kick') {
        phase += TAU * (130 - 90 * t) / AR;
        out[i] += Math.sin(phase) * Math.exp(-6 * t) * amp * 0.9;
        continue;
      }
      let a, v;
      if (kind === 'pad') {
        a = Math.min(1, t * 30) * Math.exp(-2.2 * t);
        v = Math.sin(phase) * 0.7 + Math.sin(phase * 1.005) * 0.5 + Math.sin(phase * 2) * 0.25;
      } else if (kind === 'bass') {
        a = Math.min(1, t * 60) * Math.exp(-3.4 * t);
        v = Math.sin(phase) + 0.35 * Math.sin(2 * phase);
      } else if (kind === 'lead') {
        a = Math.min(1, t * 25) * (0.65 + 0.35 * Math.exp(-3 * t)) * Math.min(1, (1 - t) * 12);
        v = Math.sin(phase + 0.18 * Math.sin(k * TAU * 5.2 / AR)) + 0.3 * Math.sin(phase * 2) + 0.12 * Math.sin(phase * 3);
      } else { // arp
        a = Math.min(1, t * 60) * Math.exp(-3.4 * t);
        v = Math.sin(phase) + 0.5 * Math.sin(phase * 2) + 0.25 * Math.sin(phase * 3);
      }
      phase += inc;
      out[i] += v * a * amp;
    }
  }
  function hat(start, amp) {
    const s0 = Math.floor(start * AR), nn = Math.floor(0.05 * AR), r = noiseGen(s0 + 3);
    let prev = 0;
    for (let k = 0; k < nn; k++) {
      const i = s0 + k;
      if (i >= out.length) break;
      const w = r();
      const hp = w - prev; prev = w;
      out[i] += hp * Math.exp(-9 * k / nn) * amp;
    }
  }
  for (let b = 0; b < bars; b++) {
    const ch = CH[PROG[b]], t0 = b * barLen;
    for (const m of ch.notes) add(t0, barLen, hz(m), 0.05, 'pad');
    add(t0, 1.4 * spb, hz(ch.bass), 0.30, 'bass');
    add(t0 + 1.5 * spb, 0.5 * spb, hz(ch.bass + 12), 0.16, 'bass');
    add(t0 + 2 * spb, 1.4 * spb, hz(ch.bass), 0.26, 'bass');
    add(t0, 0.16, 70, 0.5, 'kick');
    add(t0 + 2 * spb, 0.16, 70, 0.42, 'kick');
    if (b >= 4) for (let s = 0; s < 4; s++) hat(t0 + (s + 0.5) * spb, b >= 8 ? 0.07 : 0.045);
    for (let s = 0; s < 8; s++) add(t0 + s * 0.5 * spb, 0.34 * spb, hz(ch.notes[ARP[s]] + 12), b >= 8 ? 0.075 : 0.11, 'arp');
    for (const [lb, beat, m, beats] of LEAD) if (lb === b) add(t0 + beat * spb, beats * spb * 0.96, hz(m), 0.085, 'lead');
    yield b;
  }
  // fold the tail into the start so the loop is seamless, then a light echo
  for (let i = 0; i < tail; i++) out[i] += out[total + i];
  const loop = out.subarray(0, total);
  const echo = Math.floor(0.288 * AR);
  const dry = loop.slice();
  for (let i = 0; i < total; i++) loop[i] += dry[(i - echo + total) % total] * 0.22;
  normBuf(loop, 0.62);
  return loop;
}

// ----------------------------------------------------------------- player ---
class AudioSys {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.ready = false;
    this.buffers = {};
    this.lastPlay = {};
    this.voices = 0;
    this.musicBuf = null;
    this.musicSrc = null;
    this.musicWanted = false;
    this.duck = 1;
  }

  /** Must be called from a user gesture (browsers block audio until then). */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { this.ctx = new AC(); } catch (e) { return; }
      const c = this.ctx;
      this.comp = c.createDynamicsCompressor();
      this.comp.threshold.value = -10; this.comp.knee.value = 12; this.comp.ratio.value = 6;
      this.comp.connect(c.destination);
      this.sfxGain = c.createGain(); this.sfxGain.connect(this.comp);
      this.musicGain = c.createGain(); this.musicGain.connect(this.comp);
      for (const name in SFX_BUILDERS) {
        try {
          const data = SFX_BUILDERS[name]();
          const buf = c.createBuffer(1, data.length, AR);
          buf.getChannelData(0).set(data);
          this.buffers[name] = buf;
        } catch (e) { /* skip a broken sound rather than lose audio */ }
      }
      this.ready = true;
      this.applyVolumes();
      this.buildMusic();
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }

  buildMusic() {
    const gen = themeRenderer();
    const step = () => {
      const r = gen.next();
      if (!r.done) { setTimeout(step, 16); return; }
      const buf = this.ctx.createBuffer(1, r.value.length, AR);
      buf.getChannelData(0).set(r.value);
      this.musicBuf = buf;
      if (this.musicWanted) this.startMusic();
    };
    setTimeout(step, 30);
  }

  applyVolumes() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.sfxGain.gain.setTargetAtTime(clamp(+this.settings.get('sfx', 0.8), 0, 1), t, 0.02);
    this.musicGain.gain.setTargetAtTime(clamp(+this.settings.get('music', 0.5), 0, 1) * 0.85 * this.duck, t, 0.25);
  }

  setDuck(level) { this.duck = level; this.applyVolumes(); }

  play(name, vol = 1) {
    if (!this.ready || this.ctx.state !== 'running') return;
    if (name === 'fart') name = R.pick(['fart', 'fart2', 'fart3']);
    const buf = this.buffers[name];
    if (!buf) return;
    const now = this.ctx.currentTime;
    if (now - (this.lastPlay[name] || -1) < 0.03 || this.voices >= 18) return;
    this.lastPlay[name] = now;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const spread = PITCH_SPREAD[name];
    if (spread) src.playbackRate.value = 1 + (Math.random() * 2 - 1) * spread;
    const g = this.ctx.createGain();
    g.gain.value = clamp(vol, 0, 1.5);
    src.connect(g); g.connect(this.sfxGain);
    this.voices++;
    src.onended = () => { this.voices--; try { g.disconnect(); } catch (e) { /* ignore */ } };
    src.start();
  }

  startMusic() {
    this.musicWanted = true;
    if (!this.ready || !this.musicBuf || this.musicSrc) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.musicBuf;
    src.loop = true;
    src.connect(this.musicGain);
    src.start();
    this.musicSrc = src;
  }

  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {}); }
  resume() { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); }
}

const SILENT_AUDIO = { play() {}, ready: false };
