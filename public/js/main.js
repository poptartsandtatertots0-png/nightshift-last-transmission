// Client entry: UI screens, networking, input, client-side prediction and HUD.
import { World } from './world.js';
import * as A from './audio.js';
import { t as tr, logText, endingText, LANGS } from '/shared/i18n.js';
import { MAPS, getMap } from '/shared/maps.js';
import { makeSolid, stepPlayer, CELL, EYE_H, CROUCH_EYE_H, STAMINA, BATTERY, cellAt } from '/shared/physics.js';
import { findFocus, nearConsole } from '/shared/interact.js';

const $ = (id) => document.getElementById(id);
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
if (isTouch) document.body.classList.add('touch');

// ------------------------------------------------------------ i18n ----
let lang = localStorage.getItem('ns_lang') || (navigator.language || 'en').slice(0, 2);
if (!LANGS.includes(lang)) lang = 'en';
const T = (k) => tr(lang, k);
function applyLang() {
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = T(el.dataset.t);
  for (const el of document.querySelectorAll('[data-ph]')) el.placeholder = T(el.dataset.ph);
  $('langSel').value = lang;
  if (!isTouch) { $('vTransmit').querySelector('b').append(' [T]'); $('vJam').querySelector('b').append(' [J]'); }
  if (lobby) renderLobby();
}

// ------------------------------------------------------------ state ----
let ws = null, myId = null, lobby = null, session = JSON.parse(sessionStorage.getItem('ns_session') || 'null');
let game = null;           // { map, mapDef, solid, roster, snap, ... }
let world = null;
let reconnectT = 0, wantConnected = false, lastPing = 0, rtt = 0;
let sens = Number(localStorage.getItem('ns_sens') || 1);

function show(id) {
  for (const s of ['menu', 'lobby', 'end']) $(s).classList.toggle('hidden', s !== id);
  $('hud').classList.toggle('hidden', id !== 'hud');
  if (id !== 'hud' && document.pointerLockElement) document.exitPointerLock();
}

// ------------------------------------------------------------ net -----
function connect() {
  wantConnected = true;
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  ws = new WebSocket(url);
  ws.onopen = () => {
    $('conn').classList.add('hidden');
    reconnectT = 0;
    if (session) send({ t: 'resume', code: session.code, token: session.token });
    for (const m of queued.splice(0)) send(m);
  };
  ws.onmessage = (e) => onMessage(JSON.parse(e.data));
  ws.onclose = () => {
    ws = null;
    if (!wantConnected) return;
    $('conn').textContent = T('reconnecting');
    $('conn').classList.remove('hidden');
    reconnectT = Math.min(5000, (reconnectT || 500) * 1.6);
    setTimeout(connect, reconnectT);
  };
}
const queued = [];
function send(m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); else if (m.t === 'create' || m.t === 'join') queued.push(m); }

function onMessage(m) {
  switch (m.t) {
    case 'pong': rtt = performance.now() - m.ts; $('latency').textContent = `${Math.round(rtt)} ms`; break;
    case 'joined':
      myId = m.you;
      session = { code: m.code, token: m.token };
      sessionStorage.setItem('ns_session', JSON.stringify(session));
      if (!game) show('lobby');
      break;
    case 'error':
      if (m.resume) { session = null; sessionStorage.removeItem('ns_session'); show('menu'); return; }
      $('menuErr').textContent = T(m.code);
      break;
    case 'kicked':
      leaveToMenu(m.reason === 'kicked' ? T('kick') : '');
      break;
    case 'lobby': lobby = m; renderLobby(); break;
    case 'start': startGame(m); break;
    case 'snap': if (game) onSnap(m); break;
    case 'ev': onEvent(m); break;
    case 'chat': chatLine(m.name, m.text); break;
    case 'quick':
      feed(`${m.name}: ${T('q' + m.q)}`);
      A.play('radio', m.x, m.z);
      if (game && m.x != null) game.pings.push({ x: m.x, z: m.z, t: 5, q: m.q });
      break;
    case 'end': endGame(m); break;
  }
}

function leaveToMenu(msg) {
  send({ t: 'leave' });
  session = null; sessionStorage.removeItem('ns_session');
  lobby = null; game = null; myId = null;
  wantConnected = false;
  try { ws?.close(); } catch {}
  $('menuErr').textContent = msg || '';
  show('menu');
  setTimeout(connect, 50);
}

