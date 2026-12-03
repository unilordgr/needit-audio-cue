// The settings pages (property inspectors), loaded in a real Chromium exactly as files, with a WebSocket server standing in
// for Stream Deck: what the page registers and sends, how it fills the pad list from the app's data, and what it saves.
// Needs Playwright from the app's dev dependencies (npm ci in the repository root); without it, it says SKIP and passes.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';

import { PLUGIN_DIR, UUID, fromRoot, reporter, sleep } from './helpers.js';

const t = reporter('streamdeck plugin settings pages');
const { check } = t;
const playwright = fromRoot('playwright');
if (!playwright) { t.skip('settings pages', 'Playwright is not installed (npm ci in the repository root)'); t.finish(); process.exit(0); }

const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
await new Promise(r => wss.once('listening', r));
const port = wss.address().port;
let inbox = [], socket = null;
wss.on('connection', ws => { socket = ws; ws.on('message', d => inbox.push(JSON.parse(d.toString()))); });
const until = async (fn, ms = 4000) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) return false; await sleep(20); } };
const toPage = payload => socket.send(JSON.stringify({ action: `${UUID}.pad`, context: 'CTX', event: 'sendToPropertyInspector', payload }));

let browser;
try {
  browser = await playwright.chromium.launch();
  const open = async (file, action, settings) => {
    inbox = []; socket = null;
    const page = await browser.newPage({ viewport: { width: 400, height: 420 } });
    const errors = [], requests = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('request', r => requests.push(r.url()));
    await page.goto(pathToFileURL(path.join(PLUGIN_DIR, 'ui', file)).href);
    // what Stream Deck does once the page has loaded:
    await page.evaluate(([p, info]) => window.connectElgatoStreamDeckSocket(String(p), 'CTX', 'registerPropertyInspector', '{}', info),
      [port, JSON.stringify({ action, context: 'CTX', device: 'DEV', payload: { settings, coordinates: { column: 0, row: 0 } } })]);
    await until(() => inbox.length >= 2);
    return { page, errors, requests };
  };
  const pick = (page, id, value) => page.selectOption('#' + id, value);
  const lastSave = () => [...inbox].reverse().find(m => m.event === 'setSettings');

  // ── the Pad page ──
  let { page, errors, requests } = await open('pad.html', `${UUID}.pad`, { pad: 5, press: 'stop' });
  check('a settings page registers with Stream Deck and asks the plugin for the state of the link',
    inbox[0].event === 'registerPropertyInspector' && inbox[0].uuid === 'CTX' && inbox[1].event === 'sendToPlugin' && inbox[1].context === 'CTX' && inbox[1].action === `${UUID}.pad` && inbox[1].payload.type === 'hello', inbox.slice(0, 2));
  check('it shows what the key is set to ("Stop only")', await page.inputValue('#press') === 'stop', await page.inputValue('#press'));

  // the pad list has not arrived yet: changing another setting must not lose the chosen pad
  await pick(page, 'press', 'toggle');
  await until(() => lastSave());
  check('changing one setting before the pad list has arrived keeps the pad the key is set to', lastSave().payload.pad === 5 && lastSave().payload.press === 'toggle' && lastSave().context === 'CTX', lastSave());

  const evil = '<img src=x onerror="window.__pwned=1">';
  toPage({ type: 'status', status: 'online', sentence: 'Connected to Needit Audio Cue.', pads: [
    { id: 0, pos: 0, name: 'Rain bed', loaded: true }, { id: 5, pos: 1, name: 'Applause', loaded: true }, { id: 1, pos: 2, name: evil, loaded: true }, { id: 3, pos: 3, name: '', loaded: false }] });
  await until(() => inbox.length && page.locator('#pad option').count().then(n => n === 5));
  await sleep(150);
  const list = await page.evaluate(() => ({
    options: [...document.querySelectorAll('#pad option')].map(o => [o.value, o.textContent]), value: document.getElementById('pad').value,
    imgs: document.querySelectorAll('img').length, pwned: window.__pwned === 1,
    status: document.getElementById('status').dataset.status, text: document.querySelector('#status .text').textContent,
  }));
  check('the pad picker lists the app\'s pads in screen order — "Automatic" first, then "1. Rain bed", "2. Applause" … with empty pads marked — and selects the key\'s pad',
    list.options.length === 5 && list.options[0][0] === 'auto' && list.options[1].join('|') === '0|1. Rain bed' && list.options[2].join('|') === '5|2. Applause' && list.options[4].join('|') === '3|4. Pad 4 (empty)' && list.value === '5', list);
  check('a pad name is shown as text, never as markup: a name full of HTML stays visible as typed and creates nothing', list.options[3][1] === '3. ' + evil && list.imgs === 0 && !list.pwned, list.options[3]);
  check('the page says in a sentence whether the app is connected', list.status === 'online' && list.text === 'Connected to Needit Audio Cue.', list);

  inbox = [];
  await pick(page, 'pad', '1');
  await until(() => lastSave());
  check('choosing a pad saves its id as a number', lastSave().payload.pad === 1 && lastSave().payload.press === 'toggle', lastSave());
  inbox = [];
  await pick(page, 'pad', 'auto');
  await until(() => lastSave());
  check('choosing "Automatic" saves that', lastSave().payload.pad === 'auto', lastSave());
  toPage({ type: 'status', status: 'offline', sentence: 'Needit Audio Cue is not running. Open the app — the keys connect by themselves.', pads: [] });
  await until(() => inbox.length || true);
  await sleep(150);
  const offline = await page.evaluate(() => ({ status: document.getElementById('status').dataset.status, n: document.querySelectorAll('#pad option').length, value: document.getElementById('pad').value }));
  check('when the app goes away the page says so and the choice stays put', offline.status === 'offline' && offline.value === 'auto', offline);
  check('the page loads nothing from the network: only its own files, and the local connection to Stream Deck',
    requests.every(u => u.startsWith('file://')) && requests.some(u => u.endsWith('pi.js')) && requests.some(u => u.endsWith('pi.css')) && errors.length === 0, { requests, errors });
  await page.screenshot({ path: process.env.NEEDIT_PI_SHOT || path.join(process.env.TMPDIR || '/tmp', 'needit-pi-pad.png') }).catch(() => {});
  await page.close();

  // a key that points at a pad the open show does not have keeps its setting, and the page says what it is
  ({ page, errors } = await open('pad.html', `${UUID}.pad`, { pad: 42 }));
  toPage({ type: 'status', status: 'online', sentence: 'Connected to Needit Audio Cue.', pads: [{ id: 0, pos: 0, name: 'Rain bed', loaded: true }] });
  await until(() => page.locator('#pad option').count().then(n => n === 3));
  await sleep(150);
  const missing = await page.evaluate(() => ({ value: document.getElementById('pad').value, text: document.getElementById('pad').selectedOptions[0]?.textContent }));
  check('a key set to a pad that the open show does not have keeps that setting and names it', missing.value === '42' && /42/.test(missing.text) && /not in this show/.test(missing.text) && errors.length === 0, missing);
  await page.close();

  // ── the other pages ──
  ({ page, errors } = await open('stop-all.html', `${UUID}.stop-all`, {}));
  const modeDefault = await page.inputValue('#mode');
  inbox = [];
  await pick(page, 'mode', 'fade');
  await until(() => lastSave());
  check('Stop All: "instantly" is the default, and choosing "like the app\'s STOP ALL button" saves mode "fade"', modeDefault === 'cut' && lastSave().payload.mode === 'fade' && lastSave().action === `${UUID}.stop-all` && errors.length === 0, { modeDefault, save: lastSave() });
  await page.close();

  ({ page, errors } = await open('master-volume.html', `${UUID}.master-volume`, { step: 5, direction: 'down' }));
  const shown = [await page.inputValue('#step'), await page.inputValue('#direction')];
  inbox = [];
  await pick(page, 'step', '10');
  await until(() => lastSave());
  const s1 = lastSave().payload;
  inbox = [];
  await pick(page, 'step', '');
  await until(() => lastSave());
  check('Master Volume: shows the saved step and direction, saves a step as a number, and "Default" clears it', shown.join() === '5,down' && s1.step === 10 && s1.direction === 'down' && lastSave().payload.step === '' && errors.length === 0, { shown, s1, s2: lastSave().payload });
  await page.close();

  ({ page, errors } = await open('status.html', `${UUID}.next-cue`, {}));
  toPage({ type: 'status', status: 'off', sentence: 'Remote control is switched off. In Needit Audio Cue open Settings → Remote control and tick “Enable remote control”.', pads: [] });
  await sleep(200);
  const st = await page.evaluate(() => ({ status: document.getElementById('status').dataset.status, text: document.querySelector('#status .text').textContent, about: document.querySelector('.about')?.textContent }));
  check('keys without settings (Next Cue, Play / Stop Cue) still get a page that tells the user what to do when the app is not connected',
    st.status === 'off' && /Settings → Remote control/.test(st.text) && /no settings/.test(st.about) && errors.length === 0, st);
  await page.close();
} catch (err) {
  check('the test ran to the end', false, String(err?.stack ?? err).split('\n').slice(0, 4).join(' | '));
} finally {
  await browser?.close().catch(() => {});
  for (const c of wss.clients) c.terminate();
  await new Promise(r => wss.close(r));
}
t.finish();
