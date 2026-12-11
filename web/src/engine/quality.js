// Graphics quality model (pure, no DOM): presets, per-category levels, resolved render parameters, auto-downgrade.
// Levels: 0 = low, 1 = medium, 2 = high.
export const PRESETS = {
  low:  { shadows: 0, viewDist: 0, effects: 0, lighting: 0, scale: 0.6 },
  med:  { shadows: 1, viewDist: 1, effects: 1, lighting: 1, scale: 0.85 },
  high: { shadows: 2, viewDist: 2, effects: 2, lighting: 2, scale: 1 },
};
const SHADOW = [{ size: 512, pcf: 1 }, { size: 1024, pcf: 4 }, { size: 2048, pcf: 8 }];
const clampLevel = v => Math.max(0, Math.min(2, Number.isInteger(v) ? v : 1));

export function defaultSettings({ mobile = false } = {}) {
  return { preset: mobile ? 'med' : 'high', auto: mobile, ...PRESETS[mobile ? 'med' : 'high'], volume: 0.8 };
}
export function applyPreset(s, name) { return { ...s, ...PRESETS[name], preset: name, auto: false }; }
export function setCategory(s, key, level) { return { ...s, [key]: clampLevel(level), preset: 'custom', auto: false }; }
export function sanitize(raw, fallback) {
  const d = fallback || defaultSettings();
  if (!raw || typeof raw !== 'object') return d;
  const o = { ...d };
  for (const k of ['shadows', 'viewDist', 'effects', 'lighting']) if (k in raw) o[k] = clampLevel(raw[k]);
  if (typeof raw.scale === 'number' && raw.scale >= 0.4 && raw.scale <= 1) o.scale = raw.scale;
  if (typeof raw.volume === 'number' && raw.volume >= 0 && raw.volume <= 1) o.volume = raw.volume;
  if (typeof raw.auto === 'boolean') o.auto = raw.auto;
  o.preset = ['low', 'med', 'high', 'custom'].includes(raw.preset) ? raw.preset : d.preset;
  return o;
}
export function parseSettings(json, fallback) { try { return sanitize(JSON.parse(json), fallback); } catch (e) { return fallback || defaultSettings(); } }

// Settings -> concrete renderer parameters.
export function resolve(s) {
  return {
    shadowSize: SHADOW[s.shadows].size, pcf: SHADOW[s.shadows].pcf,
    far: [14, 26, 48][s.viewDist],                 // view distance (m): far plane, chunk culling, fog fade
    post: s.effects > 0, bloomDiv: s.effects === 2 ? 2 : 4, grain: s.effects === 2, chroma: s.effects === 2,
    dust: [0, 90, 240][s.effects],
    maxLights: [2, 3, 4][s.lighting], bump: [0, 0.5, 1][s.lighting], spec: s.lighting > 0,
    scale: s.scale,
  };
}

// Watches frame times and steps quality down when the device cannot keep up. Never steps up (avoids oscillation).
export class AutoQuality {
  constructor(settings, { slowMs = 26, window = 90, cooldown = 150 } = {}) { Object.assign(this, { s: settings, slowMs, window, cooldown, buf: [], since: 0 }); }
  sample(ms) {
    if (!this.s.auto || !(ms > 0) || ms > 500) return null;           // ignore tab-switch hitches
    this.buf.push(ms); if (this.buf.length > this.window) this.buf.shift(); this.since++;
    if (this.since < this.cooldown || this.buf.length < this.window) return null;
    if (this.buf.reduce((a, b) => a + b, 0) / this.buf.length <= this.slowMs) return null;
    const next = degrade(this.s); this.since = 0; this.buf = [];
    if (!next) return null; this.s = next; return next;
  }
}
// One step down: effects, then shadows, lighting, view distance, finally render scale.
export function degrade(s) {
  for (const k of ['effects', 'shadows', 'lighting', 'viewDist']) if (s[k] > 0) return { ...s, [k]: s[k] - 1, preset: 'custom' };
  return s.scale > 0.5 ? { ...s, scale: Math.round((s.scale - 0.1) * 100) / 100, preset: 'custom' } : null;
}