// ------------------------------------------------------------ menu ----
$('nameIn').value = localStorage.getItem('ns_name') || '';
$('langSel').onchange = (e) => { lang = e.target.value; localStorage.setItem('ns_lang', lang); applyLang(); };
function nameOk() {
  const n = $('nameIn').value.trim();
  if (!n) { $('menuErr').textContent = T('errName'); return null; }
  localStorage.setItem('ns_name', n); return n;
}
$('createBtn').onclick = () => { const n = nameOk(); if (n) { A.initAudio(); send({ t: 'create', name: n }); } };
$('joinBtn').onclick = () => { const n = nameOk(); if (n) { A.initAudio(); send({ t: 'join', name: n, code: $('codeIn').value }); } };
$('codeIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('joinBtn').click(); });
// ?room=ABCD links prefill the join code
const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) $('codeIn').value = urlRoom.toUpperCase().slice(0, 4);

// ------------------------------------------------------------ lobby ---
function renderLobby() {
  if (!lobby) return;
  const isHost = lobby.host === myId;
  $('roomCode').textContent = lobby.code;
  const ul = $('playerList'); ul.replaceChildren();
  for (const p of lobby.players) {
    const li = document.createElement('li');
    li.style.borderColor = p.color;
    if (!p.on) li.classList.add('off');
    const name = document.createElement('span'); name.textContent = p.name; li.append(name);
    if (p.id === lobby.host) { const tg = document.createElement('span'); tg.className = 'tag'; tg.textContent = T('host'); li.append(tg); }
    const rd = document.createElement('span'); rd.className = 'rd' + (p.ready ? ' ok' : ''); rd.textContent = p.ready ? T('ready') : T('notReady'); li.append(rd);
    if (isHost && p.id !== myId) {
      const k = document.createElement('button'); k.className = 'small'; k.textContent = T('kick'); k.onclick = () => send({ t: 'kick', id: p.id }); li.append(k);
    }
    ul.append(li);
  }
  const ml = $('mapList'); ml.replaceChildren();
  for (const m of MAPS) {
    const b = document.createElement('button');
    b.textContent = T('map_' + m.id);
    b.className = m.id === lobby.map ? 'sel' : '';
    b.disabled = !isHost;
    b.onclick = () => send({ t: 'map', id: m.id });
    ml.append(b);
  }
  const def = MAPS.find((m) => m.id === lobby.map);
  const mi = $('monsterInfo'); mi.replaceChildren();
  for (const type of new Set(def.monsters)) {
    const d = document.createElement('div');
    const b = document.createElement('b'); b.textContent = T('monster_' + type) + ': ';
    d.append(b, T('hint_' + type)); mi.append(d);
  }
  const me = lobby.players.find((p) => p.id === myId);
  $('readyBtn').textContent = me?.ready ? T('notReady') : T('ready');
  $('startBtn').classList.toggle('hidden', !isHost);
  $('lobbyNote').textContent = isHost ? T('solo') : T('waitHost');
  if (!$('settingsRow')) buildSettings();
}
$('readyBtn').onclick = () => { const me = lobby?.players.find((p) => p.id === myId); send({ t: 'ready', v: !me?.ready }); };
$('startBtn').onclick = () => send({ t: 'start' });
$('leaveBtn').onclick = () => leaveToMenu();
$('copyBtn').onclick = async () => {
  const link = `${location.origin}${location.pathname}?room=${lobby.code}`;
  try { await navigator.clipboard.writeText(link); $('copyBtn').textContent = T('copied'); } catch { $('copyBtn').textContent = lobby.code; }
  setTimeout(() => ($('copyBtn').textContent = T('copy')), 1500);
};
function buildSettings() {
  const row = document.createElement('div'); row.id = 'settingsRow'; row.className = 'row small';
  const mk = (key, min, max, step, val, on) => {
    const l = document.createElement('label'); l.className = 'inline';
    const s = document.createElement('span'); s.dataset.t = key; s.textContent = T(key);
    const r = document.createElement('input'); r.type = 'range'; r.min = min; r.max = max; r.step = step; r.value = val; r.oninput = () => on(+r.value);
    l.append(s, r); return l;
  };
  row.append(
    mk('sensitivity', 0.3, 2.5, 0.1, sens, (v) => { sens = v; localStorage.setItem('ns_sens', v); }),
    mk('volume', 0, 1, 0.05, A.getVolume(), (v) => A.setVolume(v)),
  );
  $('lobbyNote').before(row);
}

// ------------------------------------------------------------ game ----
function startGame(m) {
  A.initAudio();
  const map = getMap(m.map);
  if (!world) world = new World($('view'));
  world.build(map);
  game = {
    map, roster: m.roster, solid: null, state: { exitOpen: false }, snap: null,
    pred: null, prev: null, pending: [], seq: 0, sendAcc: 0, alpha: 0,
    yaw: Math.PI * 1.5, pitch: 0, explored: new Uint8Array(map.w * map.h), pings: [], ghosts: [],
    stepT: 0, cctv: false, camIdx: 0, spectate: 0, readLogT: 0, voted: false, footAcc: new Map(),
  };
  game.solid = makeSolid(map, game.state);
  $('vote').classList.add('hidden');
  $('logView').classList.add('hidden');
  $('phaseMsg').textContent = '';
  $('status').textContent = '';
  $('chatLog').replaceChildren();
  setCctv(false);
  show('hud');
  $('touch').classList.toggle('hidden', !isTouch);
  $('clickToPlay').classList.toggle('hidden', isTouch);
  // Announce this map's threats.
  for (const type of new Set(map.monsters)) feed(`${T('monster_' + type)} — ${T('hint_' + type)}`);
}

