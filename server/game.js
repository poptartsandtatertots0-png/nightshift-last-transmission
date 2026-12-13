// Authoritative game simulation for one room. The server owns every position, every
// monster and every objective; clients only send inputs.
import { getMap } from '../shared/maps.js';
import { makeSolid, stepPlayer, cellAt, cellCenter, dist, NOISE, BATTERY, STAMINA, CELL, EYE_H } from '../shared/physics.js';
import { findFocus } from '../shared/interact.js';
import { createMonster, updateMonster } from './ai.js';

const GEN_TIME = 7;          // seconds for one player to repair a generator
const REVIVE_TIME = 3;
const BLEED_TIME = 35;
const VOTE_TIME = 20;
const DISCONNECT_GRACE = 90; // seconds a dropped player keeps their body in the world

export class Game {
  constructor(room, mapId, roster) {
    this.room = room;
    this.map = getMap(mapId);
    this.state = { exitOpen: false };
    this.solid = makeSolid(this.map, this.state);
    this.time = 0;
    this.tick = 0;
    this.dt = 0.05;
    this.phase = 'play';     // play -> vote -> escape -> over
    this.choice = null;
    this.voteT = 0;
    this.votes = new Map();
    this.noises = [];
    this.proj = [];
    this.beaconT = 0;
    this.world = {
      gens: this.map.gens.map(() => 0),
      logs: this.map.logs.map(() => false),
      lockers: this.map.lockers.map(() => 0),
      bottles: this.map.bottles.map(() => true),
    };
    this.bottleRespawn = this.map.bottles.map(() => 0);
    this.players = new Map();
    roster.forEach((r, i) => this.addPlayer(r, i));
    // Monsters scale with crew size: 2 for 1-2 players up to 4 for 7-8.
    const n = Math.min(this.map.monsterSpawns.length + 1, 2 + Math.floor(roster.length / 3));
    this.monsters = [];
    for (let i = 0; i < n; i++) {
      const sp = this.map.monsterSpawns[i % this.map.monsterSpawns.length];
      this.monsters.push(createMonster(this.map.monsters[i % this.map.monsters.length], sp.x, sp.z));
    }
    this.stats = { start: Date.now() };
  }

  addPlayer(r, i) {
    const sp = this.map.spawns[i % this.map.spawns.length];
    const ox = ((i >> 1) % 3 - 1) * 0.9, oz = (i % 2) * 0.9 - 0.45;
    this.players.set(r.id, {
      id: r.id, name: r.name, color: r.color,
      x: sp.x + ox, z: sp.z + oz, yaw: Math.PI / 2 * 3, pitch: 0,
      state: 'alive', hidden: -1, bottles: 1, light: true, battery: BATTERY.max,
      stamina: STAMINA.max, exhausted: false, crouch: false, sprint: false,
      seq: 0, budget: 0.3, use: false, usePressed: false, holdKind: null, holdId: null, holdT: 0,
      noiseT: 0, downT: 0, reviveT: 0, connected: true, dcT: 0, lastInputT: 0,
    });
  }

  livingPlayers() {
    const out = [];
    for (const p of this.players.values()) if (p.state === 'alive') out.push(p);
    return out;
  }

  broadcastEvent(ev) { this.room.broadcast({ t: 'ev', ...ev }); }

