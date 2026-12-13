// Browser end-to-end test: two Chromium players join one room through the real UI.
// Usage: node test/e2e.mjs   (starts its own server)
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const PORT = 19000 + Math.floor(Math.random() * 500);
const OUT = process.env.SHOTS || 'test/shots';
fs.mkdirSync(OUT, { recursive: true });
const proc = spawn(process.execPath, ['server/server.js'], { env: { ...process.env, PORT: String(PORT), NS_DEV: '1' } });
await new Promise((r) => proc.stdout.on('data', (d) => String(d).includes('server on') && r()));
const URL = `http://localhost:${PORT}/`;
const fail = (m) => { console.error('FAIL:', m); process.exitCode = 1; };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const errors = [];
async function newPlayer(name, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name} console: ${m.text()}`); });
  await page.goto(URL);
  await page.fill('#nameIn', name);
  return page;
}
try {
  const host = await newPlayer('Alpha');
  await host.screenshot({ path: `${OUT}/01-menu.png` });
  await host.click('#createBtn');
  await host.waitForSelector('#lobby:not(.hidden)');
  const code = await host.textContent('#roomCode');
  console.log('room', code);

  const guest = await newPlayer('Bravo', { ...devices['Pixel 7'] });
  await guest.selectOption('#langSel', 'ru');
  await guest.fill('#codeIn', code);
  await guest.click('#joinBtn');
  await guest.waitForSelector('#lobby:not(.hidden)');
  await host.waitForFunction(() => document.querySelectorAll('#playerList li').length === 2);
  await host.click('#mapList button:nth-child(2)');   // facility
  await host.waitForTimeout(300);
  await host.screenshot({ path: `${OUT}/02-lobby.png` });
  await guest.screenshot({ path: `${OUT}/03-lobby-mobile-ru.png` });

  await host.click('#startBtn');
  await host.waitForSelector('#hud:not(.hidden)');
  await guest.waitForSelector('#hud:not(.hidden)');
  await host.waitForFunction(() => window.__ns.game?.snap);
  await host.evaluate(() => window.__ns.send({ t: 'dev', freeze: true }));   // mechanics test, not a survival test
  await host.waitForTimeout(1500);
  // Host: walk forward and turn (pointer lock is unavailable headless; mouse drag looks).
  await host.click('#clickToPlay').catch(() => {});
  const p0 = await host.evaluate(() => ({ ...window.__ns.game.pred }));
  await host.keyboard.down('KeyD');
  await host.waitForTimeout(900);
  await host.keyboard.up('KeyD');
  await host.keyboard.down('KeyS');
  await host.waitForTimeout(900);
  await host.keyboard.up('KeyS');
  await host.waitForTimeout(400);
  const p1 = await host.evaluate(() => { const g = window.__ns.game; const me = g.snap.players.find((p) => p.id === window.__ns.myId); return { pred: { x: g.pred.x, z: g.pred.z }, server: { x: me.x, z: me.z } }; });
  console.log('host moved', p0, '->', p1);
  if (Math.hypot(p1.pred.x - p0.x, p1.pred.z - p0.z) < 1) fail('host did not move');
  if (Math.hypot(p1.pred.x - p1.server.x, p1.pred.z - p1.server.z) > 0.5) fail('prediction diverged from server');
  await host.screenshot({ path: `${OUT}/04-ingame-desktop.png` });
  // Guest: use the touch joystick
  const stick = await guest.locator('#stick').boundingBox();
  const g0 = await guest.evaluate(() => ({ ...window.__ns.game.pred }));
  await guest.mouse.move(stick.x + stick.width / 2, stick.y + stick.height / 2);
  await guest.mouse.down();
  await guest.mouse.move(stick.x + stick.width / 2 + 50, stick.y + stick.height / 2, { steps: 4 });
  await guest.waitForTimeout(900);
  await guest.mouse.up();
  await guest.waitForTimeout(400);
  const g1 = await guest.evaluate(() => ({ ...window.__ns.game.pred }));
  console.log('guest moved', g0.x, g0.z, '->', g1.x, g1.z, 'seq', await guest.evaluate(() => window.__ns.game.seq));
  if (Math.hypot(g1.x - g0.x, g1.z - g0.z) < 0.5) fail('guest (touch) did not move');
  await guest.screenshot({ path: `${OUT}/05-ingame-mobile.png` });
  // Flashlight toggle + throw: server state reflects actions.
  await host.keyboard.press('KeyF');
  await host.waitForTimeout(300);
  const lightOff = await host.evaluate(() => window.__ns.game.snap.players.find((p) => p.id === window.__ns.myId).l);
  if (lightOff !== 0) fail('flashlight toggle not applied');
  await host.keyboard.press('KeyF');
  const b0 = await host.evaluate(() => window.__ns.game.snap.players.find((p) => p.id === window.__ns.myId).b);
  await host.keyboard.press('KeyG');
  await host.waitForTimeout(400);
  console.log('bottles before throw', b0, 'host state', await host.evaluate(() => window.__ns.game.snap.players.find((p) => p.id === window.__ns.myId).st));
  const bottles = await host.evaluate(() => window.__ns.game.snap.players.find((p) => p.id === window.__ns.myId).b);
  if (bottles !== 0) fail('throw not applied');
  // CCTV: walk the host east to the console, then open it.
  // (dev teleport: walking there at headless software-GL frame rates is too slow for a test)
  await host.evaluate(() => { const c = window.__ns.game.map.consoles[0]; window.__ns.send({ t: 'dev', x: c.x, z: c.z + 1 }); });
  await host.waitForTimeout(600);
  await host.keyboard.press('Tab');
  await host.waitForTimeout(500);
  const cctv = await host.evaluate(() => window.__ns.game.cctv);
  console.log('cctv open', cctv);
  if (!cctv) fail('cctv did not open at console');
  await host.screenshot({ path: `${OUT}/06-cctv.png` });
  await host.keyboard.press('Tab');
  // Chat
  await host.keyboard.press('Enter');
  await host.keyboard.type('stay together');
  await host.keyboard.press('Enter');
  await guest.waitForFunction(() => document.querySelector('#chatLog').textContent.includes('stay together'), null, { timeout: 3000 });
  // Reconnect: reload the guest page mid-game; it should resume the same player.
  const gid = await guest.evaluate(() => window.__ns.myId);
  await guest.reload();
  await guest.waitForFunction(() => window.__ns.game?.snap, null, { timeout: 8000 });
  const gid2 = await guest.evaluate(() => window.__ns.myId);
  if (gid !== gid2) fail('reconnect created a new player');
  else console.log('guest resumed as same player after reload');
  const fps = await host.evaluate(() => new Promise((r) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else r(n / 2); }; requestAnimationFrame(f); }));
  console.log('host fps (software GL, headless):', fps);
} catch (e) {
  fail(e.stack);
} finally {
  if (errors.length) { console.log('page errors:\n' + errors.join('\n')); process.exitCode = 1; }
  await browser.close();
  proc.kill();
}