function me() { return game?.snap?.players.find((p) => p.id === myId); }

function onSnap(s) {
  const first = !game.snap;
  game.snap = s;
  game.state.exitOpen = s.exitOpen;
  const mine = s.players.find((p) => p.id === myId);
  if (!mine) return;
  // Reconcile: rewind to the server state, replay unacknowledged inputs.
  game.pending = game.pending.filter((i) => i.s > mine.s);
  const server = { x: mine.x, z: mine.z, stamina: mine.sta, exhausted: !!mine.ex, yaw: game.yaw };
  if (mine.st === 'alive' && mine.h === -1) {
    for (const i of game.pending) stepPlayer(game.solid, server, i, i.dt);
    if (!game.pred || first) { game.pred = { ...server }; game.prev = { ...server }; }
    else {
      const err = Math.hypot(server.x - game.pred.x, server.z - game.pred.z);
      if (err > 2.5) { game.pred = { ...server }; game.prev = { ...server }; }
      else {
        // Blend small corrections to avoid visible snapping.
        const k = err > 0.3 ? 0.5 : 0.2;
        game.pred.x += (server.x - game.pred.x) * k; game.pred.z += (server.z - game.pred.z) * k;
        game.pred.stamina = server.stamina; game.pred.exhausted = server.exhausted;
      }
    }
  } else {
    game.pred = { ...server }; game.prev = { ...server };
    game.pending = [];
  }
  if (s.phase === 'vote' && mine.st === 'alive' && !game.voted) $('vote').classList.remove('hidden');
  if (s.phase !== 'vote') $('vote').classList.add('hidden');
  if (s.phase === 'vote') $('voteInfo').textContent = `${T('votes')}: ${s.votes} · ${Math.ceil(s.voteT)}s`;
}

function onEvent(m) {
  const name = (id) => game?.roster.find((r) => r.id === id)?.name || lobby?.players.find((p) => p.id === id)?.name || '?';
  switch (m.e) {
    case 'joined': case 'left': case 'disconnected': case 'reconnected': case 'newHost':
      feed(`${m.name} ${T(m.e)}`); break;
    case 'downed': feed(`${name(m.id)} ${T('youDowned')} (${T('monster_' + m.by)})`); A.play('scream', m.x, m.z); break;
    case 'died': feed(`${name(m.id)} ${T('youDied')}`); break;
    case 'revived': feed(`${name(m.id)} ${T('youRevived')}`); A.play('revive'); break;
    case 'escaped': feed(`${name(m.id)} ${T('youEscaped')}`); A.play('escape'); break;
    case 'gen': { feed(T('genDone')); const g = game?.map.gens[m.i]; A.play('genDone', g?.x, g?.z); break; }
    case 'log':
      feed(`${T('logRead')} (${name(m.id)})`);
      A.play('log');
      $('logText').textContent = logText(lang, game.map.id, m.i);
      $('logView').classList.remove('hidden');
      game.readLogT = 11;
      break;
    case 'voteStart': A.play('vote'); game.voted = false; break;
    case 'choice':
      feed(m.c === 'transmit' ? T('chosenTransmit') : T('chosenJam'));
      $('phaseMsg').textContent = (m.c === 'transmit' ? T('chosenTransmit') : T('chosenJam')) + ' ' + T('exitOpen');
      $('vote').classList.add('hidden');
      A.play('vote');
      break;
    case 'mimicCall':
      A.play('mimic', m.x, m.z);
      feed(T('mimicCall'));
      game?.ghosts.push({ x: m.x, z: m.z, t: 4 });
      break;
    case 'shatter': A.play('shatter', m.x, m.z); break;
  }
}

function endGame(m) {
  if (document.pointerLockElement) document.exitPointerLock();
  const [title, text] = endingText(lang, m.ending);
  $('endTitle').textContent = title;
  $('endText').textContent = text;
  const ul = $('endStats'); ul.replaceChildren();
  const add = (txt, cls) => { const li = document.createElement('li'); li.textContent = txt; if (cls) li.className = cls; ul.append(li); };
  add(`${T('time')}: ${Math.floor(m.time / 60)}:${String(m.time % 60).padStart(2, '0')}`);
  add(`${T('logsFound')}: ${m.logs}/${m.totalLogs}`);
  for (const p of m.players) add(`${p.name} — ${p.state === 'escaped' ? T('survived') : T('died')}`, p.state === 'escaped' ? 'escaped' : 'dead');
  A.clearLoops();
  game = null;
  show('end');
}
$('endBtn').onclick = () => show('lobby');