  // ---- inputs ----------------------------------------------------------
  onInput(id, msg) {
    const p = this.players.get(id);
    if (!p || this.phase === 'over') return;
    const seq = msg.s | 0;
    if (seq <= p.seq) return;
    p.seq = seq;
    const bits = msg.b | 0;
    const use = !!(bits & 4);
    if (use && !p.use) p.usePressed = true;
    p.use = use;
    if (typeof msg.pitch === 'number' && isFinite(msg.pitch)) p.pitch = Math.max(-1.4, Math.min(1.4, msg.pitch));
    if (p.state !== 'alive' || p.hidden !== -1) {
      if (typeof msg.yaw === 'number' && isFinite(msg.yaw) && p.hidden !== -1) p.yaw = msg.yaw;
      return;
    }
    // Movement time is limited by a budget that refills in real time, so a client
    // cannot move faster by sending more or longer inputs.
    let dt = Math.min(0.1, Math.max(0, Number(msg.dt) || 0));
    dt = Math.min(dt, p.budget);
    p.budget -= dt;
    if (dt <= 0) return;
    const yaw = typeof msg.yaw === 'number' && isFinite(msg.yaw) ? msg.yaw : p.yaw;
    const noise = stepPlayer(this.solid, p, { mx: +msg.mx || 0, mz: +msg.mz || 0, yaw, sprint: bits & 1, crouch: bits & 2 }, dt);
    if (noise > 0) {
      p.noiseT -= dt;
      if (p.noiseT <= 0) { this.addNoise(p.x, p.z, noise); p.noiseT = 0.35; }
    }
  }

  onAction(id, msg) {
    const p = this.players.get(id);
    if (!p) return;
    switch (msg.a) {
      case 'light':
        if (p.state === 'alive') p.light = !p.light && p.battery > 2;
        break;
      case 'throw':
        if (p.state !== 'alive' || p.hidden !== -1 || p.bottles <= 0) return;
        p.bottles--;
        {
          const pitch = p.pitch, yaw = p.yaw, sp = 13;
          const fx = -Math.sin(yaw) * Math.cos(pitch), fz = -Math.cos(yaw) * Math.cos(pitch);
          this.proj.push({ id: Math.random().toString(36).slice(2, 8), x: p.x + fx * 0.5, y: EYE_H - 0.1, z: p.z + fz * 0.5,
            vx: fx * sp, vy: Math.sin(pitch) * sp + 2.5, vz: fz * sp, t: 0 });
        }
        break;
      case 'vote':
        if (this.phase !== 'vote' || p.state !== 'alive') return;
        if (msg.c !== 'transmit' && msg.c !== 'jam') return;
        this.votes.set(id, msg.c);
        this.broadcastEvent({ e: 'vote', n: this.votes.size });
        break;
    }
  }

  addNoise(x, z, radius) {
    this.noises.push({ x, z, radius, age: 0 });
    if (this.noises.length > 40) this.noises.shift();
  }

  downPlayer(p, m) {
    if (p.hidden !== -1) return;
    p.state = 'downed';
    p.downT = BLEED_TIME;
    p.light = false;
    p.sprint = false;
    this.broadcastEvent({ e: 'downed', id: p.id, by: m.type, x: p.x, z: p.z });
    this.checkEnd();
  }

  // ---- simulation --------------------------------------------------------
  update(dt) {
    if (this.phase === 'over') return;
    this.dt = dt;
    this.time += dt;
    this.tick++;
    for (const n of this.noises) n.age += dt;
    this.noises = this.noises.filter((n) => n.age < 3);

    for (const p of this.players.values()) this.updatePlayer(p, dt);
    this.updateProjectiles(dt);
    for (let i = 0; i < this.bottleRespawn.length; i++) {
      if (!this.world.bottles[i]) {
        this.bottleRespawn[i] -= dt;
        if (this.bottleRespawn[i] <= 0) this.world.bottles[i] = true;
      }
    }
    for (const m of this.monsters) updateMonster(this, m, dt);

    if (this.phase === 'vote') {
      this.voteT -= dt;
      const voters = this.livingPlayers();
      if (this.voteT <= 0 || (voters.length && voters.every((p) => this.votes.has(p.id)))) this.resolveVote();
    }
    if (this.choice === 'transmit') {
      // The broadcast is a beacon: every 6 s each living player makes a noise.
      this.beaconT -= dt;
      if (this.beaconT <= 0) {
        this.beaconT = 6;
        for (const p of this.livingPlayers()) this.addNoise(p.x, p.z, 9);
      }
    }
    this.checkEnd();
  }

