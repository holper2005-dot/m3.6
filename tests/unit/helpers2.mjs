import { Sim } from '../../web/src/sim/sim.js';
import { LEVEL_HOUSE } from '../../web/src/game/levelHouse.js';
import { DT } from '../../web/src/sim/constants.js';
import { NEUTRAL_CMD } from '../../web/src/sim/player.js';
import { eyeHeight } from '../../web/src/sim/pose.js';
import { interactionPoint } from '../../web/src/sim/objects.js';

export const cmd = (o = {}) => ({ ...NEUTRAL_CMD, ...o });
export function makeHouse(seed = 1, players = 1, opts = { ghost: false }) {
  const s = new Sim({ level: LEVEL_HOUSE, seed, ...opts }); for (let i = 1; i <= players; i++) s.addPlayer(i); return s;
}
export function run(sim, c, seconds, id = 1) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) sim.step(new Map([[id, c]]));
  return sim.players.get(id);
}
export const idle = (sim, s = 1) => run(sim, cmd(), s);
export function place(sim, x, z, yaw = 0, id = 1) { const p = sim.players.get(id); p.x = x; p.z = z; p.yaw = yaw; p.pitch = 0; p.vx = p.vz = 0; return p; }
// Stand at (x,z) and aim the camera at world point (tx,ty,tz).
export function aimAt(sim, x, z, tx, ty, tz, id = 1) {
  const p = place(sim, x, z, 0, id), dx = tx - x, dz = tz - z;
  p.yaw = Math.atan2(-dx, -dz); p.pitch = Math.atan2(ty - eyeHeight(p), Math.hypot(dx, dz)); return p;
}
// Stand at (x,z) and aim at the object's current interaction point (moves with doors/drawers).
export function aimObj(sim, x, z, id, pid = 1) { return aimAt(sim, x, z, ...interactionPoint(sim, id), pid); }
export const use = (sim, id = 1) => { sim.step(new Map([[id, cmd({ interact: true })]])); return sim.events.slice(); };
export const types = ev => ev.map(e => e.type);
export { LEVEL_HOUSE, DT, eyeHeight };