// ------------------------------------------------------------ input ---
const keys = new Set();
const input = { mx: 0, mz: 0, sprint: false, crouch: false, use: false, sprintToggle: false, crouchToggle: false };
let mouseDrag = false;

addEventListener('keydown', (e) => {
  if (!game) return;
  if (document.activeElement === $('chatIn')) {
    if (e.key === 'Enter') { const v = $('chatIn').value.trim(); if (v) send({ t: 'chat', text: v }); closeChat(); }
    if (e.key === 'Escape') closeChat();
    return;
  }
  if (e.code === 'Tab') { e.preventDefault(); toggleCctv(); return; }
  if (game.cctv && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) { cycleCam(e.code === 'ArrowLeft' ? -1 : 1); return; }
  if (e.repeat) return;
  keys.add(e.code);
  switch (e.code) {
    case 'KeyF': send({ t: 'act', a: 'light' }); A.play('click'); break;
    case 'KeyG': send({ t: 'act', a: 'throw' }); break;
    case 'KeyC': input.crouchToggle = !input.crouchToggle; break;
    case 'Enter': openChat(); e.preventDefault(); break;
    case 'Digit1': case 'Digit2': case 'Digit3': case 'Digit4': send({ t: 'quick', q: +e.code.slice(5) }); break;
    case 'ArrowLeft': case 'ArrowRight': case 'Space': spectateNext(e.code === 'ArrowLeft' ? -1 : 1); break;
  }
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

function openChat() { $('chatIn').classList.remove('hidden'); $('chatIn').value = ''; $('chatIn').focus(); if (document.pointerLockElement) document.exitPointerLock(); }
function closeChat() { $('chatIn').blur(); $('chatIn').classList.add('hidden'); }

const canvas = $('view');
$('clickToPlay').addEventListener('click', () => {
  A.initAudio();
  canvas.requestPointerLock?.();
  $('clickToPlay').classList.add('hidden');
});
document.addEventListener('pointerlockchange', () => {
  if (!game || isTouch) return;
  if (!document.pointerLockElement && document.activeElement !== $('chatIn')) $('clickToPlay').classList.remove('hidden');
});
addEventListener('mousemove', (e) => {
  if (!game || isTouch) return;
  if (document.pointerLockElement || mouseDrag) look(e.movementX, e.movementY, 0.0022);
});
canvas.addEventListener('mousedown', () => { mouseDrag = true; });
addEventListener('mouseup', () => { mouseDrag = false; });
addEventListener('mousedown', (e) => {
  if (!game || !document.pointerLockElement) return;
  if (e.button === 0) keys.add('Mouse0');
  if (e.button === 2) send({ t: 'act', a: 'throw' });
});
addEventListener('mouseup', (e) => { if (e.button === 0) keys.delete('Mouse0'); });
addEventListener('contextmenu', (e) => { if (game) e.preventDefault(); });

function look(dx, dy, k) {
  game.yaw -= dx * k * sens;
  game.pitch = Math.max(-1.35, Math.min(1.35, game.pitch - dy * k * sens));
}

// Touch: left stick for movement, drag anywhere on the right for looking, buttons for actions.
const stick = { id: null, cx: 0, cy: 0, x: 0, y: 0 };
const lookTouch = { id: null, x: 0, y: 0 };
$('stick').addEventListener('pointerdown', (e) => {
  const r = $('stick').getBoundingClientRect();
  stick.id = e.pointerId; stick.cx = r.left + r.width / 2; stick.cy = r.top + r.height / 2;
  $('stick').setPointerCapture(e.pointerId); moveStick(e);
});
$('stick').addEventListener('pointermove', (e) => { if (e.pointerId === stick.id) moveStick(e); });
const endStick = (e) => { if (e.pointerId === stick.id) { stick.id = null; stick.x = stick.y = 0; $('knob').style.transform = ''; } };
$('stick').addEventListener('pointerup', endStick); $('stick').addEventListener('pointercancel', endStick);
function moveStick(e) {
  let dx = e.clientX - stick.cx, dy = e.clientY - stick.cy; const R = 52, d = Math.hypot(dx, dy);
  if (d > R) { dx = dx / d * R; dy = dy / d * R; }
  stick.x = dx / R; stick.y = dy / R;
  $('knob').style.transform = `translate(${dx}px, ${dy}px)`;
}
addEventListener('pointerdown', (e) => {
  if (!game || !isTouch || e.pointerType === 'mouse') return;
  if (e.target.closest('#stick, #tbtns, button, input')) return;
  if (e.clientX < innerWidth * 0.35) return;
  lookTouch.id = e.pointerId; lookTouch.x = e.clientX; lookTouch.y = e.clientY;
});
addEventListener('pointermove', (e) => {
  if (e.pointerId !== lookTouch.id || !game) return;
  look(e.clientX - lookTouch.x, e.clientY - lookTouch.y, 0.005);
  lookTouch.x = e.clientX; lookTouch.y = e.clientY;
});
const endLook = (e) => { if (e.pointerId === lookTouch.id) lookTouch.id = null; };
addEventListener('pointerup', endLook); addEventListener('pointercancel', endLook);
for (const b of document.querySelectorAll('#tbtns button')) {
  const k = b.dataset.k;
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault(); A.initAudio();
    switch (k) {
      case 'use': input.use = true; b.classList.add('on'); break;
      case 'sprint': input.sprintToggle = !input.sprintToggle; b.classList.toggle('on', input.sprintToggle); break;
      case 'crouch': input.crouchToggle = !input.crouchToggle; b.classList.toggle('on', input.crouchToggle); break;
      case 'light': send({ t: 'act', a: 'light' }); A.play('click'); break;
      case 'throw': send({ t: 'act', a: 'throw' }); break;
      case 'cam': toggleCctv(); break;
      case 'q1': send({ t: 'quick', q: 1 }); break;
      case 'chat': openChat(); break;
    }
  });
  const up = () => { if (k === 'use') { input.use = false; b.classList.remove('on'); } };
  b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('pointerleave', up);
}

