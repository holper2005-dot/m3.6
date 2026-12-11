import { Sim } from '../../web/src/sim/sim.js';
import { LEVEL_TEST } from '../../web/src/game/levelTest.js';
import { DT } from '../../web/src/sim/constants.js';
import { NEUTRAL_CMD } from '../../web/src/sim/player.js';

export function makeSim(seed = 1) { const s = new Sim({ level: LEVEL_TEST, seed }); s.addPlayer(1); return s; }
export const cmd = (o = {}) => ({ ...NEUTRAL_CMD, ...o });
// Run `seconds` of simulation holding `c` for player 1.
export function run(sim, c, seconds, id = 1) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) sim.step(new Map([[id, c]]));
  return sim.players.get(id);
}
export function place(sim, x, z, yaw, id = 1) { const p = sim.players.get(id); p.x = x; p.z = z; p.yaw = yaw; p.vx = p.vz = 0; return p; }
export { LEVEL_TEST, DT };
