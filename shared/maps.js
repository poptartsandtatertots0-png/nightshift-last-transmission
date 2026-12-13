// Map definitions. Legend:
//  #  wall           .  floor          S  player spawn     V  CCTV console
//  E  exit (opens when every generator runs)               G  generator
//  T  transmission log terminal        L  hiding locker    B  bottle pickup
//  M  monster spawn  C  CCTV camera    *  ceiling lamp

export const MAPS = [
  {
    id: 'city',
    theme: { fog: 0x0a0c12, fogDensity: 0.075, wall: '#3a3d44', floor: '#24262b', lamp: 0xffb060, ambient: 0x1a1d26, sky: true },
    monsters: ['stalker', 'crawler', 'mimic', 'stalker'],
    grid: [
      '#######################',
      '#S.V.#.....B....#....G#',
      '#S...#.#.#.###..#.##..#',
      '#..L.#.#T#...#..#..#..#',
      '#....*.###.*.#....L#..#',
      '##.###.......###.###.##',
      '#....#.##.##...#......#',
      '#.C..#.#...#.M.#.###.C#',
      '#.......B..#...#.#T#..#',
      '####.###.###.###.#.#..#',
      '#G.....*......*.......#',
      '#..###.#####.####.###.#',
      '#..#L#.#...#.#..#.#M#.#',
      '#..#.#.#.M.#.#T.#.#...#',
      '#....#...C.....L#.....#',
      '#.####.#####.####.###.#',
      '#.....B.*....#....*...#',
      '###.#####.##.#.######.#',
      '#L..#...G.#....#....B.#',
      '#...#.....#.L..#..E...#',
      '#######################',
    ],
  },
  {
    id: 'facility',
    theme: { fog: 0x060a0c, fogDensity: 0.09, wall: '#4a5254', floor: '#2b3133', lamp: 0x9fe8ff, ambient: 0x101a1e },
    monsters: ['watcher', 'stalker', 'shade', 'stalker'],
    grid: [
      '#######################',
      '#S.V.#...#B....#.....G#',
      '#S...#.T.#.###.#.###..#',
      '#..L.#...#.#M#.#.#L#..#',
      '#....##.##.#.#.#.#.#.##',
      '##.#*........*.......*#',
      '#..#.#####.#####.#.####',
      '#.##.#C..#.#...#.#....#',
      '#....#...#.#.G.#.###..#',
      '#.####.###.##.##...#.L#',
      '#.*........*........M.#',
      '####.###.#####.####.###',
      '#..#.#T#.#...#.#.....##',
      '#..#.#.#.#.B.#.#.###..#',
      '#.L....#...C...#.#T#..#',
      '#.##.###########.#.#.##',
      '#.*.....M.......*.....#',
      '##.#.####.#.#######.#.#',
      '#G.#....#.#.L.#.....#E#',
      '#..B....#...#.#...B...#',
      '#######################',
    ],
  },
  {
    id: 'metro',
    theme: { fog: 0x0b0806, fogDensity: 0.085, wall: '#4a4036', floor: '#2a241e', lamp: 0xffd080, ambient: 0x1a140e },
    monsters: ['crawler', 'shade', 'mimic', 'crawler'],
    grid: [
      '#########################',
      '#S.V..#.......B.....#..G#',
      '#S....#.###########.#...#',
      '#..L..#.#.........#.#.L.#',
      '##.####.#.T..M....#.##.##',
      '#.......*.........*.....#',
      '#.#####.#.........#.###.#',
      '#.#C..#.#####.#####.#C#.#',
      '#.#...#.......B.....#...#',
      '#.#.G.#####.#####.###.###',
      '#.#...*.........*.......#',
      '#.###.#.#######.#.#####.#',
      '#.....#.#..M..#.#.#L..#.#',
      '###.###.#.....#.#.#.T.#.#',
      '#.......#..L..#...#...#.#',
      '#.#####.###.###.#####.#.#',
      '#.*..B.........*......*.#',
      '#.###########.#########.#',
      '#T#....M......#.....G...#',
      '#.#.L.....C.....B...#..E#',
      '#########################',
    ],
  },
  {
    id: 'hospital',
    theme: { fog: 0x0a0a0a, fogDensity: 0.08, wall: '#6a6e68', floor: '#3a3c38', lamp: 0xd8ffe0, ambient: 0x141814 },
    monsters: ['watcher', 'mimic', 'stalker', 'shade'],
    grid: [
      '#######################',
      '#S.V..L#.....#T....#..#',
      '#S.....#..M..#.....#G.#',
      '#......#.....#..L..#..#',
      '###.####.###.###.###.##',
      '#.*.....*.....*.....*.#',
      '#.###.#####.#####.###.#',
      '#.#L#.#...#.#...#.#T#.#',
      '#.#.#.#.B.#.#.G.#.#.#.#',
      '#.#.#.#...#.#...#.#.#.#',
      '#...#.##.##.##.##.#...#',
      '#C........*...*......C#',
      '###.##.#####.#####.##.#',
      '#...#..#.L.#.#..M#..#.#',
      '#.#.#.##...#.#.B.#.##.#',
      '#.#T#.....M#.#...#....#',
      '#.#####.####.##.####.##',
      '#.*.......B...*.......#',
      '#.#####.#####.####.##.#',
      '#G...L#.....#.....#..E#',
      '#######################',
    ],
  },
  {
    id: 'industrial',
    theme: { fog: 0x0c0806, fogDensity: 0.07, wall: '#54483c', floor: '#2e2822', lamp: 0xff8840, ambient: 0x1c120c },
    monsters: ['stalker', 'crawler', 'watcher', 'shade', 'mimic'],
    grid: [
      '#########################',
      '#S.V..#.........#......G#',
      '#S....#..#...#..#.L.....#',
      '#..L..#.........#....#..#',
      '##.####..#.*.#..##.###..#',
      '#.........B.............#',
      '#.#.#.#.....M.....#.#.#.#',
      '#.......#########.......#',
      '#C#.#.#.#T.....L#.#.#.#C#',
      '#.......#...G...#.......#',
      '#.#.#.#.#.......#.#.#.#.#',
      '#....*..####.####..*....#',
      '#.#.#.#.....B.....#.#.#.#',
      '#.......M...............#',
      '####.#####.###.#####.####',
      '#...*....#.#T#.#....*...#',
      '#.L..###.#.....#.###.TB.#',
      '#G...#...#..M..#...#....#',
      '#....#.L.........L.#...E#',
      '#########################',
    ],
  },
];

