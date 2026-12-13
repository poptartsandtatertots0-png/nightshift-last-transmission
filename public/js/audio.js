// Procedural, positional audio. Every sound is synthesised, so the game ships no audio files.
let ctx = null, master = null, noiseBuf = null, heartGain = null, droneGain = null;
const loops = new Map();
let volume = Number(localStorage.getItem('ns_vol') ?? 0.8);

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = volume;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  startDrone();
  startHeart();
}

export function setVolume(v) { volume = v; localStorage.setItem('ns_vol', v); if (master) master.gain.value = v; }
export function getVolume() { return volume; }

function noise() { const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; s.loopStart = Math.random(); return s; }

function panner(x, z) {
  const p = ctx.createPanner();
  p.panningModel = 'HRTF';
  p.distanceModel = 'inverse';
  p.refDistance = 2;
  p.maxDistance = 60;
  p.rolloffFactor = 1.4;
  setPos(p, x, z);
  p.connect(master);
  return p;
}
function setPos(p, x, z, y = 1.2) {
  if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; }
  else p.setPosition(x, y, z);
}

export function setListener(x, z, yaw, y = 1.6) {
  if (!ctx) return;
  const l = ctx.listener, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  if (l.positionX) {
    l.positionX.value = x; l.positionY.value = y; l.positionZ.value = z;
    l.forwardX.value = fx; l.forwardY.value = 0; l.forwardZ.value = fz;
    l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
  } else { l.setPosition(x, y, z); l.setOrientation(fx, 0, fz, 0, 1, 0); }
}

function startDrone() {
  droneGain = ctx.createGain();
  droneGain.gain.value = 0.05;
  droneGain.connect(master);
  for (const f of [41, 61.5, 82.3]) {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 160;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.05 + Math.random() * 0.1;
    const lg = ctx.createGain(); lg.gain.value = 3; lfo.connect(lg).connect(o.frequency);
    o.connect(lp).connect(droneGain); o.start(); lfo.start();
  }
  const n = noise(), bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 400; bp.Q.value = 0.6;
  const ng = ctx.createGain(); ng.gain.value = 0.25;
  n.connect(bp).connect(ng).connect(droneGain); n.start();
}

let heartLevel = 0, heartNext = 0;
function startHeart() { heartGain = ctx.createGain(); heartGain.gain.value = 0; heartGain.connect(master); }
// level 0..1: how close the nearest danger is. Drives a heartbeat and a rising drone.
export function setFear(level) {
  if (!ctx) return;
  heartLevel = level;
  droneGain.gain.setTargetAtTime(0.05 + level * 0.12, ctx.currentTime, 0.5);
  const now = ctx.currentTime;
  if (level > 0.15 && now > heartNext) {
    const bpm = 60 + level * 90;
    heartNext = now + 60 / bpm;
    thump(now, 0.5 * level); thump(now + 0.16, 0.35 * level);
  }
}
function thump(t, v) {
  const o = ctx.createOscillator(); o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(35, t + 0.12);
  const g = ctx.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
  o.connect(g).connect(master); o.start(t); o.stop(t + 0.2);
}

function burst(dest, t, dur, freq, q, vol, type = 'bandpass') {
  const n = noise(), f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  n.connect(f).connect(g).connect(dest); n.start(t); n.stop(t + dur + 0.05);
}
function tone(dest, t, dur, freq, vol, type = 'sine', endFreq) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
  if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(dest); o.start(t); o.stop(t + dur + 0.05);
}