  updatePlayer(p, dt) {
    p.budget = Math.min(0.35, p.budget + dt);
    if (!p.connected) {
      p.dcT += dt;
      if (p.dcT > DISCONNECT_GRACE && (p.state === 'alive' || p.state === 'downed')) {
        p.state = 'dead';
        this.releaseLocker(p);
        this.broadcastEvent({ e: 'died', id: p.id });
      }
    }
    if (p.state === 'downed') {
      p.downT -= dt;
      if (p.downT <= 0) { p.state = 'dead'; this.broadcastEvent({ e: 'died', id: p.id }); }
      p.usePressed = false;
      return;
    }
    if (p.state !== 'alive') { p.usePressed = false; return; }

    // Flashlight battery
    if (p.light) { p.battery -= BATTERY.drain * dt; if (p.battery <= 0) { p.battery = 0; p.light = false; } }
    else p.battery = Math.min(BATTERY.max, p.battery + BATTERY.regen * dt);

    // Escape
    if (this.state.exitOpen && this.map.exit && cellAt(p.x) === this.map.exit.cx && cellAt(p.z) === this.map.exit.cz) {
      p.state = 'escaped';
      this.broadcastEvent({ e: 'escaped', id: p.id });
      return;
    }

    const focus = findFocus(this.map, this.world, p, [...this.players.values()]);
    const pressed = p.usePressed;
    p.usePressed = false;
    if (pressed && focus) {
      switch (focus.kind) {
        case 'leaveLocker': this.releaseLocker(p); this.addNoise(p.x, p.z, NOISE.locker); return;
        case 'locker': {
          const l = this.map.lockers[focus.id];
          this.world.lockers[focus.id] = p.id;
          p.hidden = focus.id;
          p.x = l.x; p.z = l.z; p.light = false;
          this.addNoise(p.x, p.z, NOISE.locker);
          return;
        }
        case 'bottle':
          this.world.bottles[focus.id] = false;
          this.bottleRespawn[focus.id] = 45;
          p.bottles = Math.min(3, p.bottles + 1);
          return;
        case 'log':
          this.world.logs[focus.id] = true;
          this.broadcastEvent({ e: 'log', i: focus.id, id: p.id });
          return;
      }
    }
    // Held actions
    if (p.use && focus && (focus.kind === 'gen' || focus.kind === 'revive')) {
      if (p.holdKind !== focus.kind || p.holdId !== focus.id) { p.holdKind = focus.kind; p.holdId = focus.id; p.holdT = 0; }
      p.holdT += dt;
      if (focus.kind === 'gen') {
        const before = this.world.gens[focus.id];
        this.world.gens[focus.id] = Math.min(1, before + dt / GEN_TIME);
        if (Math.floor(p.holdT) !== Math.floor(p.holdT - dt)) this.addNoise(p.x, p.z, NOISE.generator);
        if (this.world.gens[focus.id] >= 1 && before < 1) this.onGeneratorDone(focus.id);
      } else {
        const t = this.players.get(focus.id);
        if (Math.floor(p.holdT) !== Math.floor(p.holdT - dt)) this.addNoise(p.x, p.z, NOISE.revive);
        if (t && t.state === 'downed' && p.holdT >= REVIVE_TIME) {
          t.state = 'alive'; t.downT = 0; t.stamina = 40;
          this.broadcastEvent({ e: 'revived', id: t.id, by: p.id });
          p.holdT = 0;
        }
      }
    } else {
      p.holdKind = null; p.holdT = 0;
    }
  }

