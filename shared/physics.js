// Shared movement, collision and line-of-sight code.
// The server and the client both run this, so client-side prediction matches the server.

export const CELL = 4;            // metres per grid cell
export const WALL_H = 3.6;
export const PLAYER_R = 0.35;
export const EYE_H = 1.6;
export const CROUCH_EYE_H = 0.95;

export const SPEED = { walk: 3.2, sprint: 5.6, crouch: 1.6 };
export const STAMINA = { max: 100, drain: 22, regen: 12, minToSprint: 8 };
export const BATTERY = { max: 100, drain: 0.9, regen: 0.25 };   // per second

// Noise radius (metres) that a moving player emits, read by blind monsters.
export const NOISE = { walk: 4, sprint: 11, crouch: 0, generator: 13, bottle: 16, revive: 6, locker: 5 };

export function cellAt(x) { return Math.floor(x / CELL); }
export function cellCenter(c) { return c * CELL + CELL / 2; }

// `solid(cx, cz)` returns true for blocking cells. Built per map by makeSolid.
export function makeSolid(map, state) {
  return (cx, cz) => {
    if (cx < 0 || cz < 0 || cx >= map.w || cz >= map.h) return true;
    const ch = map.grid[cz][cx];
    if (ch === '#') return true;
    if (ch === 'E' && !(state && state.exitOpen)) return true;
    return false;
  };
}

// Move a circle through the grid, sliding along walls. Mutates and returns pos.
export function moveCircle(solid, pos, dx, dz, r = PLAYER_R) {
  // Split long moves so we never tunnel through a 4 m wall.
  const len = Math.hypot(dx, dz);
  const steps = Math.max(1, Math.ceil(len / (r * 0.9)));
  const sx = dx / steps, sz = dz / steps;
  for (let i = 0; i < steps; i++) {
    pos.x += sx;
    resolveAxis(solid, pos, r, 'x', sx);
    pos.z += sz;
    resolveAxis(solid, pos, r, 'z', sz);
  }
  return pos;
}

function resolveAxis(solid, pos, r, axis, d) {
  const minCx = cellAt(pos.x - r), maxCx = cellAt(pos.x + r);
  const minCz = cellAt(pos.z - r), maxCz = cellAt(pos.z + r);
  for (let cz = minCz; cz <= maxCz; cz++) {
    for (let cx = minCx; cx <= maxCx; cx++) {
      if (!solid(cx, cz)) continue;
      const x0 = cx * CELL, x1 = x0 + CELL, z0 = cz * CELL, z1 = z0 + CELL;
      // closest point on box to circle centre
      const nx = Math.max(x0, Math.min(pos.x, x1));
      const nz = Math.max(z0, Math.min(pos.z, z1));
      const ddx = pos.x - nx, ddz = pos.z - nz;
      const dist2 = ddx * ddx + ddz * ddz;
      if (dist2 >= r * r) continue;
      if (axis === 'x') {
        if (d > 0) pos.x = Math.min(pos.x, x0 - r - 1e-4);
        else if (d < 0) pos.x = Math.max(pos.x, x1 + r + 1e-4);
        else pushOut(pos, nx, nz, r, dist2);
      } else {
        if (d > 0) pos.z = Math.min(pos.z, z0 - r - 1e-4);
        else if (d < 0) pos.z = Math.max(pos.z, z1 + r + 1e-4);
        else pushOut(pos, nx, nz, r, dist2);
      }
    }
  }
}

function pushOut(pos, nx, nz, r, dist2) {
  const d = Math.sqrt(dist2) || 1e-4;
  pos.x = nx + ((pos.x - nx) / d) * (r + 1e-4);
  pos.z = nz + ((pos.z - nz) / d) * (r + 1e-4);
}

