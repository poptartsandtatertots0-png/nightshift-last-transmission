// Which object a player can interact with right now. Shared so the client's prompt
// always matches what the server will do when the player presses USE.
export const USE_RANGE = 2.3;

export function findFocus(map, world, me, players) {
  if (me.hidden != null && me.hidden !== -1) return { kind: 'leaveLocker', id: me.hidden };
  let best = null, bd = USE_RANGE;
  const consider = (kind, id, x, z, range = USE_RANGE) => {
    const d = Math.hypot(x - me.x, z - me.z);
    if (d < Math.min(bd, range)) { bd = d; best = { kind, id }; }
  };
  for (const p of players) if (p.id !== me.id && (p.state || p.st) === 'downed') consider('revive', p.id, p.x, p.z, 2.0);
  if (best) return best;   // reviving a teammate always wins
  map.gens.forEach((g, i) => { if (world.gens[i] < 1) consider('gen', i, g.x, g.z); });
  map.logs.forEach((l, i) => { if (!world.logs[i]) consider('log', i, l.x, l.z); });
  map.lockers.forEach((l, i) => { if (!world.lockers[i]) consider('locker', i, l.x, l.z); });
  map.bottles.forEach((b, i) => { if (world.bottles[i] && me.bottles < 3) consider('bottle', i, b.x, b.z); });
  return best;
}

export function nearConsole(map, me) {
  return map.consoles.some((c) => Math.hypot(c.x - me.x, c.z - me.z) < 3);
}