  releaseLocker(p) {
    if (p.hidden === -1) return;
    const l = this.map.lockers[p.hidden];
    this.world.lockers[p.hidden] = 0;
    p.hidden = -1;
    // Step out in front of the locker onto the nearest open neighbour.
    for (const [ox, oz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      if (!this.solid(l.cx + ox, l.cz + oz)) { p.x = l.x + ox * 1.2; p.z = l.z + oz * 1.2; break; }
    }
  }

  onGeneratorDone(i) {
    this.broadcastEvent({ e: 'gen', i });
    // Finishing a generator is loud enough to alert the whole floor.
    const g = this.map.gens[i];
    this.addNoise(g.x, g.z, 20);
    if (this.world.gens.every((v) => v >= 1) && this.phase === 'play') {
      this.phase = 'vote';
      this.voteT = VOTE_TIME;
      this.broadcastEvent({ e: 'voteStart', t: VOTE_TIME });
    }
  }

  resolveVote() {
    let tr = 0, jm = 0;
    for (const v of this.votes.values()) v === 'transmit' ? tr++ : jm++;
    let choice;
    if (tr !== jm) choice = tr > jm ? 'transmit' : 'jam';
    else choice = this.votes.get(this.room.hostId) || 'transmit';
    this.choice = choice;
    this.phase = 'escape';
    this.state.exitOpen = true;
    this.broadcastEvent({ e: 'choice', c: choice, tr, jm });
  }

  updateProjectiles(dt) {
    const keep = [];
    for (const b of this.proj) {
      b.t += dt;
      b.vy -= 18 * dt;
      const nx = b.x + b.vx * dt, ny = b.y + b.vy * dt, nz = b.z + b.vz * dt;
      const hitWall = this.solid(cellAt(nx), cellAt(nz));
      if (hitWall || ny <= 0.05 || ny >= 3.5 || b.t > 4) {
        const x = hitWall ? b.x : nx, z = hitWall ? b.z : nz;
        this.addNoise(x, z, NOISE.bottle);
        this.broadcastEvent({ e: 'shatter', x, z });
        continue;
      }
      b.x = nx; b.y = ny; b.z = nz;
      keep.push(b);
    }
    this.proj = keep;
  }

  checkEnd() {
    if (this.phase === 'over') return;
    let active = 0;
    for (const p of this.players.values()) if (p.state === 'alive' || p.state === 'downed') active++;
    if (active > 0) return;
    const escaped = [...this.players.values()].filter((p) => p.state === 'escaped').length;
    const allLogs = this.world.logs.every(Boolean);
    let ending;
    if (!this.choice) ending = escaped > 0 ? 'silence' : 'lost';
    else if (escaped === 0) ending = 'deadair';
    else if (this.choice === 'transmit') ending = 'signal';
    else ending = allLogs ? 'truth' : 'silence';
    this.phase = 'over';
    this.room.endGame({
      ending, choice: this.choice, time: Math.round(this.time),
      logs: this.world.logs.filter(Boolean).length, totalLogs: this.world.logs.length,
      players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, state: p.state })),
    });
  }

  // ---- networking ---------------------------------------------------------
  snapshot() {
    const r = (v) => Math.round(v * 100) / 100;
    return {
      t: 'snap', k: this.tick, time: r(this.time), phase: this.phase, choice: this.choice,
      voteT: r(this.voteT), votes: this.votes.size, exitOpen: this.state.exitOpen,
      players: [...this.players.values()].map((p) => ({
        id: p.id, x: r(p.x), z: r(p.z), yaw: r(p.yaw), pitch: r(p.pitch), st: p.state, h: p.hidden,
        l: p.light ? 1 : 0, c: p.crouch ? 1 : 0, sp: p.sprint ? 1 : 0, b: p.bottles,
        sta: Math.round(p.stamina), ex: p.exhausted ? 1 : 0, bat: Math.round(p.battery), dn: Math.round(p.downT),
        s: p.seq, on: p.connected ? 1 : 0, hold: p.holdKind ? r(p.holdT) : 0,
      })),
      monsters: this.monsters.map((m) => ({ id: m.id, type: m.type, x: r(m.x), z: r(m.z), yaw: r(m.yaw), st: m.state, sp: r(m.speed) })),
      proj: this.proj.map((b) => ({ id: b.id, x: r(b.x), y: r(b.y), z: r(b.z) })),
      world: { gens: this.world.gens.map(r), logs: this.world.logs, lockers: this.world.lockers, bottles: this.world.bottles },
    };
  }
}

export { CELL, cellCenter };
