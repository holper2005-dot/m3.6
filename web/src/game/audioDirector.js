import { lineClear, interactionPoint } from '../sim/objects.js';
import { eyeHeight } from '../sim/pose.js';

const STRIDE = { walk: 0.75, sprint: 1.0, crouch: 1.1 };
// Maps sim state + events to sounds. Read-only with respect to the simulation (uses its own random source),
// so audio can never change gameplay or determinism.
export class AudioDirector {
  constructor(engine, { rand = Math.random } = {}) {
    Object.assign(this, { a: engine, rand, later: [], stepAcc: 0, gStepAcc: 0, last: null, gLast: null, started: false, loops: {}, ambient: 20 });
  }
  _p(sim, x, y, z) { const p = [x, y, z]; return { pos: p, occluded: !!this.eye && !lineClear(sim, this.eye, p) }; }
  _at(sim, id, sound, extra = {}) { const ip = interactionPoint(sim, id) || sim.world.defs.get(id).hinge && [...sim.world.defs.get(id).hinge, 0]; if (ip) this.a.play(sound, { ...this._p(sim, ip[0], ip[1], ip[2]), ...extra }); }
  _sched(delay, fn) { this.later.push({ t: delay, fn }); }

  update(dt, sim, session, events, view) {
    const a = this.a; if (!a.ready) return;
    const p = session.local, eye = [view.eye[0], view.eye[1], view.eye[2]]; this.eye = eye;
    a.setListener(eye, p.yaw, p.pitch);
    if (!this.started) { this.started = true; this.loops.wind = a.startLoop('wind', { gain: 0.6, fade: 3 }); this.loops.drone = a.startLoop('drone', { gain: 0.5, fade: 4 }); }
    this.later = this.later.filter(l => (l.t -= dt) > 0 || (l.fn(), false));
    this._steps(dt, sim, p);
    this._ghost(dt, sim);
    for (const e of events) this._event(sim, e);
    this.ambient -= dt;
    if (this.ambient <= 0 && sim.world.rooms.length) {          // house noises far from the player; purely cosmetic randomness
      this.ambient = 25 + this.rand() * 35; const rs = sim.world.rooms.filter(r => r.id !== sim.world.roomAt(p.x, p.z)), r = rs[Math.floor(this.rand() * rs.length)];
      if (r) { const [x0, z0, x1, z1] = r.rect, x = x0 + this.rand() * (x1 - x0), z = z0 + this.rand() * (z1 - z0); a.play(this.rand() < 0.5 ? 'knock' : 'creak', { ...this._p(sim, x, 1, z), gain: 0.7 }); }
    }
  }
  _steps(dt, sim, p) {
    if (this.last) {
      const d = Math.hypot(p.x - this.last.x, p.z - this.last.z);
      if (d > 0 && d < 1) {
        this.stepAcc += d; const mode = p.crouchT > 0.5 ? 'crouch' : p.sprinting ? 'sprint' : 'walk';
        if (this.stepAcc >= STRIDE[mode]) {
          this.stepAcc = 0; const room = sim.world.rooms.find(r => r.id === sim.world.roomAt(p.x, p.z)), floor = room ? room.floor : 'floor';
          this.a.play(floor === 'tile' || floor === 'concrete' ? 'step_tile' : 'step_wood', { gain: mode === 'sprint' ? 1 : mode === 'crouch' ? 0.35 : 0.7, rate: floor === 'concrete' ? 0.85 : 1 });
          if (floor === 'floor' && this.rand() < 0.12) this.a.play('creak', { gain: mode === 'crouch' ? 0.4 : 0.8 });
        }
      }
    }
    this.last = { x: p.x, z: p.z };
  }
  _ghost(dt, sim) {
    const g = sim.ghost, a = this.a; if (!g) return;
    if (this.gLast) {
      const d = Math.hypot(g.x - this.gLast.x, g.z - this.gLast.z);
      if (d > 0 && d < 1) { this.gStepAcc += d; if (this.gStepAcc >= (g.state === 'hunting' ? 1.1 : 0.8)) { this.gStepAcc = 0; a.play('ghost_step', { ...this._p(sim, g.x, 0.1, g.z), gain: g.state === 'hunting' ? 1 : 0.6 }); } }
    }
    this.gLast = { x: g.x, z: g.z };
    const h = this.loops.hunt;
    if (h) h.set({ pos: [g.x, 1, g.z], gain: 0.9 });
    if (this.loops.drone) this.loops.drone.set({ gain: g.state === 'hunting' ? 1.0 : 0.5 });
  }
  _event(sim, e) {
    const a = this.a, g = sim.ghost;
    switch (e.type) {
      case 'open': case 'close':
        if (e.objType === 'door') { this._at(sim, e.id, e.type === 'open' ? 'door_open' : 'door_close'); this._at(sim, e.id, 'door_creak', { gain: 0.8 }); } else this._at(sim, e.id, 'drawer'); break;
      case 'unlock': a.play('key'); break;
      case 'fail': this._at(sim, e.id, 'door_locked'); break;
      case 'pickup': a.play(e.kind === 'key' ? 'key' : 'note'); break;
      case 'switch': this._at(sim, e.id, 'switch'); break;
      case 'ghost_door': this._at(sim, e.id, 'door_creak'); break;
      case 'ghost_interact': this._at(sim, e.id, e.objType === 'switch' ? 'switch' : e.objType === 'container' ? 'drawer' : 'door_creak'); break;
      case 'ghost_appear': a.play('sting', { ...this._p(sim, e.x, 1, e.z) }); this._sched(0.8, () => a.play('whisper', this._p(sim, e.x, 1.4, e.z))); break;
      case 'player_caught': a.play('sting', { gain: 1 }); break;
      case 'hunt_start':
        a.play('hunt_start'); if (!this.loops.hunt) this.loops.hunt = a.startLoop('hunt_loop', { pos: [e.x, 1, e.z], fade: 1.5 }); break;
      case 'hunt_end':
        if (this.loops.hunt) { this.loops.hunt.stop(1.5); this.loops.hunt = null; } a.play('hunt_end'); break;
      case 'paranormal': this._paranormal(sim, e); break;
    }
  }
  _paranormal(sim, e) {
    const a = this.a, at = (y, extra = {}) => ({ ...this._p(sim, e.x, y, e.z), ...extra });
    switch (e.kind) {
      case 'door_slam': a.play('door_slam', at(1)); break;
      case 'light_flicker': for (let i = 0; i < 4; i++) this._sched(i * 0.18, () => a.play('switch', at(2.2, { gain: 0.5, rate: 0.8 + i * 0.1 }))); break;
      case 'object_throw': a.play('door_close', at(0.3, { gain: 0.5, rate: 1.7 })); this._sched(0.25, () => a.play('note', at(0.2))); break;
      case 'footsteps': for (let i = 0; i < (e.count || 5); i++) this._sched(i * 0.6, () => a.play('ghost_step', at(0.1, { gain: 0.7 }))); break;
      case 'knock': a.play('knock', at(1.2)); break;
      case 'whisper': a.play('whisper', at(1.5)); break;
      case 'apparition': break;                                    // covered by ghost_appear (sting + whisper)
    }
  }
}
