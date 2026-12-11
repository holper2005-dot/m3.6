import { BASE, SOUNDS, BUS_GAIN, uniqueFiles } from './manifest.js';

// Distance -> gain. 1 inside `ref`, smoothly falling to 0 at `max`.
export function attenuation(d, ref = 1.5, max = 22, rolloff = 1.6) {
  if (d <= ref) return 1; if (d >= max) return 0;
  return ref / (ref + rolloff * (d - ref)) * (1 - (d - ref) / (max - ref));
}
const SMOOTH = 0.06, MAX_VOICES = 18;

// Web Audio wrapper: loads buffers (missing files are reported, never fatal), plays positional voices with
// distance attenuation, left/right panning, wall muffling, voice limits and smooth fades.
export class AudioEngine {
  constructor({ Ctx = globalThis.AudioContext || globalThis.webkitAudioContext, fetchFn = globalThis.fetch && globalThis.fetch.bind(globalThis), base = BASE, sounds = SOUNDS, rand = Math.random } = {}) {
    Object.assign(this, { Ctx, fetchFn, base, sounds, rand, buffers: new Map(), missing: [], voices: [], lastStart: new Map(), ready: false, ctx: null, dropped: 0 });
  }
  async init() {
    if (!this.Ctx) { this.missing = uniqueFiles(this.sounds); return false; }
    const c = this.ctx = new this.Ctx();
    this.master = c.createGain(); this.master.connect(c.destination); this.buses = {};
    for (const [b, g] of Object.entries(BUS_GAIN)) { const n = c.createGain(); n.gain.value = g; n.connect(this.master); this.buses[b] = n; }
    await Promise.all(uniqueFiles(this.sounds).map(async f => {
      try {
        const r = await this.fetchFn(this.base + f + '.wav'); if (!r.ok) throw new Error('HTTP ' + r.status);
        this.buffers.set(f, await c.decodeAudioData(await r.arrayBuffer()));
      } catch (e) { this.missing.push(f); }
    }));
    this.ready = true; return true;
  }
  resume() { return this.ctx && this.ctx.state !== 'running' ? this.ctx.resume() : null; }
  setVolume(v) { if (this.master) this.master.gain.setTargetAtTime(Math.max(0, Math.min(1, v)), this.ctx.currentTime, 0.1); }
  report() { return { total: uniqueFiles(this.sounds).length, loaded: this.buffers.size, missing: [...this.missing], voices: this.voices.length, dropped: this.dropped }; }

  setListener(pos, yaw, pitch) {
    this.lpos = pos; const l = this.ctx && this.ctx.listener; if (!l) return;
    const cp = Math.cos(pitch), f = [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
    if (l.positionX) { l.positionX.value = pos[0]; l.positionY.value = pos[1]; l.positionZ.value = pos[2]; l.forwardX.value = f[0]; l.forwardY.value = f[1]; l.forwardZ.value = f[2]; l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0; }
    else { l.setPosition(pos[0], pos[1], pos[2]); l.setOrientation(f[0], f[1], f[2], 0, 1, 0); }
  }
  _pick(def) {
    const have = def.files.filter(f => this.buffers.has(f)); if (!have.length) return null;
    let f = have[Math.floor(this.rand() * have.length)];
    if (have.length > 1 && f === def._last) f = have[(have.indexOf(f) + 1) % have.length];
    def._last = f; return f;
  }
  _gainFor(def, pos, gain, occluded) {
    const d = pos && this.lpos ? Math.hypot(pos[0] - this.lpos[0], pos[1] - this.lpos[1], pos[2] - this.lpos[2]) : 0;
    return def.gain * gain * (pos ? attenuation(d, def.ref) : 1) * (occluded ? 0.55 : 1);
  }
  _build(def, file, pos, gain, rate, occluded, loop) {
    const c = this.ctx, src = c.createBufferSource(), g = c.createGain(); src.buffer = this.buffers.get(file); src.loop = !!loop;
    src.playbackRate.value = rate; let tail = src;
    const v = { src, g, def, panner: null, filter: null, occluded };
    if (occluded) { v.filter = c.createBiquadFilter(); v.filter.type = 'lowpass'; v.filter.frequency.value = 650; src.connect(v.filter); tail = v.filter; }
    tail.connect(g); tail = g;
    if (pos) { const p = v.panner = c.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'linear'; p.rolloffFactor = 0; this._pos(p, pos); g.connect(p); tail = p; }
    tail.connect(this.buses[def.bus] || this.master);
    g.gain.value = 0; if (!loop) g.gain.setTargetAtTime(this._gainFor(def, pos, gain, occluded), c.currentTime, 0.01);   // loops fade in slowly (startLoop)
    return v;
  }
  _pos(p, pos) { if (p.positionX) { p.positionX.value = pos[0]; p.positionY.value = pos[1]; p.positionZ.value = pos[2]; } else p.setPosition(pos[0], pos[1], pos[2]); }
  _release(v) { this.voices = this.voices.filter(x => x !== v); try { v.src.disconnect(); v.g.disconnect(); } catch (e) { /* already gone */ } }

  // Returns the voice, or null when the sound is missing / rate-limited / dropped by the voice cap.
  play(id, { pos = null, gain = 1, rate = 1, occluded = false } = {}) {
    const def = this.sounds[id]; if (!def || !this.ready) return null;
    const file = this._pick(def); if (!file) return null;
    const now = this.ctx.currentTime;
    if (now - (this.lastStart.get(id) ?? -1e9) < def.gap) { this.dropped++; return null; }
    const same = this.voices.filter(v => v.def === def);
    if (same.length >= def.max) { this.dropped++; return null; }
    if (this.voices.length >= MAX_VOICES) {
      const victim = this.voices.filter(v => !v.loop && v.def.prio < def.prio).sort((a, b) => a.def.prio - b.def.prio || a.t0 - b.t0)[0];
      if (!victim) { this.dropped++; return null; }
      victim.g.gain.setTargetAtTime(0, now, 0.02); this._release(victim);
    }
    const v = this._build(def, file, pos, gain, rate * (1 + (this.rand() - 0.5) * 0.08), occluded, false);
    v.t0 = now; v.id = id; this.voices.push(v); this.lastStart.set(id, now);
    v.src.onended = () => this._release(v); v.src.start(); return v;
  }
  // Looping sound with fade-in; handle.set({pos,gain}) follows a moving source, handle.stop(fade) fades out.
  startLoop(id, { pos = null, gain = 1, fade = 1.2 } = {}) {
    const def = this.sounds[id], file = def && this.ready ? this._pick(def) : null; if (!file) return null;
    const v = this._build(def, file, pos, gain, 1, false, true), c = this.ctx; v.loop = true; v.id = id; v.t0 = c.currentTime; this.voices.push(v);
    v.g.gain.setTargetAtTime(this._gainFor(def, pos, gain, false), c.currentTime, fade / 3); v.src.start();
    return {
      voice: v,
      set: ({ pos: p = pos, gain: gn = gain } = {}) => { pos = p; gain = gn; if (v.panner && p) this._pos(v.panner, p); v.g.gain.setTargetAtTime(this._gainFor(def, p, gn, false), c.currentTime, SMOOTH * 3); },
      stop: (f = fade) => { v.stopping = true; v.g.gain.setTargetAtTime(0, c.currentTime, f / 3); try { v.src.stop(c.currentTime + f * 1.5); } catch (e) { /* not started */ } setTimeout(() => this._release(v), f * 1600); },
    };
  }
}