function readInput() {
  let mx = 0, mz = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp') && !game.cctv) mz -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown') && !game.cctv) mz += 1;
  if (keys.has('KeyA')) mx -= 1;
  if (keys.has('KeyD')) mx += 1;
  if (stick.id !== null) { mx += stick.x; mz += stick.y; }
  if (game.cctv || document.activeElement === $('chatIn')) { mx = 0; mz = 0; }
  const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight') || input.sprintToggle;
  const crouch = keys.has('ControlLeft') || input.crouchToggle;
  const use = keys.has('KeyE') || keys.has('Mouse0') || input.use;
  return { mx, mz, sprint, crouch, use };
}

// ------------------------------------------------------------ CCTV ----
function toggleCctv() {
  if (!game) return;
  if (game.cctv) return setCctv(false);
  const m = me();
  if (!m || m.st !== 'alive' || !game.pred || !nearConsole(game.map, game.pred)) { feed(T('noConsole')); return; }
  setCctv(true);
}
function setCctv(on) {
  if (game) game.cctv = on;
  $('cctv').classList.toggle('hidden', !on);
  canvas.style.filter = on ? 'contrast(1.15) saturate(.6)' : '';
  world?.setNightVision(on);
  if (on) cycleCam(0);
}
function cycleCam(d) {
  const n = game.map.cams.length;
  game.camIdx = (game.camIdx + d + n) % n;
  $('cctvLabel').textContent = `${T('cctv')} · CAM ${String(game.camIdx + 1).padStart(2, '0')} · ● REC`;
  A.play('click');
}

function spectateNext(d) {
  if (!game?.snap) return;
  const m = me();
  if (!m || m.st === 'alive' || m.st === 'downed') return;
  game.spectate += d;
}

// ------------------------------------------------------------ HUD -----
function feed(text) {
  const d = document.createElement('div'); d.textContent = text;
  $('feed').prepend(d);
  while ($('feed').children.length > 6) $('feed').lastChild.remove();
  setTimeout(() => d.remove(), 6000);
}
function chatLine(name, text) {
  const d = document.createElement('div');
  const b = document.createElement('b'); b.textContent = name + ': ';
  d.append(b, text);
  $('chatLog').append(d);
  while ($('chatLog').children.length > 8) $('chatLog').firstChild.remove();
  setTimeout(() => d.remove(), 12000);
}

