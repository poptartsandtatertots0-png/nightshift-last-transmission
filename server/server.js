// NIGHTSHIFT: LAST TRANSMISSION – game server.
// Serves the client and runs authoritative rooms over WebSocket.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game } from './game.js';
import { MAPS } from '../shared/maps.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 8080;
const TICK_MS = 50;
const MAX_PLAYERS = 8;
const LOBBY_DROP_MS = 30_000;
const EMPTY_ROOM_MS = 120_000;
const COLORS = ['#e8c547', '#4fc3f7', '#ef5350', '#66bb6a', '#ab47bc', '#ff8a65', '#26c6da', '#d4e157'];

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const MOUNTS = [
  ['/shared/', path.join(ROOT, 'shared')],
  ['/vendor/', path.join(ROOT, 'node_modules/three/build')],
  ['/', path.join(ROOT, 'public')],
];

const rooms = new Map();

// ---------------------------------------------------------------- HTTP ----
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  for (const [prefix, dir] of MOUNTS) {
    if (!pathname.startsWith(prefix)) continue;
    const file = path.resolve(dir, '.' + pathname.slice(prefix.length - 1));
    if (!file.startsWith(dir + path.sep)) break;     // path traversal guard
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(data);
    });
    return;
  }
  res.writeHead(404); res.end('Not found');
});

// ---------------------------------------------------------------- Rooms ---
function makeCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c;
  do { c = Array.from({ length: 4 }, () => A[crypto.randomInt(A.length)]).join(''); } while (rooms.has(c));
  return c;
}
const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);

class Room {
  constructor() {
    this.code = makeCode();
    this.players = new Map();   // id -> member
    this.hostId = null;
    this.map = MAPS[0].id;
    this.game = null;
    this.emptySince = 0;
    rooms.set(this.code, this);
  }

  addMember(ws, name) {
    const used = new Set([...this.players.values()].map((m) => m.color));
    const m = {
      id: crypto.randomBytes(4).toString('hex'), token: crypto.randomBytes(16).toString('hex'),
      name, ws, ready: false, connected: true, color: COLORS.find((c) => !used.has(c)) || COLORS[0], dropTimer: null,
    };
    this.players.set(m.id, m);
    if (!this.hostId) this.hostId = m.id;
    this.bind(m, ws);
    send(ws, { t: 'joined', you: m.id, token: m.token, code: this.code });
    this.broadcast({ t: 'ev', e: 'joined', name });
    this.sendLobby();
    return m;
  }

  bind(m, ws) {
    m.ws = ws;
    m.connected = true;
    ws.member = m;
    ws.room = this;
    clearTimeout(m.dropTimer);
    this.emptySince = 0;
    if (this.game) {
      const gp = this.game.players.get(m.id);
      if (gp) { gp.connected = true; gp.dcT = 0; }
    }
  }

  resume(m, ws) {
    if (m.ws && m.ws !== ws) { m.ws.member = null; try { m.ws.close(4000, 'replaced'); } catch {} }
    this.bind(m, ws);
    send(ws, { t: 'joined', you: m.id, token: m.token, code: this.code, resumed: true });
    this.sendLobby();
    if (this.game) send(ws, this.startMessage());
    this.broadcast({ t: 'ev', e: 'reconnected', name: m.name });
  }

  onDisconnect(m) {
    if (m.ws?.member !== m && m.ws) return;
    m.connected = false;
    m.ws = null;
    if (this.game) {
      const gp = this.game.players.get(m.id);
      if (gp) gp.connected = false;
    } else {
      m.dropTimer = setTimeout(() => this.removeMember(m.id, 'left'), LOBBY_DROP_MS);
    }
    this.broadcast({ t: 'ev', e: 'disconnected', name: m.name });
    this.migrateHost();
    this.sendLobby();
    if (![...this.players.values()].some((p) => p.connected)) this.emptySince = Date.now();
  }

  removeMember(id, reason) {
    const m = this.players.get(id);
    if (!m) return;
    clearTimeout(m.dropTimer);
    this.players.delete(id);
    if (m.ws) { send(m.ws, { t: 'kicked', reason }); m.ws.member = null; m.ws.room = null; }
    if (this.game) {
      const gp = this.game.players.get(id);
      if (gp && (gp.state === 'alive' || gp.state === 'downed')) { gp.state = 'dead'; this.game.releaseLocker(gp); }
      this.game.checkEnd();
    }
    this.broadcast({ t: 'ev', e: 'left', name: m.name });
    this.migrateHost();
    this.sendLobby();
    if (this.players.size === 0) rooms.delete(this.code);
  }

  migrateHost() {
    const host = this.players.get(this.hostId);
    if (host && host.connected) return;
    const next = [...this.players.values()].find((p) => p.connected);
    if (next && next.id !== this.hostId) {
      this.hostId = next.id;
      this.broadcast({ t: 'ev', e: 'newHost', name: next.name });
    } else if (!host) {
      this.hostId = next ? next.id : null;
    }
  }

  lobbyState() {
    return {
      t: 'lobby', code: this.code, host: this.hostId, map: this.map, inGame: !!this.game,
      players: [...this.players.values()].map((m) => ({ id: m.id, name: m.name, ready: m.ready, on: m.connected, color: m.color })),
    };
  }
  sendLobby() { this.broadcast(this.lobbyState()); }

