// Three.js scene: level geometry built from the map grid, props, players and monsters.
import * as THREE from 'three';
import { CELL, WALL_H } from '/shared/physics.js';

function canvasTex(size, draw, repeat = 1) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function grime(g, s, base, n = 1800, cracks = 8) {
  g.fillStyle = base; g.fillRect(0, 0, s, s);
  for (let i = 0; i < n; i++) {
    const v = Math.random() * 40 - 20;
    g.fillStyle = `rgba(${v > 0 ? 255 : 0},${v > 0 ? 255 : 0},${v > 0 ? 255 : 0},${Math.abs(v) / 400})`;
    const r = Math.random() * 6 + 1; g.fillRect(Math.random() * s, Math.random() * s, r, r);
  }
  g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1;
  for (let i = 0; i < cracks; i++) {
    g.beginPath(); let x = Math.random() * s, y = Math.random() * s; g.moveTo(x, y);
    for (let k = 0; k < 6; k++) { x += Math.random() * 30 - 15; y += Math.random() * 30 - 15; g.lineTo(x, y); }
    g.stroke();
  }
  const grd = g.createLinearGradient(0, 0, 0, s); grd.addColorStop(0.7, 'rgba(0,0,0,0)'); grd.addColorStop(1, 'rgba(20,10,0,.45)');
  g.fillStyle = grd; g.fillRect(0, 0, s, s);
}
function textSprite(text, color = '#fff', size = 48) {
  const c = document.createElement('canvas'); const g = c.getContext('2d');
  g.font = `bold ${size}px Courier New`; const w = Math.ceil(g.measureText(text).width) + 16;
  c.width = w; c.height = size + 16;
  g.font = `bold ${size}px Courier New`; g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(0, 0, w, c.height);
  g.fillStyle = color; g.textBaseline = 'middle'; g.fillText(text, 8, c.height / 2);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: true, transparent: true }));
  s.scale.set(w / c.height * 0.28, 0.28, 1);
  return s;
}

export class World {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.5;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(72, 1, 0.05, 120);
    this.scene.add(this.camera);
    // Local flashlight
    this.flash = new THREE.SpotLight(0xfff1d6, 40, 30, 0.5, 0.45, 1.5);
    this.flash.position.set(0.18, -0.15, 0);
    this.flash.target.position.set(0, 0, -1);
    this.camera.add(this.flash, this.flash.target);
    this.players = new Map();
    this.monsters = new Map();
    this.proj = new Map();
    this.time = 0;
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  clear() {
    if (this.level) { this.scene.remove(this.level); this.level.traverse((o) => { o.geometry?.dispose?.(); }); }
    for (const m of [this.players, this.monsters, this.proj]) { for (const o of m.values()) this.scene.remove(o.group || o); m.clear(); }
    this.level = null;
  }