const mmCtx = $('minimap').getContext('2d');
function drawMinimap(pos, yaw) {
  const map = game.map, s = game.snap, c = mmCtx;
  const W = $('minimap').width, H = $('minimap').height;
  const sc = Math.min(W / map.w, H / map.h);
  const ox = (W - map.w * sc) / 2, oy = (H - map.h * sc) / 2;
  // Reveal cells around each living crew member (shared map knowledge).
  for (const p of s.players) {
    if (p.st !== 'alive' && p.st !== 'downed') continue;
    const cx = cellAt(p.x), cz = cellAt(p.z);
    for (let z = cz - 2; z <= cz + 2; z++) for (let x = cx - 2; x <= cx + 2; x++) if (x >= 0 && z >= 0 && x < map.w && z < map.h) game.explored[z * map.w + x] = 1;
  }
  c.clearRect(0, 0, W, H);
  for (let z = 0; z < map.h; z++) for (let x = 0; x < map.w; x++) {
    if (!game.explored[z * map.w + x]) continue;
    c.fillStyle = map.grid[z][x] === '#' ? '#3a403a' : '#141814';
    c.fillRect(ox + x * sc, oy + z * sc, sc + 0.5, sc + 0.5);
  }
  const dot = (x, z, col, r = 2.5) => { c.fillStyle = col; c.beginPath(); c.arc(ox + x / CELL * sc, oy + z / CELL * sc, r, 0, 7); c.fill(); };
  const known = (p) => game.explored[p.cz * map.w + p.cx];
  map.gens.forEach((g, i) => known(g) && dot(g.x, g.z, s.world.gens[i] >= 1 ? '#3f3' : '#e8c547', 3.5));
  map.logs.forEach((l, i) => known(l) && !s.world.logs[i] && dot(l.x, l.z, '#3cff6a', 2.5));
  map.lockers.forEach((l) => known(l) && dot(l.x, l.z, '#5a8aa0', 2));
  map.consoles.forEach((l) => known(l) && dot(l.x, l.z, '#9cf', 2.5));
  if (map.exit && known(map.exit)) dot(map.exit.x, map.exit.z, s.exitOpen ? '#3f3' : '#f33', 4);
  for (const p of game.pings) dot(p.x, p.z, `rgba(232,197,71,${Math.min(1, p.t)})`, 5);
  for (const p of s.players) {
    if (p.id === myId || (p.st !== 'alive' && p.st !== 'downed')) continue;
    const col = game.roster.find((r) => r.id === p.id)?.color || '#fff';
    dot(p.x, p.z, p.st === 'downed' ? '#f33' : col, 3);
  }
  // me: arrow
  const px = ox + pos.x / CELL * sc, pz = oy + pos.z / CELL * sc;
  c.save(); c.translate(px, pz); c.rotate(-yaw); c.fillStyle = '#fff';
  c.beginPath(); c.moveTo(0, -6); c.lineTo(4, 4); c.lineTo(-4, 4); c.closePath(); c.fill(); c.restore();
}

const rdCtx = $('radar').getContext('2d');
let sweep = 0;
function drawRadar(pos, yaw, dt) {
  const c = rdCtx, R = 90, range = 22;
  c.clearRect(0, 0, 180, 180);
  const jammed = game.snap.choice === 'jam';
  $('radarLabel').textContent = jammed ? T('jammed') : T('radar');
  if (jammed) {
    for (let i = 0; i < 500; i++) { c.fillStyle = `rgba(80,220,100,${Math.random() * 0.4})`; c.fillRect(Math.random() * 180, Math.random() * 180, 2, 2); }
    return;
  }
  sweep += dt * 2.5;
  c.strokeStyle = 'rgba(80,220,100,.25)'; c.lineWidth = 1;
  for (const r of [30, 60, 89]) { c.beginPath(); c.arc(R, R, r, 0, 7); c.stroke(); }
  c.save(); c.translate(R, R);
  const g = c.createConicGradient ? c.createConicGradient(sweep, 0, 0) : null;
  if (g) { g.addColorStop(0, 'rgba(80,220,100,.35)'); g.addColorStop(0.12, 'rgba(80,220,100,0)'); c.fillStyle = g; c.beginPath(); c.arc(0, 0, 89, 0, 7); c.fill(); }
  const blip = (x, z, col, size) => {
    const dx = x - pos.x, dz = z - pos.z;
    if (Math.hypot(dx, dz) > range) return;
    // rotate world into view space so "up" on radar is where you face
    const s = Math.sin(yaw), co = Math.cos(yaw);
    const rx = dx * co - dz * s, rz = dx * s + dz * co;
    c.fillStyle = col; c.beginPath(); c.arc(rx / range * 88, rz / range * 88, size, 0, 7); c.fill();
  };
  for (const p of game.snap.players) if (p.id !== myId && (p.st === 'alive' || p.st === 'downed')) blip(p.x, p.z, '#7cf08a', 3.5);
  for (const m of game.snap.monsters) {
    if (m.type === 'mimic') blip(m.x, m.z, '#7cf08a', 3.5);      // indistinguishable from a teammate
    else blip(m.x, m.z, `rgba(255,60,40,${0.5 + 0.5 * Math.abs(Math.sin(sweep * 2))})`, 4.5);
  }
  for (const gh of game.ghosts) blip(gh.x, gh.z, 'rgba(124,240,138,.5)', 3);
  c.fillStyle = '#fff'; c.beginPath(); c.moveTo(0, -5); c.lineTo(4, 4); c.lineTo(-4, 4); c.fill();
  c.restore();
}