// Grid DDA line-of-sight between two points at eye height.
export function lineOfSight(solid, ax, az, bx, bz) {
  let cx = cellAt(ax), cz = cellAt(az);
  const tx = cellAt(bx), tz = cellAt(bz);
  const dx = bx - ax, dz = bz - az;
  const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
  const tDeltaX = dx !== 0 ? Math.abs(CELL / dx) : Infinity;
  const tDeltaZ = dz !== 0 ? Math.abs(CELL / dz) : Infinity;
  let tMaxX = dx !== 0 ? ((stepX > 0 ? (cx + 1) * CELL - ax : ax - cx * CELL) / Math.abs(dx)) : Infinity;
  let tMaxZ = dz !== 0 ? ((stepZ > 0 ? (cz + 1) * CELL - az : az - cz * CELL) / Math.abs(dz)) : Infinity;
  let guard = 0;
  while ((cx !== tx || cz !== tz) && guard++ < 200) {
    if (tMaxX < tMaxZ) { tMaxX += tDeltaX; cx += stepX; }
    else { tMaxZ += tDeltaZ; cz += stepZ; }
    if (tMaxX > 1 && tMaxZ > 1 && (cx !== tx || cz !== tz)) {
      // passed target already; fall through to final check
    }
    if (solid(cx, cz)) return false;
  }
  return true;
}

// Integrate one input step for a player. Shared by server (authoritative) and client (prediction).
// inp: { mx, mz (local move axes -1..1), yaw, sprint, crouch }, returns the noise radius emitted.
export function stepPlayer(solid, p, inp, dt) {
  let mx = clamp(inp.mx || 0, -1, 1), mz = clamp(inp.mz || 0, -1, 1);
  const ml = Math.hypot(mx, mz);
  if (ml > 1) { mx /= ml; mz /= ml; }
  const moving = ml > 0.05;
  const wantSprint = !!inp.sprint && moving && !inp.crouch && mz < 0.2;
  let sprinting = false;
  if (wantSprint && p.stamina > (p.exhausted ? 35 : 0)) {
    sprinting = true;
    p.stamina = Math.max(0, p.stamina - STAMINA.drain * dt);
    if (p.stamina <= 0) p.exhausted = true;
  } else {
    p.stamina = Math.min(STAMINA.max, p.stamina + STAMINA.regen * dt);
    if (p.stamina > 35) p.exhausted = false;
  }
  const speed = inp.crouch ? SPEED.crouch : sprinting ? SPEED.sprint : SPEED.walk;
  const yaw = inp.yaw || 0;
  // Forward is -Z in local space when yaw = 0. mz < 0 means forward.
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const wx = (mx * cos + mz * sin) * speed * dt;
  const wz = (-mx * sin + mz * cos) * speed * dt;
  moveCircle(solid, p, wx, wz);
  p.yaw = yaw;
  p.crouch = !!inp.crouch;
  p.sprint = sprinting;
  if (!moving) return 0;
  return inp.crouch ? NOISE.crouch : sprinting ? NOISE.sprint : NOISE.walk;
}

export function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
export function dist(a, b) { return Math.hypot(a.x - b.x, a.z - b.z); }
export function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
// Yaw that faces from a to b (matches stepPlayer's forward = -Z at yaw 0).
export function yawTo(ax, az, bx, bz) { return Math.atan2(-(bx - ax), -(bz - az)); }

// Breadth-first path on the grid, returns array of [cx, cz] excluding start.
export function findPath(solid, map, sx, sz, tx, tz, maxNodes = 2000) {
  if (sx === tx && sz === tz) return [];
  const w = map.w, h = map.h;
  const prev = new Int32Array(w * h).fill(-1);
  const start = sz * w + sx, goal = tz * w + tx;
  prev[start] = start;
  const q = [start];
  let head = 0;
  while (head < q.length && head < maxNodes) {
    const cur = q[head++];
    if (cur === goal) break;
    const cx = cur % w, cz = (cur / w) | 0;
    for (const [ox, oz] of DIRS) {
      const nx = cx + ox, nz = cz + oz;
      if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
      const ni = nz * w + nx;
      if (prev[ni] !== -1 || solid(nx, nz)) continue;
      prev[ni] = cur;
      q.push(ni);
    }
  }
  if (prev[goal] === -1) return null;
  const path = [];
  let c = goal;
  while (c !== start) { path.push([c % w, (c / w) | 0]); c = prev[c]; }
  return path.reverse();
}
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