  startMessage() {
    return { t: 'start', map: this.game.map.id,
      roster: [...this.game.players.values()].map((p) => ({ id: p.id, name: p.name, color: p.color })) };
  }

  start() {
    const roster = [...this.players.values()].filter((m) => m.connected).map((m) => ({ id: m.id, name: m.name, color: m.color }));
    if (!roster.length) return;
    this.game = new Game(this, this.map, roster);
    this.broadcast(this.startMessage());
    this.sendLobby();
  }

  endGame(info) {
    this.broadcast({ t: 'end', ...info });
    this.game = null;
    for (const m of this.players.values()) m.ready = false;
    // Players who dropped during the game and never came back leave now.
    for (const m of [...this.players.values()]) if (!m.connected) this.removeMember(m.id, 'left');
    this.sendLobby();
  }

  broadcast(msg) {
    const s = JSON.stringify(msg);
    for (const m of this.players.values()) if (m.ws && m.ws.readyState === 1) m.ws.send(s);
  }
}

function send(ws, msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }

// ------------------------------------------------------------ WebSocket ---
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

wss.on('connection', (ws) => {
  ws.msgCount = 0;
  ws.on('message', (raw) => {
    if (++ws.msgCount > 150) return;      // per-second flood guard, reset below
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;
    try { handle(ws, msg); } catch (e) { console.error('handler error', e); }
  });
  ws.on('close', () => { if (ws.member && ws.room) ws.room.onDisconnect(ws.member); });
});
setInterval(() => { for (const ws of wss.clients) ws.msgCount = 0; }, 1000);

function handle(ws, msg) {
  const room = ws.room, me = ws.member;
  switch (msg.t) {
    case 'ping': send(ws, { t: 'pong', ts: msg.ts }); return;
    case 'create': {
      if (me) return;
      const name = cleanName(msg.name);
      if (!name) return send(ws, { t: 'error', code: 'errName' });
      new Room().addMember(ws, name);
      return;
    }
    case 'join': {
      if (me) return;
      const name = cleanName(msg.name);
      if (!name) return send(ws, { t: 'error', code: 'errName' });
      const r = rooms.get(String(msg.code || '').toUpperCase().trim());
      if (!r) return send(ws, { t: 'error', code: 'errRoom' });
      if (r.game) return send(ws, { t: 'error', code: 'errStarted' });
      if (r.players.size >= MAX_PLAYERS) return send(ws, { t: 'error', code: 'errFull' });
      r.addMember(ws, name);
      return;
    }
    case 'resume': {
      if (me) return;
      const r = rooms.get(String(msg.code || '').toUpperCase());
      const m = r && [...r.players.values()].find((p) => p.token === msg.token);
      if (!m) return send(ws, { t: 'error', code: 'errRoom', resume: true });
      r.resume(m, ws);
      return;
    }
  }
  if (!room || !me) return;
  const isHost = room.hostId === me.id;
  switch (msg.t) {
    case 'ready': me.ready = !!msg.v; room.sendLobby(); break;
    case 'map': if (isHost && !room.game && MAPS.some((m) => m.id === msg.id)) { room.map = msg.id; room.sendLobby(); } break;
    case 'start': if (isHost && !room.game) room.start(); break;
    case 'kick': if (isHost && msg.id !== me.id) room.removeMember(msg.id, 'kicked'); break;
    case 'leave': room.removeMember(me.id, 'left'); break;
    case 'in': if (room.game) room.game.onInput(me.id, msg); break;
    case 'act': if (room.game) room.game.onAction(me.id, msg); break;
    case 'chat': {
      const text = String(msg.text || '').replace(/[\u0000-\u001f]/g, '').slice(0, 140).trim();
      if (text) room.broadcast({ t: 'chat', id: me.id, name: me.name, text });
      break;
    }
    case 'dev': {
      // Test hook: teleport and freeze monsters. Only when the server is started with NS_DEV=1.
      if (process.env.NS_DEV !== '1' || !room.game) break;
      const gp = room.game.players.get(me.id);
      if (gp && Number.isFinite(msg.x) && Number.isFinite(msg.z)) { gp.x = msg.x; gp.z = msg.z; }
      if (msg.monsters) for (const [i, mm] of msg.monsters.entries()) { const m = room.game.monsters[i]; if (m) { m.x = mm.x; m.z = mm.z; m.grace = 999; m.cooldown = 999; } }
      if (msg.freeze) room.game.monsters.forEach((m) => { m.grace = 999; m.cooldown = 999; });
      break;
    }
    case 'quick': {
      const q = Math.max(1, Math.min(4, msg.q | 0));
      const gp = room.game?.players.get(me.id);
      room.broadcast({ t: 'quick', id: me.id, name: me.name, q, x: gp?.x, z: gp?.z });
      break;
    }
  }
}

// ----------------------------------------------------------- Tick loop ----
let last = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  for (const room of rooms.values()) {
    if (room.emptySince && Date.now() - room.emptySince > EMPTY_ROOM_MS) { rooms.delete(room.code); continue; }
    if (!room.game) continue;
    room.game.update(dt);
    if (room.game) room.broadcast(room.game.snapshot());
  }
}, TICK_MS);

server.listen(PORT, () => console.log(`NIGHTSHIFT server on http://localhost:${PORT}`));

export { server, rooms };