// ------------------------------------------------------------ loop ----
const SEND_DT = 1 / 30;
let lastT = performance.now(), pingT = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - lastT) / 1000);
  lastT = now;
  pingT += dt;
  if (pingT > 2 && ws?.readyState === 1) { pingT = 0; send({ t: 'ping', ts: performance.now() }); }
  if (!game || !game.snap || !world) return;
  const s = game.snap, mine = me();
  if (!mine) return;
  const inp = readInput();
  const alive = mine.st === 'alive';
  const free = alive && mine.h === -1;

  // Fixed-rate input packets; each one is also applied locally (prediction).
  game.sendAcc += dt;
  if (game.sendAcc >= SEND_DT) {
    const idt = Math.min(0.1, game.sendAcc);
    game.sendAcc = 0;
    const packet = { s: ++game.seq, dt: idt, mx: inp.mx, mz: inp.mz, yaw: game.yaw, pitch: game.pitch,
      sprint: inp.sprint, crouch: inp.crouch };
    const b = (inp.sprint ? 1 : 0) | (inp.crouch ? 2 : 0) | (inp.use ? 4 : 0);
    send({ t: 'in', s: packet.s, dt: Math.round(idt * 1000) / 1000, mx: +inp.mx.toFixed(3), mz: +inp.mz.toFixed(3), yaw: +game.yaw.toFixed(4), pitch: +game.pitch.toFixed(3), b });
    if (free && game.pred) {
      game.prev = { x: game.pred.x, z: game.pred.z };
      const noise = stepPlayer(game.solid, game.pred, packet, idt);
      game.pending.push(packet);
      if (game.pending.length > 90) game.pending.shift();
      if (noise > 0) {
        game.stepT -= idt * (game.pred.sprint ? 1.6 : 1);
        if (game.stepT <= 0) { A.play('step', null, null, inp.crouch ? 0.3 : game.pred.sprint ? 1.2 : 0.7); game.stepT = 0.5; }
      }
    }
  }
  const alpha = Math.min(1, game.sendAcc / SEND_DT);
  let pos = game.pred ? { x: game.prev.x + (game.pred.x - game.prev.x) * alpha, z: game.prev.z + (game.pred.z - game.prev.z) * alpha } : { x: mine.x, z: mine.z };

  // Camera
  const cam = world.camera;
  let eye = mine.c || inp.crouch ? CROUCH_EYE_H : EYE_H;
  let camYaw = game.yaw, camPitch = game.pitch;
  let target = mine;
  if (mine.st === 'downed') eye = 0.45;
  if (mine.st === 'dead' || mine.st === 'escaped') {
    const living = s.players.filter((p) => p.st === 'alive' || p.st === 'downed');
    if (living.length) {
      target = living[((game.spectate % living.length) + living.length) % living.length];
      const back = 3.2;
      pos = { x: target.x + Math.sin(target.yaw) * back, z: target.z + Math.cos(target.yaw) * back };
      camYaw = target.yaw; camPitch = -0.25; eye = 2.4;
    }
  }
  if (game.cctv) {
    const c = game.map.cams[game.camIdx];
    const [a, b] = world.wallSide(c.cx, c.cz);
    pos = { x: c.x + a * 1.8, z: c.z + b * 1.8 };
    camYaw = Math.atan2(a, b) + Math.sin(now / 2500) * 0.7;
    camPitch = -0.35; eye = 3.0;
  }
  // Head bob
  const moving = Math.hypot(inp.mx, inp.mz) > 0.1 && free;
  const bob = moving && !game.cctv ? Math.sin(now / (game.pred?.sprint ? 90 : 140)) * (game.pred?.sprint ? 0.06 : 0.035) : 0;
  cam.position.set(pos.x, eye + bob, pos.z);
  cam.rotation.set(camPitch, camYaw, mine.st === 'downed' ? 0.4 : 0, 'YXZ');
  world.flash.visible = !!mine.l && !game.cctv && mine.st === 'alive';
  world.flash.intensity = 40 * Math.min(1, (mine.bat + 5) / 25) * (mine.bat < 15 && Math.random() < 0.08 ? 0.2 : 1);
  world.camera.fov = game.pred?.sprint ? 78 : 72; world.camera.updateProjectionMatrix();

  world.syncPlayers(s.players, game.roster, (mine.st === 'dead' || mine.st === 'escaped') ? null : myId, dt);
  world.syncMonsters(s.monsters, dt);
  world.syncProjectiles(s.proj);
  world.syncWorld(s.world, s.exitOpen, dt);
  world.render();
  world.adapt(dt);

  // Audio
  A.setListener(cam.position.x, cam.position.z, camYaw);
  let fear = 0;
  const keep = new Set();
  for (const m of s.monsters) {
    keep.add(m.id);
    A.monsterLoop(m.id, m.type, m.x, m.z);
    A.updateMonsterLoop(m.id, m.x, m.z, m.sp, m.st);
    const d = Math.hypot(m.x - pos.x, m.z - pos.z);
    if (m.type !== 'mimic' || m.st === 'hunt') fear = Math.max(fear, 1 - d / 18);
  }
  A.clearLoops(keep);
  A.setFear(alive ? Math.max(0, fear) : 0);
  $('noise').style.opacity = (0.05 + Math.max(0, fear) * 0.12 + (mine.st === 'downed' ? 0.1 : 0)).toFixed(3);
  // Teammate footsteps
  for (const [id, e] of world.players) {
    const acc = (game.footAcc.get(id) || 0) + (e.moved || 0);
    if (acc > 1.6) { A.play('step', e.x, e.z, 0.6); game.footAcc.set(id, 0); } else game.footAcc.set(id, acc);
  }

  updateHud(mine, pos, dt);
  drawMinimap(pos, camYaw);
  drawRadar(pos, camYaw, dt);
}

