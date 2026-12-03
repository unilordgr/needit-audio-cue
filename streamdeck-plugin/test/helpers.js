// Small shared pieces of the plugin tests: the PASS/FAIL reporter (same output shape as the app's tests) and a stand-in app
// built on the desktop app's REAL remote-control server (../../remote.js) — the module the app itself runs.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// NEEDIT_PLUGIN_DIR points the tests at another copy of the plugin folder — e.g. the one unpacked from the .streamDeckPlugin
// installer, which proves that what users install is complete and works.
export const PLUGIN_DIR = process.env.NEEDIT_PLUGIN_DIR ? path.resolve(process.env.NEEDIT_PLUGIN_DIR)
  : path.resolve(ROOT, 'streamdeck-plugin', 'com.needitcreative.audiocue.sdPlugin');
export const UUID = 'com.needitcreative.audiocue';

export function reporter(name) {
  const lines = [];
  let pass = 0, fail = 0;
  return {
    check(title, ok, detail = '') {
      if (ok) { pass++; lines.push(` PASS  ${title}`); }
      else { fail++; lines.push(` FAIL  ${title}   ← ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); }
      return !!ok;
    },
    skip(title, why) { lines.push(` SKIP  ${title}   (${why})`); },
    finish() {
      console.log(`\n=== ${name}: ${pass}/${pass + fail} passed ===`);
      console.log(lines.join('\n'));
      process.exitCode = fail ? 1 : 0;
      return fail === 0;
    },
  };
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Something from the app's own (root) node_modules — Playwright, Electron, the app's test helpers — or null if not installed. */
export function fromRoot(id) {
  try { return createRequire(path.join(ROOT, 'package.json'))(id); } catch { return null; }
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

export const pad = (id, name, color, extra = {}) => ({ id, name, color, key: String(id + 1), loaded: true, playing: false, paused: false, stopping: false, remain: null, ...extra });

/** A show as the app reports it. Pad id 5 sits in the second place on screen, so "place on screen" and "pad id" differ. */
export function showState() {
  return {
    v: 1,
    pads: [
      pad(0, 'Rain bed', '#3cc8f5'),
      pad(5, 'Applause', '#35d07f'),
      pad(1, 'Thunder crack and rumble', '#ff7a45'),
      pad(2, 'Door slam', '#ff3ea5'),
      pad(3, '', '#8b5cf6', { loaded: false }),
    ],
    scene: { index: 0, name: 'Act 1' },
    scenes: ['Act 1'],
    stack: [
      { padId: 0, name: 'Rain bed', noAudio: false },
      { padId: 1, name: 'Thunder crack and rumble', noAudio: false, note: 'GO on the blackout' },
      { padId: 0, name: 'Rain bed', noAudio: false, stop: true },
    ],
    stackIdx: -1,
    masterVol: 0.8, autoAdv: false, stopFade: false, locked: false,
  };
}

/**
 * The app's remote-control server with a show behind it. `commands` records what arrives; like the app, a `master` command
 * changes the volume and the new state is reported back.
 */
export async function startApp({ enabled = true } = {}) {
  const { createRemote } = require(path.join(ROOT, 'remote.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'needit-app-'));
  const configPath = path.join(dir, 'remote.json');
  const commands = [];
  let state = showState();
  const remote = createRemote({
    configPath,
    pageHtml: '<!doctype html><title>remote</title>',
    sendCommand: cmd => {
      commands.push(cmd);
      if (cmd.type === 'master') { state = { ...state, masterVol: cmd.value }; remote.updateState(state); }
    },
  });
  await remote.init();
  const port = await freePort();
  await remote.apply({ enabled, port });
  if (enabled) remote.updateState(state);
  return {
    dir, configPath, commands, remote,
    get state() { return state; },
    get token() { return remote.getConfig().token; },
    /** Change the show and report it, as the app does. */
    update(fn) { state = structuredClone(state); fn(state); remote.updateState(state); },
    async enable(on) { await remote.apply({ enabled: on }); if (on) remote.updateState(state); },
    async quit() { await remote.stop(); },
    async relaunch() { await remote.start(); remote.updateState(state); },
    async close() { await remote.stop(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}