  build(map) {
    this.clear();
    this.map = map;
    const th = map.theme;
    const L = this.level = new THREE.Group();
    this.scene.add(L);
    this.scene.fog = new THREE.FogExp2(th.fog, th.fogDensity);
    this.scene.background = new THREE.Color(th.fog);
    this.ambient = new THREE.AmbientLight(th.ambient, 6); L.add(this.ambient);
    L.add(new THREE.HemisphereLight(0x3a4458, 0x100c08, 1.6));

    const W = map.w * CELL, H = map.h * CELL;
    const wallTex = canvasTex(256, (g, s) => {
      grime(g, s, th.wall, 1800, 10);
      g.fillStyle = 'rgba(0,0,0,.25)'; for (let y = 0; y < s; y += 64) g.fillRect(0, y, s, 2);
      g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(0, s * 0.82, s, s * 0.18);
    });
    const floorTex = canvasTex(256, (g, s) => {
      grime(g, s, th.floor, 2400, 14);
      g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 2;
      for (let i = 0; i <= s; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, s); g.moveTo(0, i); g.lineTo(s, i); g.stroke(); }
    }, map.w);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.9, metalness: 0.05 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(W / 2, 0, H / 2);
    L.add(floor);
    if (!th.sky) {
      const ceilTex = canvasTex(256, (g, s) => grime(g, s, '#1a1c1c', 800, 4), map.w);
      const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ map: ceilTex, roughness: 1 }));
      ceil.rotation.x = Math.PI / 2; ceil.position.set(W / 2, WALL_H, H / 2);
      L.add(ceil);
    } else {
      // Open sky: a few distant building silhouettes and a sick moon.
      const moon = new THREE.Mesh(new THREE.SphereGeometry(4, 16, 12), new THREE.MeshBasicMaterial({ color: 0x8a7a5a, fog: false }));
      moon.position.set(W * 0.8, 40, -30); L.add(moon);
    }

    // Walls: only cells that touch open space are drawn.
    const wallCells = [];
    for (let z = 0; z < map.h; z++) for (let x = 0; x < map.w; x++) {
      if (map.grid[z][x] !== '#') continue;
      const open = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => { const r = map.grid[z + b]; return r && r[x + a] && r[x + a] !== '#'; });
      if (open) wallCells.push([x, z]);
    }
    const wallH = th.sky ? WALL_H * 2.2 : WALL_H;
    const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(CELL, wallH, CELL),
      new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.95 }), wallCells.length);
    const mtx = new THREE.Matrix4();
    wallCells.forEach(([x, z], i) => { mtx.makeTranslation(x * CELL + CELL / 2, wallH / 2, z * CELL + CELL / 2); walls.setMatrixAt(i, mtx); });
    L.add(walls);
    if (th.sky) {
      // lit windows on tall walls
      const winMat = new THREE.MeshBasicMaterial({ color: 0xffc070 });
      const win = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.6, 0.8), winMat, wallCells.length);
      let n = 0;
      for (const [x, z] of wallCells) {
        if (Math.random() > 0.18) continue;
        for (const [a, b, ry] of [[0, 1, 0], [0, -1, Math.PI], [1, 0, Math.PI / 2], [-1, 0, -Math.PI / 2]]) {
          const r = map.grid[z + b]; if (!r || !r[x + a] || r[x + a] === '#') continue;
          const m = new THREE.Matrix4().makeRotationY(ry);
          m.setPosition(x * CELL + CELL / 2 + a * (CELL / 2 + 0.01), 5 + Math.random() * 2, z * CELL + CELL / 2 + b * (CELL / 2 + 0.01));
          win.setMatrixAt(n++, m); break;
        }
      }
      win.count = n; L.add(win);
    }

    this.buildProps(map, L);
  }

  // Direction of the first open neighbour, so props sit against a wall facing the room.
  wallSide(cx, cz) {
    const g = this.map.grid;
    for (const [a, b] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) if (g[cz + b]?.[cx + a] === '#') return [a, b];
    return [0, -1];
  }
  placeAgainstWall(obj, p, inset = 1.5) {
    const [a, b] = this.wallSide(p.cx, p.cz);
    obj.position.set(p.x + a * inset, 0, p.z + b * inset);
    obj.rotation.y = Math.atan2(-a, -b);   // face away from the wall
    return obj;
  }

  buildProps(map, L) {
    const th = map.theme;
    const metal = new THREE.MeshStandardMaterial({ color: 0x4a4e50, roughness: 0.6, metalness: 0.6 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a1c1d, roughness: 0.8 });
    // Generators
    this.gens = map.gens.map((p) => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.1, 0.9), metal); body.position.y = 0.55; g.add(body);
      const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.05, 16), dark); fan.rotation.x = Math.PI / 2; fan.position.set(-0.35, 0.6, 0.46); g.add(fan);
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2a1a })); led.position.set(0.5, 0.95, 0.46); g.add(led);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.06, 0.02), new THREE.MeshBasicMaterial({ color: 0xe8c547 })); bar.position.set(0.3, 0.75, 0.46); bar.scale.x = 0.001; g.add(bar);
      const light = { color: new THREE.Color(), intensity: 0 }; // emissive LED only: keeps the light budget small
      this.placeAgainstWall(g, p, 1.3);
      L.add(g);
      return { g, led, bar, light, fan };
    });
    // Log terminals
    this.logs = map.logs.map((p) => {
      const g = new THREE.Group();
      const desk = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.8, 0.6), dark); desk.position.y = 0.4; g.add(desk);
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.45), new THREE.MeshBasicMaterial({ color: 0x3cff6a }));
      scr.position.set(0, 1.15, 0.05); scr.rotation.x = -0.2; g.add(scr);
      const mon = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.55, 0.35), dark); mon.position.set(0, 1.15, -0.15); g.add(mon);
      const light = { color: new THREE.Color(), intensity: 0 };
      this.placeAgainstWall(g, p, 1.5);
      L.add(g);
      return { g, scr, light };
    });
    // Lockers
    const lockerMat = new THREE.MeshStandardMaterial({ color: 0x3c4a44, roughness: 0.5, metalness: 0.5 });
    this.lockers = map.lockers.map((p) => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.0, 2.1, 0.7), lockerMat); body.position.y = 1.05; g.add(body);
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.95, 0.04), lockerMat); door.position.set(0, 1.05, 0.37); g.add(door);
      for (let i = 0; i < 4; i++) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.03, 0.01), dark); s.position.set(0, 1.7 - i * 0.07, 0.4); g.add(s); }
      this.placeAgainstWall(g, p, 1.55);
      L.add(g);
      return { g, door };
    });
    // Bottles
    const bottleMat = new THREE.MeshStandardMaterial({ color: 0x2f6a3a, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.85, emissive: 0x0a2a10 });
    this.bottleGeo = new THREE.CylinderGeometry(0.06, 0.08, 0.32, 8);
    this.bottleMat = bottleMat;
    this.bottles = map.bottles.map((p) => {
      const m = new THREE.Mesh(this.bottleGeo, bottleMat); m.position.set(p.x + 0.4, 0.16, p.z - 0.3); L.add(m);
      return m;
    });
    // CCTV cameras (wall mounted)
    this.cams = map.cams.map((p) => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.2, 0.45), dark); body.position.set(0, 3.0, 0.3); g.add(body);
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 4), new THREE.MeshBasicMaterial({ color: 0xff0000 })); led.position.set(0.08, 3.08, 0.53); g.add(led);
      this.placeAgainstWall(g, p, 1.9);
      L.add(g);
      return { g, led, p };
    });
    // CCTV consoles
    for (const p of map.consoles) {
      const g = new THREE.Group();
      const desk = new THREE.Mesh(new THREE.BoxGeometry(2, 0.8, 0.8), dark); desk.position.y = 0.4; g.add(desk);
      for (let i = 0; i < 3; i++) {
        const s = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.4), new THREE.MeshBasicMaterial({ color: 0x8090a0 }));
        s.position.set(-0.62 + i * 0.62, 1.2, -0.05); g.add(s);
      }
      const light = new THREE.PointLight(0x90b0d0, 1.5, 5, 2); light.position.set(0, 1.4, 0.7); g.add(light);
      const label = textSprite('CCTV', '#9fc'); label.position.set(0, 1.75, 0); g.add(label);
      this.placeAgainstWall(g, p, 1.4);
      L.add(g);
    }
    // Exit door
    if (map.exit) {
      const p = map.exit, g = new THREE.Group();
      const door = new THREE.Mesh(new THREE.BoxGeometry(CELL, WALL_H, 0.3), new THREE.MeshStandardMaterial({ color: 0x5a2a20, roughness: 0.6, metalness: 0.4 }));
      door.position.y = WALL_H / 2; g.add(door);
      const sign = textSprite('EXIT', '#ff3a2a', 64); sign.position.set(0, WALL_H - 0.5, 0.3); sign.scale.multiplyScalar(2); g.add(sign);
      const light = new THREE.PointLight(0xff2010, 3, 10, 2); light.position.set(0, WALL_H - 0.6, 0.8); g.add(light);
      g.position.set(p.x, 0, p.z);
      // Face the open neighbour.
      const gr = map.grid;
      for (const [a, b] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) if (gr[p.cz + b]?.[p.cx + a] !== '#') { g.rotation.y = Math.atan2(a, b); break; }
      L.add(g);
      this.exit = { g, door, light };
    }
    // Lamps: a few real lights, the rest emissive fixtures only.
    this.lamps = [];
    const fixtureMat = new THREE.MeshBasicMaterial({ color: th.lamp });
    map.lamps.forEach((p, i) => {
      const fix = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.08, 0.25), fixtureMat.clone());
      fix.position.set(p.x, WALL_H - 0.05, p.z);
      L.add(fix);
      const light = new THREE.PointLight(th.lamp, 7, 13, 1.8);
      light.position.set(p.x, WALL_H - 0.4, p.z);
      L.add(light);
      this.lamps.push({ light, fix, base: 7, phase: Math.random() * 100, flicker: i % 2 === 0 });
    });
  }

  // ---------- entities ----------
  makePlayer(info) {
    const group = new THREE.Group();
    const col = new THREE.Color(info.color || '#888');
    const mat = new THREE.MeshStandardMaterial({ color: col.clone().multiplyScalar(0.55), roughness: 0.8 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.9, 4, 8), mat); body.position.y = 0.85; group.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8), new THREE.MeshStandardMaterial({ color: 0x9a8a78, roughness: 0.7 })); head.position.y = 1.58; group.add(head);
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.36), new THREE.MeshBasicMaterial({ color: col })); vest.position.y = 1.15; group.add(vest);
    // Flashlight beam: a cheap additive cone instead of a real light per teammate.
    const beam = new THREE.Mesh(new THREE.ConeGeometry(1.6, 9, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xfff1d0, transparent: true, opacity: 0.05, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    beam.geometry.translate(0, -4.5, 0); beam.geometry.rotateX(-Math.PI / 2);
    beam.position.set(0.2, 1.4, -0.2); group.add(beam);
    const label = textSprite(info.name, info.color); label.position.y = 2.1; group.add(label);
    this.scene.add(group);
    return { group, body, head, beam, label, x: 0, z: 0, yaw: 0, init: false };
  }

  makeMonster(type) {
    const group = new THREE.Group();
    const parts = {};
    const skin = (c, r = 0.8, e = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, emissive: e });
    const eye = (c) => new THREE.MeshBasicMaterial({ color: c });
    switch (type) {
      case 'stalker': { // tall, eyeless, hunched, long arms
        const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.2, 4, 8), skin(0x8a8478)); torso.position.y = 1.5; torso.rotation.x = 0.35; group.add(torso);
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), skin(0x9a9488)); head.position.set(0, 2.25, -0.35); head.scale.set(1, 1.3, 1); group.add(head);
        const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.22, 0.05), eye(0x200000)); mouth.position.set(0, 2.15, -0.56); group.add(mouth);
        for (const s of [-1, 1]) {
          const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.04, 1.5, 6), skin(0x8a8478)); arm.position.set(0.38 * s, 1.35, -0.2); arm.rotation.z = 0.1 * s; group.add(arm); parts['arm' + s] = arm;
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.05, 1.0, 6), skin(0x6a645a)); leg.position.set(0.15 * s, 0.5, 0); group.add(leg); parts['leg' + s] = leg;
        }
        parts.head = head; break;
      }
      case 'crawler': { // low, long, many limbs
        const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.4, 4, 8), skin(0x3a2a26, 0.5)); body.rotation.x = Math.PI / 2; body.position.y = 0.45; group.add(body);
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), skin(0x4a3430)); head.position.set(0, 0.55, -1.0); group.add(head);
        for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 4), eye(0xffe060)); e.position.set(0.1 * s, 0.62, -1.22); group.add(e); }
        parts.legs = [];
        for (let i = 0; i < 6; i++) {
          const s = i % 2 ? 1 : -1; const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.02, 0.9, 5), skin(0x2a1e1a));
          leg.position.set(0.45 * s, 0.35, -0.6 + Math.floor(i / 2) * 0.6); leg.rotation.z = 1.0 * s; group.add(leg); parts.legs.push(leg);
        }
        parts.head = head; break;
      }
      case 'watcher': { // static man: black silhouette, white noise face
        const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.7, 4, 8), skin(0x050505, 1)); body.position.y = 1.25; group.add(body);
        const faceTex = new THREE.DataTexture(new Uint8Array(32 * 32 * 4), 32, 32); faceTex.needsUpdate = true;
        const face = new THREE.Mesh(new THREE.SphereGeometry(0.26, 14, 10), new THREE.MeshBasicMaterial({ map: faceTex }));
        face.position.y = 2.45; group.add(face);
        parts.face = face; parts.faceTex = faceTex; break;
      }
      case 'shade': { // smoke cluster with red eyes
        const mat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.75, depthWrite: false });
        parts.puffs = [];
        for (let i = 0; i < 9; i++) {
          const p = new THREE.Mesh(new THREE.SphereGeometry(0.35 + Math.random() * 0.3, 10, 8), mat);
          p.position.set((Math.random() - 0.5) * 0.7, 0.6 + i * 0.2, (Math.random() - 0.5) * 0.5); group.add(p); parts.puffs.push(p);
        }
        for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 4), eye(0xff1010)); e.position.set(0.12 * s, 2.0, -0.42); group.add(e); }
        break;
      }
      case 'mimic': { // almost a teammate. Almost.
        const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.0, 4, 8), skin(0x4a4a48)); body.position.y = 0.9; group.add(body);
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8), skin(0xb0a490)); head.position.y = 1.72; head.rotation.z = 0.6; group.add(head);
        const vest = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.36), eye(0x777777)); vest.position.y = 1.2; group.add(vest);
        const smile = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.02), eye(0x000000)); smile.position.set(0, 1.66, -0.2); group.add(smile);
        parts.head = head; break;
      }
    }
    this.scene.add(group);
    return { group, parts, type, x: 0, z: 0, yaw: 0, init: false, phase: Math.random() * 10 };
  }

  syncPlayers(list, roster, myId, dt) {
    const seen = new Set();
    for (const p of list) {
      if (p.id === myId) continue;
      seen.add(p.id);
      let e = this.players.get(p.id);
      if (!e) { const info = roster.find((r) => r.id === p.id) || { name: '?', color: '#888' }; e = this.makePlayer(info); this.players.set(p.id, e); }
      e.target = p;
    }
    for (const [id, e] of this.players) if (!seen.has(id)) { this.scene.remove(e.group); this.players.delete(id); }
    const k = 1 - Math.exp(-dt * 14);
    for (const e of this.players.values()) {
      const p = e.target;
      if (!e.init) { e.x = p.x; e.z = p.z; e.yaw = p.yaw; e.init = true; }
      const ox = e.x, oz = e.z;
      e.x += (p.x - e.x) * k; e.z += (p.z - e.z) * k;
      e.yaw += angleDelta(p.yaw, e.yaw) * k;
      e.moved = Math.hypot(e.x - ox, e.z - oz);
      const vis = p.st === 'alive' || p.st === 'downed';
      e.group.visible = vis && p.h === -1;
      e.group.position.set(e.x, 0, e.z);
      e.group.rotation.set(0, e.yaw, 0);
      const down = p.st === 'downed';
      e.body.rotation.x = down ? Math.PI / 2 : 0;
      e.body.position.y = down ? 0.3 : p.c ? 0.6 : 0.85;
      e.head.position.set(0, down ? 0.3 : p.c ? 1.2 : 1.58, down ? -0.75 : 0);
      e.beam.visible = !!p.l && !down;
      e.beam.rotation.x = p.pitch || 0;
      e.label.position.y = down ? 0.9 : 2.1;
    }
  }

  syncMonsters(list, dt) {
    const seen = new Set();
    for (const m of list) {
      seen.add(m.id);
      let e = this.monsters.get(m.id);
      if (!e) { e = this.makeMonster(m.type); this.monsters.set(m.id, e); }
      e.target = m;
    }
    for (const [id, e] of this.monsters) if (!seen.has(id)) { this.scene.remove(e.group); this.monsters.delete(id); }
    const k = 1 - Math.exp(-dt * 12);
    for (const e of this.monsters.values()) {
      const m = e.target;
      if (!e.init) { e.x = m.x; e.z = m.z; e.yaw = m.yaw; e.init = true; }
      e.x += (m.x - e.x) * k; e.z += (m.z - e.z) * k;
      e.yaw += angleDelta(m.yaw, e.yaw) * k;
      e.phase += dt * (1 + m.sp * 2);
      e.group.position.set(e.x, 0, e.z);
      e.group.rotation.y = e.yaw;
      const P = e.parts, ph = e.phase;
      switch (e.type) {
        case 'stalker':
          P.head.rotation.z = Math.sin(ph * 0.7) * 0.4; // tilting toward sounds
          P['arm-1'].rotation.x = Math.sin(ph * 3) * 0.5; P.arm1.rotation.x = -Math.sin(ph * 3) * 0.5;
          P['leg-1'].rotation.x = Math.sin(ph * 3) * 0.5; P.leg1.rotation.x = -Math.sin(ph * 3) * 0.5;
          break;
        case 'crawler':
          P.legs.forEach((l, i) => { l.rotation.x = Math.sin(ph * 8 + i) * 0.6; });
          e.group.position.y = Math.abs(Math.sin(ph * 8)) * 0.05;
          break;
        case 'watcher': {
          const d = P.faceTex.image.data;
          for (let i = 0; i < d.length; i += 4) { const v = Math.random() * 255; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
          P.faceTex.needsUpdate = true;
          // Small jitter when it moves: it "skips" frames rather than walking.
          e.group.position.x += m.st === 'frozen' ? 0 : (Math.random() - 0.5) * 0.04;
          break;
        }
        case 'shade':
          P.puffs.forEach((p, i) => { p.position.x += Math.sin(ph * 2 + i) * 0.003; p.scale.setScalar(1 + Math.sin(ph * 3 + i) * 0.12); });
          e.group.position.y = 0.2 + Math.sin(ph) * 0.1;
          break;
        case 'mimic':
          P.head.rotation.z = 0.6 + Math.sin(ph * 0.3) * 0.2;
          e.group.position.y = Math.abs(Math.sin(ph * 2)) * 0.04;
          break;
      }
    }
  }

  syncProjectiles(list) {
    const seen = new Set();
    for (const b of list) {
      seen.add(b.id);
      let m = this.proj.get(b.id);
      if (!m) { m = new THREE.Mesh(this.bottleGeo, this.bottleMat); this.scene.add(m); this.proj.set(b.id, m); }
      m.position.set(b.x, b.y, b.z);
      m.rotation.x += 0.4; m.rotation.z += 0.25;
    }
    for (const [id, m] of this.proj) if (!seen.has(id)) { this.scene.remove(m); this.proj.delete(id); }
  }

  syncWorld(w, exitOpen, dt) {
    this.time += dt;
    w.gens.forEach((v, i) => {
      const g = this.gens[i]; if (!g) return;
      const done = v >= 1;
      g.led.material.color.setHex(done ? 0x30ff50 : 0xff2a1a);
      g.light.color.setHex(done ? 0x30ff50 : 0xff3020);
      g.bar.scale.x = Math.max(0.001, v);
      g.bar.position.x = 0.3 - 0.3 * (1 - v);
      if (done) g.fan.rotation.y += dt * 20;
    });
    w.logs.forEach((found, i) => {
      const l = this.logs[i]; if (!l) return;
      const c = found ? 0x183a20 : (Math.sin(this.time * 4 + i) > 0 ? 0x3cff6a : 0x20a040);
      l.scr.material.color.setHex(c); l.light.intensity = found ? 0.2 : 1.2;
    });
    w.lockers.forEach((occ, i) => { const l = this.lockers[i]; if (l) l.door.position.z = occ ? 0.37 : 0.37; });
    w.bottles.forEach((a, i) => { if (this.bottles[i]) this.bottles[i].visible = a; });
    if (this.exit) {
      const target = exitOpen ? WALL_H - 0.2 : 0;
      this.exit.door.position.y += (WALL_H / 2 + target - this.exit.door.position.y) * Math.min(1, dt * 1.5);
      this.exit.light.color.setHex(exitOpen ? 0x30ff50 : 0xff2010);
    }
    // Lamp flicker; flicker harder when a monster is near the lamp.
    for (const l of this.lamps) {
      let near = 99;
      for (const m of this.monsters.values()) near = Math.min(near, Math.hypot(m.x - l.light.position.x, m.z - l.light.position.z));
      let k = 1;
      if (l.flicker) { l.phase += dt; k = Math.sin(l.phase * 13) * Math.sin(l.phase * 7.3) > 0.85 ? 0.15 : 1; }
      if (near < 7) k *= Math.random() > 0.5 ? 0.05 : 1;
      l.light.intensity = l.base * k;
      l.fix.material.color.setScalar(k > 0.5 ? 1 : 0.15).multiply(new THREE.Color(this.map.theme.lamp));
    }
    for (const c of this.cams) c.led.visible = Math.sin(this.time * 3) > 0;
  }

  render() { this.renderer.render(this.scene, this.camera); }

  // CCTV uses infrared: much brighter ambient, thinner fog, and camera housings hidden.
  setNightVision(on) {
    if (!this.map || this.nv === on) return;
    this.nv = on;
    this.ambient.intensity = on ? 2.2 : 6;
    this.ambient.color.setHex(on ? 0x9dffb0 : this.map.theme.ambient);
    this.scene.fog.density = this.map.theme.fogDensity * (on ? 0.45 : 1);
    for (const c of this.cams) c.g.visible = !on;
  }

  // Adaptive resolution: drop the pixel ratio when frames are slow (phones), raise it when fast.
  adapt(dt) {
    this.ft = (this.ft ?? 0.016) * 0.95 + dt * 0.05;
    this.adaptT = (this.adaptT ?? 0) + dt;
    if (this.adaptT < 2) return;
    this.adaptT = 0;
    const max = Math.min(devicePixelRatio, 1.5);
    let pr = this.renderer.getPixelRatio();
    if (this.ft > 0.036 && pr > 0.6) pr = Math.max(0.6, pr - 0.2);
    else if (this.ft < 0.018 && pr < max) pr = Math.min(max, pr + 0.1);
    else return;
    this.renderer.setPixelRatio(pr);
    this.resize();
  }
}

function angleDelta(a, b) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }
