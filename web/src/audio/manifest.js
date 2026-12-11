// Sound table: id -> variants (files in assets/audio, no extension), mixer bus, base gain, voice limits.
// max = simultaneous voices of this sound, gap = minimum seconds between starts, ref = full-volume radius (m),
// prio = who survives when the global voice cap is hit (higher wins).
export const BASE = 'assets/audio/';
const w = (n, k) => Array.from({ length: k }, (_, i) => `${n}_${i + 1}`);
export const SOUNDS = {
  step_wood:   { files: w('footstep_wood', 3), bus: 'sfx', gain: 0.55, max: 3, gap: 0.12, ref: 1.5, prio: 0 },
  step_tile:   { files: w('footstep_tile', 2), bus: 'sfx', gain: 0.5, max: 3, gap: 0.12, ref: 1.5, prio: 0 },
  creak:       { files: w('creak_floor', 2), bus: 'sfx', gain: 0.6, max: 2, gap: 2, ref: 2, prio: 1 },
  ghost_step:  { files: w('ghost_step', 2), bus: 'ghost', gain: 0.9, max: 3, gap: 0.25, ref: 2, prio: 2 },
  door_creak:  { files: w('door_creak', 2), bus: 'sfx', gain: 0.7, max: 2, gap: 0.5, ref: 2, prio: 1 },
  door_open:   { files: ['door_open'], bus: 'sfx', gain: 0.7, max: 2, gap: 0.2, ref: 2, prio: 1 },
  door_close:  { files: ['door_close'], bus: 'sfx', gain: 0.8, max: 2, gap: 0.2, ref: 2, prio: 1 },
  door_slam:   { files: ['door_slam'], bus: 'ghost', gain: 1.0, max: 2, gap: 1, ref: 3, prio: 2 },
  door_locked: { files: ['door_locked'], bus: 'sfx', gain: 0.7, max: 1, gap: 0.6, ref: 2, prio: 1 },
  key:         { files: ['key_pickup'], bus: 'sfx', gain: 0.6, max: 1, gap: 0.3, ref: 2, prio: 1 },
  drawer:      { files: ['drawer_slide'], bus: 'sfx', gain: 0.6, max: 2, gap: 0.3, ref: 2, prio: 1 },
  note:        { files: ['note_rustle'], bus: 'sfx', gain: 0.6, max: 1, gap: 0.3, ref: 2, prio: 1 },
  switch:      { files: ['switch_click'], bus: 'sfx', gain: 0.6, max: 3, gap: 0.08, ref: 2, prio: 1 },
  whisper:     { files: w('whisper', 2), bus: 'ghost', gain: 0.9, max: 1, gap: 4, ref: 2, prio: 2 },
  knock:       { files: w('knock_distant', 2), bus: 'ghost', gain: 0.9, max: 2, gap: 1.5, ref: 3, prio: 2 },
  sting:       { files: ['apparition_sting'], bus: 'ghost', gain: 0.9, max: 1, gap: 3, ref: 4, prio: 3 },
  hunt_start:  { files: ['hunt_start'], bus: 'hunt', gain: 1.0, max: 1, gap: 5, ref: 99, prio: 4 },
  hunt_end:    { files: ['hunt_end'], bus: 'hunt', gain: 0.9, max: 1, gap: 5, ref: 99, prio: 4 },
  hunt_loop:   { files: ['hunt_loop'], bus: 'hunt', gain: 0.9, max: 1, gap: 0, ref: 3, prio: 4, loop: true },
  wind:        { files: ['wind_loop'], bus: 'ambient', gain: 0.5, max: 1, gap: 0, ref: 99, prio: 0, loop: true },
  drone:       { files: ['drone_loop'], bus: 'ambient', gain: 0.4, max: 1, gap: 0, ref: 99, prio: 0, loop: true },
};
export const BUS_GAIN = { sfx: 1, ghost: 1, hunt: 1, ambient: 0.8 };
export const uniqueFiles = (sounds = SOUNDS) => [...new Set(Object.values(sounds).reduce((a, s) => a.concat(s.files), []))];
