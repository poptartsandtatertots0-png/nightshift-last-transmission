// Monster behaviour. Each type senses the world differently:
//  stalker  – blind, hunts the loudest recent noise
//  crawler  – hunts by sight; loses you when you hide or break line of sight
//  watcher  – moves only while no living player is looking at it
//  shade    – chases in the dark, flees and burns under flashlight beams
//  mimic    – shows on radar as a teammate, only strikes players who are alone
import { CELL, cellAt, cellCenter, lineOfSight, findPath, dist, angleDiff, yawTo, moveCircle } from '../shared/physics.js';
import { MONSTER_INFO } from '../shared/maps.js';

let nextId = 1;

export function createMonster(type, x, z) {
  return {
    id: nextId++, type, x, z, yaw: 0, state: 'wander', path: null, pathT: 0, goal: null,
    target: null, lastSeen: null, lastSeenT: 0, cooldown: 0, burn: 0, callT: 6 + Math.random() * 8,
    frozen: false, speed: 0, grace: 20,
  };
}

const KILL_RANGE = 1.15;

export function updateMonster(g, m, dt) {
  const info = MONSTER_INFO[m.type];
  const mult = g.choice === 'transmit' ? 1.3 : 1;
  m.cooldown = Math.max(0, m.cooldown - dt);
  m.grace = Math.max(0, m.grace - dt);
  m.pathT -= dt;
  const alive = g.livingPlayers();
  const visible = alive.filter((p) => p.hidden === -1);

  let speed = 0;
  switch (m.type) {
    case 'stalker': speed = stalker(g, m, visible, info); break;
    case 'crawler': speed = crawler(g, m, visible, info); break;
    case 'watcher': speed = watcher(g, m, alive, visible, info); break;
    case 'shade': speed = shade(g, m, visible, info, dt); break;
    case 'mimic': speed = mimic(g, m, visible, alive, info, dt); break;
  }
  if (m.cooldown > 0) { speed = Math.min(speed, info.speedWander || 1.5); if (m.state === 'hunt') m.state = 'wander'; }
  if (m.grace > 0 && m.state !== 'flee') speed = Math.min(speed, info.speedWander || 1);
  m.speed = speed * mult;
  followPath(g, m, m.speed * dt);

  // Contact: down any visible living player in range (mimic only when its target is alone).
  if (m.cooldown <= 0 && m.grace <= 0 && !m.frozen) {
    for (const p of visible) {
      if (dist(m, p) > KILL_RANGE) continue;
      if (m.type === 'mimic' && !isAlone(alive, p)) continue;
      if (m.type === 'shade' && m.state === 'flee') continue;
      g.downPlayer(p, m);
      m.cooldown = 5;
      m.state = 'wander';
      m.goal = null;
      break;
    }
  }
}

function setGoal(g, m, x, z, force = false) {
  const cx = cellAt(x), cz = cellAt(z);
  if (!force && m.goal && m.goal[0] === cx && m.goal[1] === cz && m.pathT > 0) return;
  m.goal = [cx, cz];
  m.path = findPath(g.solid, g.map, cellAt(m.x), cellAt(m.z), cx, cz, 4000) || [];
  m.pathT = 0.6;
  m.finalPoint = { x, z };
}

function wander(g, m) {
  if (m.goal && m.path && m.path.length) return;
  // pick a random open cell 3-10 cells away
  for (let i = 0; i < 20; i++) {
    const cx = (Math.random() * g.map.w) | 0, cz = (Math.random() * g.map.h) | 0;
    if (g.solid(cx, cz)) continue;
    const d = Math.abs(cx - cellAt(m.x)) + Math.abs(cz - cellAt(m.z));
    if (d < 3 || d > 12) continue;
    setGoal(g, m, cellCenter(cx), cellCenter(cz), true);
    return;
  }
}

function followPath(g, m, step) {
  if (step <= 0) return;
  let target = null;
  if (m.path && m.path.length) {
    const [cx, cz] = m.path[0];
    target = { x: cellCenter(cx), z: cellCenter(cz) };
    if (m.path.length === 1 && m.finalPoint) target = m.finalPoint;
    if (Math.hypot(target.x - m.x, target.z - m.z) < 0.4) { m.path.shift(); if (!m.path.length) m.goal = null; return; }
  } else if (m.finalPoint && m.state === 'hunt') {
    target = m.finalPoint;
  }
  if (!target) return;
  const dx = target.x - m.x, dz = target.z - m.z, d = Math.hypot(dx, dz);
  if (d < 0.05) return;
  const s = Math.min(step, d);
  moveCircle(g.solid, m, (dx / d) * s, (dz / d) * s, 0.4);
  m.yaw = yawTo(0, 0, dx, dz);
}

function seen(g, m, p, range) {
  return dist(m, p) < range && lineOfSight(g.solid, m.x, m.z, p.x, p.z);
}

function isAlone(alive, p) {
  return !alive.some((o) => o !== p && dist(o, p) < 8);
}

