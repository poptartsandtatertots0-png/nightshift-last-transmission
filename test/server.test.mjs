// Headless tests: runs the real server, connects bot clients over WebSocket,
// and drives the simulation directly for objective/ending logic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { Game } from '../server/game.js';
import { MAPS, parseMap } from '../shared/maps.js';
import { makeSolid, findPath, moveCircle, lineOfSight, CELL } from '../shared/physics.js';

const PORT = 18000 + Math.floor(Math.random() * 1000);

function startServer() {
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, ['server/server.js'], { env: { ...process.env, PORT: String(PORT) } });
    proc.stdout.on('data', (d) => { if (String(d).includes('server on')) resolve(proc); });
    proc.stderr.on('data', (d) => process.stderr.write(d));
  });
}

class Bot {
  constructor() { this.msgs = []; this.waiters = []; }
  connect() {
    return new Promise((res, rej) => {
      this.ws = new WebSocket(`ws://localhost:${PORT}/ws`);
      this.ws.on('open', res); this.ws.on('error', rej);
      this.ws.on('message', (raw) => {
        const m = JSON.parse(raw);
        if (m.t === 'snap') this.snap = m;
        this.msgs.push(m);
        this.waiters = this.waiters.filter((w) => !(w.pred(m) && (w.res(m), true)));
      });
    });
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  wait(pred, ms = 3000) {
    const hit = this.msgs.find(pred);
    if (hit) { this.msgs.splice(this.msgs.indexOf(hit), 1); return Promise.resolve(hit); }
    return new Promise((res, rej) => {
      const w = { pred, res: (m) => { clearTimeout(timer); res(m); } };
      const timer = setTimeout(() => { this.waiters = this.waiters.filter((x) => x !== w); rej(new Error('timeout waiting')); }, ms);
      this.waiters.push(w);
    });
  }
  close() { this.ws.close(); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('every map is valid and fully reachable', () => {
  for (const def of MAPS) {
    const m = parseMap(def);
    const solid = makeSolid(m, { exitOpen: true });
    assert.equal(m.gens.length, 3, `${def.id} generators`);
    assert.equal(m.logs.length, 3, `${def.id} logs`);
    assert.ok(m.exit, `${def.id} exit`);
    assert.ok(m.consoles.length >= 1 && m.cams.length >= 2, `${def.id} cctv`);
    const s = m.spawns[0];
    for (const t of [...m.gens, ...m.logs, ...m.lockers, ...m.bottles, ...m.monsterSpawns, m.exit]) {
      assert.ok(findPath(solid, m, s.cx, s.cz, t.cx, t.cz, 5000), `${def.id}: ${t.cx},${t.cz} reachable`);
    }
  }
});

test('collision keeps players out of walls and LOS is blocked by walls', () => {
  const m = parseMap(MAPS[0]);
  const solid = makeSolid(m, { exitOpen: false });
  const p = { x: m.spawns[0].x, z: m.spawns[0].z };
  moveCircle(solid, p, -50, 0);                     // run hard into the west wall
  assert.ok(p.x >= CELL + 0.34, `stopped at wall, x=${p.x}`);
  // spawn (1,1) to (1,7)? column 0 is wall; check LOS across a wall: (1,1) -> (6,1) crosses '#' at x=5
  assert.equal(lineOfSight(solid, 1 * CELL + 2, 1 * CELL + 2, 6 * CELL + 2, 1 * CELL + 2), false);
  assert.equal(lineOfSight(solid, 1 * CELL + 2, 1 * CELL + 2, 3 * CELL + 2, 1 * CELL + 2), true);
});

test('lobby, multiplayer game, reconnection and host migration over WebSocket', async (t) => {
  const proc = await startServer();
  t.after(() => proc.kill());
  const bots = Array.from({ length: 4 }, () => new Bot());
  for (const b of bots) await b.connect();

  bots[0].send({ t: 'create', name: 'Host' });
  const joined = await bots[0].wait((m) => m.t === 'joined');
  assert.match(joined.code, /^[A-Z2-9]{4}$/);

  bots[1].send({ t: 'join', code: 'ZZZZ', name: 'Lost' });
  assert.equal((await bots[1].wait((m) => m.t === 'error')).code, 'errRoom');

  for (let i = 1; i < 4; i++) { bots[i].send({ t: 'join', code: joined.code, name: 'P' + i }); await bots[i].wait((m) => m.t === 'joined'); }
  const lobby = await bots[0].wait((m) => m.t === 'lobby' && m.players.length === 4);
  assert.equal(lobby.host, joined.you);

  // Non-host cannot start; host can change map and start.
  bots[1].send({ t: 'start' });
  await sleep(150);
  assert.ok(!bots[1].msgs.some((m) => m.t === 'start'));
  bots[0].send({ t: 'map', id: 'metro' });
  await bots[0].wait((m) => m.t === 'lobby' && m.map === 'metro');
  bots[0].send({ t: 'start' });
  const start = await bots[2].wait((m) => m.t === 'start');
  assert.equal(start.map, 'metro');
  assert.equal(start.roster.length, 4);

  // Join after start is refused.
  const late = new Bot(); await late.connect();
  late.send({ t: 'join', code: joined.code, name: 'Late' });
  assert.equal((await late.wait((m) => m.t === 'error')).code, 'errStarted');
  late.close();

  // Movement is authoritative: forward input moves the player, the ack seq echoes.
  await sleep(200);
  const me1 = bots[1].msgs.find((m) => m.t === 'joined').you;
  const before = bots[1].snap.players.find((p) => p.id === me1);
  for (let s = 1; s <= 20; s++) { bots[1].send({ t: 'in', s, dt: 0.05, mx: 1, mz: 0, yaw: 0, b: 0 }); await sleep(50); }
  await sleep(150);
  const after = bots[1].snap.players.find((p) => p.id === me1);
  assert.ok(after.x > before.x + 1.5, `moved east: ${before.x} -> ${after.x}`);
  assert.equal(after.s, 20);

  // Speed hack: huge dt values are clamped by the movement budget.
  const pos0 = bots[1].snap.players.find((p) => p.id === me1);
  for (let s = 21; s <= 30; s++) bots[1].send({ t: 'in', s, dt: 5, mx: 0, mz: 1, yaw: 0, b: 0 });
  await sleep(120);
  const pos1 = bots[1].snap.players.find((p) => p.id === me1);
  assert.ok(Math.hypot(pos1.x - pos0.x, pos1.z - pos0.z) < 3.2 * 0.8, 'speed hack clamped');

  // Host drops: host migrates, then the old host resumes with its token mid-game.
  bots[0].close();
  const nh = await bots[1].wait((m) => m.t === 'ev' && m.e === 'newHost');
  assert.equal(nh.name, 'P1');
  const back = new Bot(); await back.connect();
  back.send({ t: 'resume', code: joined.code, token: joined.token });
  const rj = await back.wait((m) => m.t === 'joined');
  assert.equal(rj.resumed, true);
  assert.equal((await back.wait((m) => m.t === 'start')).map, 'metro');
  await back.wait((m) => m.t === 'snap');
  assert.equal(back.snap.players.find((p) => p.id === joined.you).on, 1);

  // Chat and quick calls reach everyone.
  bots[2].send({ t: 'chat', text: 'hello <b>' });
  const chat = await bots[3].wait((m) => m.t === 'chat');
  assert.equal(chat.text, 'hello <b>');      // the client renders as text, never HTML
  for (const b of [back, ...bots.slice(1)]) b.close();
});

function fakeRoom() {
  const events = [];
  return { events, hostId: 'a', ended: null, broadcast: (m) => events.push(m), endGame(info) { this.ended = info; } };
}

test('generators, vote, escape and endings', () => {
  for (const [votes, expect] of [[['transmit'], 'signal'], [['jam'], 'silence']]) {
    const room = fakeRoom();
    const g = new Game(room, 'city', [{ id: 'a', name: 'A' }]);
    g.monsters = [];                     // isolate objective logic
    g.world.gens = g.world.gens.map(() => 0.99);
    const p = g.players.get('a');
    for (let i = 0; i < 3; i++) {
      const gen = g.map.gens[i];
      p.x = gen.x + 1; p.z = gen.z;
      p.use = true;
      g.update(0.1);
    }
    assert.equal(g.phase, 'vote');
    g.onAction('a', { a: 'vote', c: votes[0] });
    g.update(0.05);
    assert.equal(g.choice, votes[0]);
    assert.equal(g.state.exitOpen, true);
    p.use = false;
    p.x = g.map.exit.x; p.z = g.map.exit.z;
    g.update(0.05);
    assert.equal(room.ended.ending, expect);
  }
});

test('reading every log then jamming gives the secret ending; total wipe gives lost', () => {
  const room = fakeRoom();
  const g = new Game(room, 'facility', [{ id: 'a', name: 'A' }]);
  g.monsters = [];
  g.world.logs = g.world.logs.map(() => true);
  g.world.gens = g.world.gens.map(() => 1);
  g.phase = 'vote'; g.votes.set('a', 'jam'); g.resolveVote();
  const p = g.players.get('a');
  p.x = g.map.exit.x; p.z = g.map.exit.z;
  g.update(0.05);
  assert.equal(room.ended.ending, 'truth');

  const room2 = fakeRoom();
  const g2 = new Game(room2, 'hospital', [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
  for (const pl of g2.players.values()) g2.downPlayer(pl, { type: 'stalker' });
  for (let i = 0; i < 40 * 20; i++) { g2.update(0.05); if (room2.ended) break; }
  assert.equal(room2.ended.ending, 'lost');
});

test('monsters: stalker follows noise, watcher freezes when watched, locker hides, revive works', () => {
  const room = fakeRoom();
  const g = new Game(room, 'industrial', [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
  const a = g.players.get('a'), b = g.players.get('b');
  // Stalker hears a bottle shatter and heads toward it.
  g.monsters = g.monsters.filter((m) => m.type === 'stalker');
  const s = g.monsters[0]; s.grace = 0;
  a.x = b.x = 200; a.z = b.z = 200; // park players far away (outside map, no LOS)
  const target = { x: s.x + 8, z: s.z };
  g.addNoise(target.x, target.z, 16);
  const d0 = Math.hypot(s.x - target.x, s.z - target.z);
  for (let i = 0; i < 20; i++) g.update(0.05);
  assert.equal(s.state, 'hunt');
  assert.ok(Math.hypot(s.x - target.x, s.z - target.z) < d0, 'stalker approached noise');

  // Watcher: frozen when a living player faces it with line of sight.
  const room2 = fakeRoom();
  const g2 = new Game(room2, 'facility', [{ id: 'a', name: 'A' }]);
  const w = g2.monsters.find((m) => m.type === 'watcher'); w.grace = 0;
  g2.monsters = [w];
  const pa = g2.players.get('a');
  // place player 6 m south of the watcher in the same open row, facing north (yaw 0 = -Z)
  pa.x = 4 * 5 + 2; pa.z = 4 * 10 + 2; w.x = 4 * 7 + 2; w.z = 4 * 10 + 2;    // row 10 is a long corridor
  pa.yaw = Math.atan2(-(w.x - pa.x), -(w.z - pa.z));
  g2.update(0.05);
  assert.equal(w.frozen, true, 'frozen while watched');
  pa.yaw += Math.PI;
  g2.update(0.05);
  assert.equal(w.frozen, false, 'moves when unobserved');

  // Locker hiding and reviving.
  const room3 = fakeRoom();
  const g3 = new Game(room3, 'city', [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
  g3.monsters = [];
  const p1 = g3.players.get('a'), p2 = g3.players.get('b');
  const L = g3.map.lockers[0];
  p1.x = L.x + 1; p1.z = L.z; p1.usePressed = true;
  g3.update(0.05);
  assert.equal(p1.hidden, 0);
  p1.usePressed = true; g3.update(0.05);
  assert.equal(p1.hidden, -1);
  g3.downPlayer(p2, { type: 'crawler' });
  p2.x = p1.x + 1; p2.z = p1.z;
  p1.use = true;
  for (let i = 0; i < 70; i++) g3.update(0.05);
  assert.equal(p2.state, 'alive');
});