// One-shot sounds. Positional when x/z are given.
export function play(name, x, z, vol = 1) {
  if (!ctx) return;
  const dest = x != null ? panner(x, z) : master;
  const t = ctx.currentTime;
  switch (name) {
    case 'step': burst(dest, t, 0.08, 180 + Math.random() * 80, 1.2, 0.35 * vol, 'lowpass'); break;
    case 'shatter':
      for (let i = 0; i < 6; i++) burst(dest, t + i * 0.025, 0.25, 3000 + Math.random() * 4000, 4, 0.6);
      burst(dest, t, 0.1, 800, 1, 0.5); break;
    case 'gen': burst(dest, t, 0.12, 300 + Math.random() * 200, 3, 0.4); tone(dest, t, 0.08, 1200, 0.05, 'square'); break;
    case 'genDone':
      tone(dest, t, 1.8, 40, 0.6, 'sawtooth', 110); burst(dest, t, 1.2, 200, 0.7, 0.5, 'lowpass'); break;
    case 'locker': burst(dest, t, 0.25, 500, 2, 0.6); tone(dest, t + 0.05, 0.2, 140, 0.25, 'square', 90); break;
    case 'downed': tone(dest, t, 0.9, 300, 0.5, 'sawtooth', 50); burst(dest, t, 0.5, 900, 1, 0.6); break;
    case 'scream':
      for (let i = 0; i < 3; i++) tone(dest, t + i * 0.02, 1.1, 700 + i * 130, 0.25, 'sawtooth', 160);
      burst(dest, t, 1, 2400, 2, 0.5); break;
    case 'log': for (let i = 0; i < 8; i++) tone(dest, t + i * 0.06, 0.05, 600 + Math.random() * 900, 0.08, 'square'); break;
    case 'mimic': // fake radio call: squelch, two beeps, then garbled formants
      burst(dest, t, 0.15, 2000, 1, 0.4);
      tone(dest, t + 0.2, 0.12, 880, 0.25, 'square'); tone(dest, t + 0.4, 0.12, 880, 0.25, 'square');
      for (let i = 0; i < 10; i++) burst(dest, t + 0.6 + i * 0.09, 0.08, 500 + Math.random() * 1500, 8, 0.4);
      break;
    case 'radio': burst(dest, t, 0.12, 2200, 1, 0.3); tone(dest, t + 0.12, 0.1, 990, 0.2, 'square'); break;
    case 'click': tone(dest, t, 0.03, 1800, 0.15, 'square'); break;
    case 'revive': tone(dest, t, 0.4, 330, 0.25, 'triangle', 660); break;
    case 'vote': for (let i = 0; i < 3; i++) tone(dest, t + i * 0.3, 0.25, 220 * (i + 1), 0.3, 'square'); break;
    case 'escape': tone(dest, t, 1.5, 220, 0.3, 'triangle', 440); break;
  }
}

// Continuous monster signature sounds.
export function monsterLoop(id, type, x, z) {
  if (!ctx) return;
  let L = loops.get(id);
  if (!L) {
    const out = ctx.createGain(); out.gain.value = 0;
    const p = panner(x, z); out.connect(p);
    const nodes = [];
    const n = noise(); nodes.push(n);
    const f = ctx.createBiquadFilter(); const am = ctx.createGain(); am.gain.value = 0.5;
    const lfo = ctx.createOscillator(); const lg = ctx.createGain(); nodes.push(lfo);
    switch (type) {
      case 'stalker': f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 6; lfo.type = 'square'; lfo.frequency.value = 7; lg.gain.value = 0.5; break;
      case 'crawler': f.type = 'bandpass'; f.frequency.value = 650; f.Q.value = 2; lfo.type = 'sawtooth'; lfo.frequency.value = 13; lg.gain.value = 0.5; break;
      case 'watcher': f.type = 'highpass'; f.frequency.value = 3000; f.Q.value = 0.5; lfo.type = 'square'; lfo.frequency.value = 23; lg.gain.value = 0.3; break;
      case 'shade': f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = 9; lfo.type = 'sine'; lfo.frequency.value = 0.7; lg.gain.value = 0.45;
        { const o = ctx.createOscillator(); o.frequency.value = 52; const og = ctx.createGain(); og.gain.value = 0.25; o.connect(og).connect(out); o.start(); nodes.push(o); }
        break;
      case 'mimic': f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 12; lfo.type = 'sine'; lfo.frequency.value = 3; lg.gain.value = 0.4; break;
    }
    lfo.connect(lg).connect(am.gain);
    n.connect(f).connect(am).connect(out);
    n.start(); lfo.start();
    L = { out, p, nodes, type };
    loops.set(id, L);
  }
  return L;
}

export function updateMonsterLoop(id, x, z, speed, state) {
  const L = loops.get(id);
  if (!L) return;
  setPos(L.p, x, z);
  let v = 0.2 + Math.min(1, speed / 4) * 0.6;
  if (L.type === 'watcher') v = state === 'frozen' ? 0.15 : 0.9;
  if (L.type === 'mimic') v = state === 'hunt' ? 0.35 : 0.08;
  if (state === 'hunt') v *= 1.4;
  L.out.gain.setTargetAtTime(v, ctx.currentTime, 0.15);
}

export function clearLoops(keep) {
  for (const [id, L] of loops) {
    if (keep && keep.has(id)) continue;
    L.out.gain.value = 0;
    for (const n of L.nodes) { try { n.stop(); } catch {} }
    L.p.disconnect();
    loops.delete(id);
  }
}