function stalker(g, m, visible, info) {
  // Pick the loudest-in-range noise heard recently.
  let best = null, bestScore = 0;
  for (const n of g.noises) {
    const d = Math.hypot(n.x - m.x, n.z - m.z);
    const heard = n.radius * 2.2;            // stalkers hear further than the base radius
    if (d > heard) continue;
    const score = (heard - d) * (1 - n.age / 3);
    if (score > bestScore) { bestScore = score; best = n; }
  }
  if (best) {
    m.state = 'hunt';
    setGoal(g, m, best.x, best.z, true);
    m.lastSeen = { x: best.x, z: best.z };
    return info.speedHunt;
  }
  // Anyone sprinting right next to it is found even without a fresh noise event.
  const touch = visible.find((p) => dist(m, p) < 2.2 && !p.crouch);
  if (touch) { m.state = 'hunt'; setGoal(g, m, touch.x, touch.z); return info.speedHunt; }
  if (m.state === 'hunt' && m.path && m.path.length) return info.speedHunt * 0.8;
  m.state = 'wander';
  wander(g, m);
  return info.speedWander;
}

function crawler(g, m, visible, info) {
  let target = null, bd = Infinity;
  for (const p of visible) {
    const range = p.crouch ? 5 : p.light ? 16 : 9;
    if (!seen(g, m, p, range)) continue;
    const d = dist(m, p);
    if (d < bd) { bd = d; target = p; }
  }
  if (target) {
    m.state = 'hunt';
    m.lastSeen = { x: target.x, z: target.z };
    m.lastSeenT = 4;
    setGoal(g, m, target.x, target.z);
    return info.speedHunt;
  }
  if (m.lastSeenT > 0) {
    m.lastSeenT -= g.dt;
    m.state = 'search';
    setGoal(g, m, m.lastSeen.x, m.lastSeen.z);
    return info.speedHunt * 0.75;
  }
  m.state = 'wander';
  wander(g, m);
  return info.speedWander;
}

function watcher(g, m, alive, visible, info) {
  // Observed when any living, unhidden player has it in view (60° cone) with clear line of sight.
  m.frozen = visible.some((p) => {
    const d = dist(m, p);
    if (d > 26) return false;
    const want = yawTo(p.x, p.z, m.x, m.z);
    if (Math.abs(angleDiff(want, p.yaw)) > 0.55) return false;
    if (d > 10 && !p.light) return false;   // too dark to see it far away
    return lineOfSight(g.solid, p.x, p.z, m.x, m.z);
  });
  if (m.frozen) { m.state = 'frozen'; return 0; }
  let target = null, bd = Infinity;
  for (const p of visible) { const d = dist(m, p); if (d < bd) { bd = d; target = p; } }
  if (!target) { m.state = 'wander'; wander(g, m); return 2; }
  m.state = 'hunt';
  setGoal(g, m, target.x, target.z);
  return info.speedHunt;
}

function shade(g, m, visible, info, dt) {
  // Flashlight beams burn it.
  const lit = visible.some((p) => {
    if (!p.light || p.battery <= 0) return false;
    const d = dist(m, p);
    if (d > 13) return false;
    const want = yawTo(p.x, p.z, m.x, m.z);
    if (Math.abs(angleDiff(want, p.yaw)) > 0.33) return false;
    return lineOfSight(g.solid, p.x, p.z, m.x, m.z);
  });
  if (lit) {
    m.burn += dt;
    m.state = 'flee';
    if (m.burn > 2.5) { relocateFar(g, m); m.burn = 0; m.cooldown = 3; return 0; }
    // run directly away from the closest player
    const p = closest(visible, m);
    if (p) {
      const ax = m.x - p.x, az = m.z - p.z, d = Math.hypot(ax, az) || 1;
      setGoal(g, m, m.x + (ax / d) * 8, m.z + (az / d) * 8, true);
    }
    return 5.5;
  }
  m.burn = Math.max(0, m.burn - dt * 0.5);
  let target = null, bd = Infinity;
  for (const p of visible) {
    const range = p.light && p.battery > 0 ? 10 : 18;   // darkness draws it in
    if (!seen(g, m, p, range)) continue;
    const d = dist(m, p);
    if (d < bd) { bd = d; target = p; }
  }
  if (target) { m.state = 'hunt'; setGoal(g, m, target.x, target.z); return info.speedHunt; }
  m.state = 'wander';
  wander(g, m);
  return info.speedWander;
}

function mimic(g, m, visible, alive, info, dt) {
  m.callT -= dt;
  if (m.callT <= 0) {
    m.callT = 10 + Math.random() * 10;
    g.broadcastEvent({ e: 'mimicCall', x: m.x, z: m.z });
  }
  // Stalk the most isolated player.
  let target = null, bestIso = -1;
  for (const p of visible) {
    let nearest = 60;
    for (const o of alive) if (o !== p) nearest = Math.min(nearest, dist(o, p));
    if (nearest > bestIso) { bestIso = nearest; target = p; }
  }
  if (target && isAlone(alive, target)) {
    m.state = 'hunt';
    setGoal(g, m, target.x, target.z);
    return dist(m, target) < 6 ? info.speedHunt * 1.6 : info.speedHunt;
  }
  m.state = 'wander';
  wander(g, m);
  return info.speedWander;
}

function closest(list, m) {
  let best = null, bd = Infinity;
  for (const p of list) { const d = dist(m, p); if (d < bd) { bd = d; best = p; } }
  return best;
}

export function relocateFar(g, m) {
  const players = g.livingPlayers();
  for (let i = 0; i < 60; i++) {
    const cx = (Math.random() * g.map.w) | 0, cz = (Math.random() * g.map.h) | 0;
    if (g.solid(cx, cz)) continue;
    const x = cellCenter(cx), z = cellCenter(cz);
    if (players.some((p) => Math.hypot(p.x - x, p.z - z) < 20)) continue;
    m.x = x; m.z = z; m.path = null; m.goal = null;
    return;
  }
}

export { CELL };
