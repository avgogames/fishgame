/**
 * All sound is synthesized with the Web Audio API: no audio files to host or
 * license, and it loads instantly.
 *
 * Graph:  music voices ─► musicBus (lowpass, "underwater") ─► musicGain ─┐
 *         sfx voices ─► panner ─► sfxGain ───────────────────────────────┼─► master ─► out
 *         both send into a generated reverb ─────────────────────────────┘
 *
 * Browsers only allow audio after a user gesture, so nothing plays until unlock().
 */
const STORE_KEY = 'fishtank.sound';
const midi = (n) => 440 * 2 ** ((n - 69) / 12);

// Calm progression (Cmaj7 → Am9 → Fmaj7 → G6) and a pentatonic melody scale.
const CHORDS = [[48, 55, 59, 64], [45, 52, 59, 60], [41, 48, 52, 57], [43, 50, 55, 59]];
const MELODY = [72, 74, 76, 79, 81, 84, 86];
const CHORD_SECONDS = 8;

export class SoundEngine {
  constructor({ musicDefault = true } = {}) {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}');
    this.musicOn = saved.music ?? musicDefault;
    this.sfxOn = saved.sfx ?? true;
    this.ctx = null;
    this.last = {};               // per-sound throttle timestamps
  }

  get unlocked() { return Boolean(this.ctx); }

  /** Call from a user gesture. Safe to call repeatedly. */
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const Ctx = window.AudioContext ?? window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = this.ctx = new Ctx();

    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.#impulse(2.8);
    const wet = ctx.createGain(); wet.gain.value = 0.5;
    this.reverb.connect(wet).connect(this.master);

    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = 0;
    this.musicGain.connect(this.master);
    this.musicBus = ctx.createBiquadFilter();
    this.musicBus.type = 'lowpass'; this.musicBus.frequency.value = 1600;
    this.musicBus.connect(this.musicGain);
    const musicSend = ctx.createGain(); musicSend.gain.value = 0.6;
    this.musicBus.connect(musicSend).connect(this.reverb);

    this.sfxGain = ctx.createGain();
    this.sfxGain.gain.value = this.sfxOn ? 1 : 0;
    this.sfxGain.connect(this.master);
    const sfxSend = ctx.createGain(); sfxSend.gain.value = 0.25;
    this.sfxGain.connect(sfxSend).connect(this.reverb);

    this.noise = this.#noiseBuffer(2);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) ctx.suspend(); else ctx.resume();
    });
    if (this.musicOn) this.#startMusic();
  }

  setMusic(on) {
    this.musicOn = on; this.#save();
    if (!this.ctx) return;
    if (on) this.#startMusic(); else this.#stopMusic();
  }

  setSfx(on) {
    this.sfxOn = on; this.#save();
    if (this.ctx) this.sfxGain.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.05);
  }

  #save() { localStorage.setItem(STORE_KEY, JSON.stringify({ music: this.musicOn, sfx: this.sfxOn })); }

  /** True if this sound may play now (keeps busy tanks from turning into noise). */
  #allow(name, gapMs) {
    if (!this.ctx || !this.sfxOn || this.ctx.state !== 'running') return false;
    const now = performance.now();
    if (now - (this.last[name] ?? 0) < gapMs) return false;
    this.last[name] = now;
    return true;
  }

  #out(pan) {
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    p.connect(this.sfxGain);
    return p;
  }

  // ---------- sound effects ----------

  /** A bubbly "gulp": quick upward pitch blip, then a tiny second pop. */
  eat(pan = 0) {
    if (!this.#allow('eat', 60)) return;
    const { ctx } = this, t = ctx.currentTime, out = this.#out(pan);
    const base = 320 + Math.random() * 120;
    [[0, base, base * 2.6, 0.22], [0.07, base * 1.8, base * 3.4, 0.1]].forEach(([dt, f0, f1, vol]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(f0, t + dt);
      o.frequency.exponentialRampToValueAtTime(f1, t + dt + 0.09);
      g.gain.setValueAtTime(0.0001, t + dt);
      g.gain.exponentialRampToValueAtTime(vol, t + dt + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.14);
      o.connect(g).connect(out);
      o.start(t + dt); o.stop(t + dt + 0.16);
    });
  }

  /** A soft water "swish" when a fish turns or darts. Bigger fish sound lower. */
  swim(pan = 0, size = 1) {
    if (!this.#allow('swim', 450)) return;
    const { ctx } = this, t = ctx.currentTime, out = this.#out(pan);
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.Q.value = 1.4;
    const f = 900 / Math.max(0.6, size);
    bp.frequency.setValueAtTime(f * 0.5, t);
    bp.frequency.exponentialRampToValueAtTime(f * 1.6, t + 0.16);
    bp.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.38);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.11, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    src.connect(bp).connect(g).connect(out);
    src.start(t, Math.random()); src.stop(t + 0.45);
  }

  /** A rubbery underwater "bonk" when two fish collide. */
  bump(pan = 0, strength = 0.5) {
    if (!this.#allow('bump', 140)) return;
    const { ctx } = this, t = ctx.currentTime, out = this.#out(pan);
    const vol = 0.12 + Math.min(1, strength) * 0.25;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    const f0 = 170 + Math.random() * 60;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.45, t + 0.18);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + 0.27);
    // muffled thump of water
    const n = ctx.createBufferSource(), lp = ctx.createBiquadFilter(), ng = ctx.createGain();
    n.buffer = this.noise; lp.type = 'lowpass'; lp.frequency.value = 500;
    ng.gain.setValueAtTime(vol * 0.6, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    n.connect(lp).connect(ng).connect(out);
    n.start(t, Math.random()); n.stop(t + 0.13);
  }

  /** Light "plip" for food landing in the water. */
  drop(pan = 0) {
    if (!this.#allow('drop', 90)) return;
    const { ctx } = this, t = ctx.currentTime, out = this.#out(pan);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(1300, t);
    o.frequency.exponentialRampToValueAtTime(500, t + 0.07);
    g.gain.setValueAtTime(0.08, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + 0.1);
  }

  /** A predator's bite: sharp crunch plus a low snap. */
  chomp(pan = 0) {
    if (!this.#allow('chomp', 150)) return;
    const { ctx } = this, t = ctx.currentTime, out = this.#out(pan);
    for (const dt of [0, 0.09]) {
      const n = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      n.buffer = this.noise; bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 0.8;
      g.gain.setValueAtTime(0.3, t + dt);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.07);
      n.connect(bp).connect(g).connect(out);
      n.start(t + dt, Math.random()); n.stop(t + dt + 0.08);
    }
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(50, t + 0.15);
    g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + 0.2);
  }

  /** A sad, wobbly descending tone when a fish eats itself to death. */
  die(pan = 0) {
    if (!this.#allow('die', 400)) return;
    const { ctx } = this, t = ctx.currentTime, out = this.#out(pan);
    const o = ctx.createOscillator(), g = ctx.createGain();
    const lfo = ctx.createOscillator(), lfoGain = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(520, t);
    o.frequency.exponentialRampToValueAtTime(130, t + 1.1);
    lfo.frequency.value = 7; lfoGain.gain.value = 18;
    lfo.connect(lfoGain).connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.14, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
    o.connect(g).connect(out);
    o.start(t); lfo.start(t); o.stop(t + 1.25); lfo.stop(t + 1.25);
  }

  /** Leafy brush when a fish swims through a plant. */
  rustle(pan = 0) {
    if (!this.#allow('rustle', 700)) return;
    const { ctx } = this, t = ctx.currentTime, out = this.#out(pan);
    const n = ctx.createBufferSource(), hp = ctx.createBiquadFilter(), g = ctx.createGain();
    n.buffer = this.noise; hp.type = 'highpass'; hp.frequency.value = 2500;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.05, t + 0.1);
    g.gain.linearRampToValueAtTime(0.02, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    n.connect(hp).connect(g).connect(out);
    n.start(t, Math.random()); n.stop(t + 0.52);
  }

  /** Tiny clicky footsteps when a crab starts scuttling. */
  scuttle(pan = 0) {
    if (!this.#allow('scuttle', 900)) return;
    const { ctx } = this, t = ctx.currentTime, out = this.#out(pan);
    for (let i = 0; i < 5; i++) {
      const dt = i * 0.055, n = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      n.buffer = this.noise; bp.type = 'bandpass'; bp.frequency.value = 3200 + Math.random() * 800; bp.Q.value = 4;
      g.gain.setValueAtTime(0.1, t + dt);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.02);
      n.connect(bp).connect(g).connect(out);
      n.start(t + dt, Math.random()); n.stop(t + dt + 0.03);
    }
  }

  // ---------- generative background music ----------

  #startMusic() {
    const { ctx } = this;
    this.musicGain.gain.cancelScheduledValues(ctx.currentTime);
    this.musicGain.gain.setTargetAtTime(0.32, ctx.currentTime, 1.2);
    if (this.musicTimer) return;
    this.chordIdx = 0;
    this.nextChordAt = ctx.currentTime + 0.1;
    this.nextNoteAt = ctx.currentTime + 1.5;
    this.nextBubbleAt = ctx.currentTime + 3;
    this.#ambience();
    this.musicTimer = setInterval(() => this.#schedule(), 200);
  }

  #stopMusic() {
    const { ctx } = this;
    this.musicGain.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
    clearInterval(this.musicTimer);
    this.musicTimer = null;
    const amb = this.ambienceSrc;
    this.ambienceSrc = null;
    setTimeout(() => amb?.stop(), 2500);
  }

  /** Look-ahead scheduler: queues anything due in the next half second. */
  #schedule() {
    const horizon = this.ctx.currentTime + 0.5;
    while (this.nextChordAt < horizon) {
      this.#pad(CHORDS[this.chordIdx % CHORDS.length], this.nextChordAt, CHORD_SECONDS);
      this.chordIdx++;
      this.nextChordAt += CHORD_SECONDS;
    }
    while (this.nextNoteAt < horizon) {
      if (Math.random() < 0.65) this.#pluck(MELODY[Math.floor(Math.random() * MELODY.length)], this.nextNoteAt);
      this.nextNoteAt += [0.5, 0.75, 1, 1, 1.5, 2][Math.floor(Math.random() * 6)];
    }
    while (this.nextBubbleAt < horizon) {
      this.#musicBubble(this.nextBubbleAt);
      this.nextBubbleAt += 2 + Math.random() * 5;
    }
  }

  #pad(notes, t, dur) {
    const { ctx } = this;
    const end = t + dur + 3;                   // overlap with the next chord
    for (const n of notes) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.05, t + 2.5);
      g.gain.setValueAtTime(0.05, t + dur);
      g.gain.linearRampToValueAtTime(0.0001, end);
      g.connect(this.musicBus);
      for (const [type, detune] of [['sine', -6], ['triangle', 6]]) {
        const o = ctx.createOscillator();
        o.type = type; o.frequency.value = midi(n); o.detune.value = detune;
        o.connect(g); o.start(t); o.stop(end + 0.1);
      }
    }
  }

  #pluck(n, t) {
    const { ctx } = this;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = midi(n);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.06, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
    o.connect(g).connect(this.musicBus);
    o.start(t); o.stop(t + 1.9);
  }

  #musicBubble(t) {
    const { ctx } = this;
    const o = ctx.createOscillator(), g = ctx.createGain();
    const f = 500 + Math.random() * 400;
    o.type = 'sine';
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 2.2, t + 0.06);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.03, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    o.connect(g).connect(this.musicBus);
    o.start(t); o.stop(t + 0.1);
  }

  /** Low, filtered noise bed: the hum of a tank. */
  #ambience() {
    const { ctx } = this;
    const src = ctx.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260;
    const g = ctx.createGain(); g.gain.value = 0.18;
    src.connect(lp).connect(g).connect(this.musicGain);
    src.start();
    this.ambienceSrc = src;
  }

  // ---------- buffers ----------

  #noiseBuffer(seconds) {
    const { ctx } = this;
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  #impulse(seconds) {
    const { ctx } = this;
    const len = ctx.sampleRate * seconds;
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    return buf;
  }
}