export const MONSTER_INFO = {
  stalker: { speedWander: 1.8, speedHunt: 4.6 },
  crawler: { speedWander: 2.6, speedHunt: 5.2 },
  watcher: { speedWander: 0, speedHunt: 5.0 },
  shade: { speedWander: 2.2, speedHunt: 3.9 },
  mimic: { speedWander: 2.4, speedHunt: 3.1 },
};

// Parse a grid into gameplay objects. Pure: safe to call on server and client.
export function parseMap(def) {
  const grid = def.grid;
  const h = grid.length, w = grid[0].length;
  const out = {
    id: def.id, theme: def.theme, monsters: def.monsters, grid, w, h,
    spawns: [], gens: [], logs: [], lockers: [], cams: [], consoles: [], bottles: [], lamps: [],
    monsterSpawns: [], exit: null,
  };
  const C = 4, cc = (c) => c * C + C / 2;
  for (let z = 0; z < h; z++) {
    if (grid[z].length !== w) throw new Error(`map ${def.id}: row ${z} has width ${grid[z].length}, expected ${w}`);
    for (let x = 0; x < w; x++) {
      const ch = grid[z][x];
      const p = { cx: x, cz: z, x: cc(x), z: cc(z) };
      switch (ch) {
        case 'S': out.spawns.push(p); break;
        case 'G': out.gens.push({ ...p, id: out.gens.length }); break;
        case 'T': out.logs.push({ ...p, id: out.logs.length }); break;
        case 'L': out.lockers.push({ ...p, id: out.lockers.length }); break;
        case 'C': out.cams.push({ ...p, id: out.cams.length }); break;
        case 'V': out.consoles.push(p); break;
        case 'B': out.bottles.push({ ...p, id: out.bottles.length }); break;
        case '*': out.lamps.push(p); break;
        case 'M': out.monsterSpawns.push(p); break;
        case 'E': out.exit = p; break;
      }
    }
  }
  return out;
}

export function getMap(id) {
  const def = MAPS.find((m) => m.id === id) || MAPS[0];
  return parseMap(def);
}