function updateHud(mine, pos, dt) {
  const s = game.snap, map = game.map;
  const gensDone = s.world.gens.filter((v) => v >= 1).length;
  const logs = s.world.logs.filter(Boolean).length;
  const obj = $('objectives');
  obj.replaceChildren();
  for (const [k, v] of [['gens', `${gensDone}/${map.gens.length}`], ['logs', `${logs}/${map.logs.length}`]]) {
    const sp = document.createElement('span'); sp.textContent = T(k) + ' '; const b = document.createElement('b'); b.textContent = v; sp.append(b); obj.append(sp);
  }
  $('staBar').style.width = `${(game.pred?.stamina ?? mine.sta) / STAMINA.max * 100}%`;
  $('staBar').style.background = mine.ex ? '#a33' : '';
  $('batBar').style.width = `${mine.bat / BATTERY.max * 100}%`;
  $('bottleCount').textContent = `${T('bottles')}: ${mine.b}`;

  // Status line
  let status = '';
  if (mine.st === 'downed') status = `${T('downed')} ${mine.dn}s`;
  else if (mine.st === 'dead') status = T('dead');
  else if (mine.st === 'escaped') status = T('escaped');
  else if (mine.h !== -1) status = T('hidden');
  $('status').textContent = status;

  // Interaction prompt (same logic the server runs)
  let prompt = '';
  if (mine.st === 'alive' && !game.cctv) {
    const focus = findFocus(map, s.world, { id: myId, x: pos.x, z: pos.z, hidden: mine.h, bottles: mine.b }, s.players);
    const P = { gen: 'useGen', log: 'useLog', locker: 'useLocker', leaveLocker: 'leaveLocker', bottle: 'useBottle', revive: 'useRevive' };
    if (focus) prompt = T(P[focus.kind]);
    else if (nearConsole(map, pos)) prompt = isTouch ? T('cam') : T('useConsole');
    // Hold progress
    let prog = 0;
    if (focus?.kind === 'gen' && mine.hold > 0) prog = s.world.gens[focus.id];
    if (focus?.kind === 'revive' && mine.hold > 0) prog = mine.hold / 3;
    $('holdRing').style.display = prog > 0 ? 'block' : 'none';
    $('holdArc').style.strokeDashoffset = String(100.5 * (1 - prog));
  } else $('holdRing').style.display = 'none';
  $('prompt').textContent = prompt;

  if (game.readLogT > 0) { game.readLogT -= dt; if (game.readLogT <= 0) $('logView').classList.add('hidden'); }
  game.pings = game.pings.filter((p) => (p.t -= dt) > 0);
  game.ghosts = game.ghosts.filter((p) => (p.t -= dt) > 0);
  if (game.cctv && mine.st !== 'alive') setCctv(false);
}

$('vTransmit').onclick = () => { send({ t: 'act', a: 'vote', c: 'transmit' }); game.voted = true; $('vote').classList.add('hidden'); feed(T('voted')); };
$('vJam').onclick = () => { send({ t: 'act', a: 'vote', c: 'jam' }); game.voted = true; $('vote').classList.add('hidden'); feed(T('voted')); };
// Voting from the keyboard while pointer-locked
addEventListener('keydown', (e) => {
  if (!game || $('vote').classList.contains('hidden')) return;
  if (e.code === 'KeyT') $('vTransmit').click();
  if (e.code === 'KeyJ') $('vJam').click();
});

// ------------------------------------------------------------ boot ----
{ // film grain tile
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), img = g.createImageData(128, 128);
  for (let i = 0; i < img.data.length; i += 4) { const v = Math.random() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
  g.putImageData(img, 0, 0);
  $('noise').style.backgroundImage = `url(${c.toDataURL()})`;
}
applyLang();
show('menu');
connect();
requestAnimationFrame(frame);
// Exposed for automated tests only.
window.__ns = { send, get world() { return world; }, get game() { return game; }, get myId() { return myId; }, get lobby() { return lobby; } };
