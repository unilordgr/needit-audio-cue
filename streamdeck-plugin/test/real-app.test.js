// End to end with the REAL desktop app: Electron is launched (as in ../../tests/electron.test.js), two sounds are loaded, remote
// control is switched on in the app's own Settings code path, and the built plugin is run by the Stream Deck stand-in. A key
// press must make the real audio element in the real app play; what the keys show must be what the app is doing.
//
// Needs the app's dev dependencies (run `npm ci` in the repository root, plus the Electron binary) and, on Linux, a display
// (xvfb-run). Without them it says SKIP and passes, like the app's own real-app test.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { DEVICES, startFakeStreamDeck } from './fake-streamdeck.js';
import { PLUGIN_DIR, ROOT, UUID, freePort, fromRoot, reporter, sleep } from './helpers.js';

const t = reporter('streamdeck plugin ↔ real app');
const { check } = t;
const A = { pad: `${UUID}.pad`, next: `${UUID}.next-cue`, play: `${UUID}.play-cue`, stop: `${UUID}.stop-all`, master: `${UUID}.master-volume` };

const playwright = fromRoot('playwright'), electronPath = fromRoot('electron'), appHelpers = fromRoot('./tests/helpers.js');
const why = !playwright || !appHelpers ? 'the app\'s dev dependencies are not installed (npm ci in the repository root)'
  : !electronPath || !fs.existsSync(electronPath) ? 'the Electron binary is not installed'
  : process.platform === 'linux' && !process.env.DISPLAY ? 'no display (run under xvfb-run)'
  : !fs.existsSync(path.join(PLUGIN_DIR, 'bin', 'plugin.js')) ? 'the plugin is not built (npm run build)' : '';
if (why) { t.skip('plugin ↔ real desktop app', why); t.finish(); process.exit(0); }

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'needit-sd-app-'));
const userData = path.join(work, 'userdata');
fs.mkdirSync(userData);
let app, deck;
try {
  app = await playwright._electron.launch({
    executablePath: electronPath,
    args: [path.join(ROOT, 'main.js'), `--user-data-dir=${userData}`, '--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'],
    cwd: ROOT,
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', e => errors.push(e.message));
  await win.waitForFunction(() => document.querySelector('.pad') && window.electronAPI && typeof loadFile === 'function', null, { timeout: 30000 });

  // A show: two 8-second tones on pads 1 and 2, both in the cue list.
  const wav = Array.from(appHelpers.wavBytes(8, { tone: true }));
  await win.evaluate(async bytes => {
    const file = n => new File([new Uint8Array(bytes)], n, { type: 'audio/wav' });
    loadFile(0, file('Rain bed.wav'), true); pads[0].name = 'Rain bed';
    loadFile(1, file('Thunder.wav'), true); pads[1].name = 'Thunder';
    fadeDuration = 0.2; prefs.stopFade = false;
    await new Promise(r => setTimeout(r, 500));
    addToStack(0); addToStack(1);
    buildPads(); renderStack();
  }, wav);

  // Start the plugin BEFORE remote control is on: the keys must come alive when it is switched on, with no set-up.
  const remoteJson = path.join(userData, 'remote.json');
  deck = await startFakeStreamDeck({ pluginDir: PLUGIN_DIR, env: { NEEDIT_AUDIO_CUE_REMOTE_JSON: remoteJson } });
  deck.appear(A.pad, 'P0', { column: 0, row: 0 });
  deck.appear(A.pad, 'P1', { column: 1, row: 0 });
  deck.appear(A.next, 'N', { column: 0, row: 1 });
  deck.appear(A.play, 'C', { column: 1, row: 1 });
  deck.appear(A.stop, 'S', { column: 2, row: 1 });
  deck.appear(A.master, 'D', { device: DEVICES.PLUS.id, controller: 'Encoder' });
  check('the app is installed and running but remote control has never been switched on: the keys say "REMOTE OFF"',
    fs.existsSync(remoteJson) && await deck.until(() => deck.key('P0').title === 'REMOTE\nOFF'), { file: fs.existsSync(remoteJson), title: deck.key('P0').title });

  const port = await freePort();
  await win.evaluate(async p => { await window.electronAPI.remote.setConfig({ enabled: true, lan: false, port: p }); await refreshRemoteActive(); }, port);
  check('ticking "Enable remote control" in the real app brings the keys to life: pad names, the next cue, the master volume',
    await deck.until(() => deck.key('P0').title === 'Rain bed' && deck.key('P1').title === 'Thunder' && deck.key('N').title === 'NEXT 1\nRain bed' && deck.key('D').feedback?.value === '100%', 10000),
    { p0: deck.key('P0').title, p1: deck.key('P1').title, n: deck.key('N').title, d: deck.key('D').feedback?.value });

  const audio = id => win.evaluate(i => ({ playing: !!pads[i].playing, paused: pads[i].audio.paused, t: pads[i].audio.currentTime }), id);
  deck.keyDown('P0');
  await win.waitForFunction(() => pads[0].playing && !pads[0].audio.paused && pads[0].audio.currentTime > 0.15, null, { timeout: 8000 }).catch(() => {});
  const a0 = await audio(0);
  check('pressing a Pad key plays the sound for real: the app\'s audio element is running and its time advances', a0.playing && !a0.paused && a0.t > 0.15, a0);
  check('…and the key shows it: lit, with the seconds left under the name', await deck.until(() => /^Rain bed\n-0:0\d$/.test(deck.key('P0').title ?? '') && deck.key('S').title === 'STOP ALL\n1 playing'), { p0: deck.key('P0').title, s: deck.key('S').title });

  deck.keyDown('N');                                  // cue 1 is "Rain bed" (already playing from the key) → SPACE semantics
  await deck.until(() => deck.key('N').title === 'NEXT 2\nThunder', 6000);
  deck.keyDown('N');                                  // cue 2: "Thunder" starts, everything else fades out (v1.5 behaviour)
  await win.waitForFunction(() => pads[1].playing && !pads[0].playing, null, { timeout: 8000 }).catch(() => {});
  const [b0, b1] = [await audio(0), await audio(1)];
  check('NEXT CUE runs the cue list like SPACE: cue 2 plays and the previous sound has faded out', b1.playing && !b0.playing && await deck.until(() => /^Thunder\n-0:0\d$/.test(deck.key('P1').title ?? '') && deck.key('P0').title === 'Rain bed' && deck.key('C').title === 'STOP 2\nThunder'),
    { b0, b1, p1: deck.key('P1').title, c: deck.key('C').title });

  for (let i = 0; i < 10; i++) deck.dialRotate('D', -1);
  await win.waitForFunction(() => Math.abs(masterVol - 0.8) < 0.001, null, { timeout: 6000 }).catch(() => {});
  const vol = await win.evaluate(() => ({ master: masterVol, slider: Number(document.getElementById('volSlider').value), el: pads[1].audio.volume }));
  check('the dial turns the real master volume: 10 clicks down = 80 %, on the app\'s slider and on the playing sound', Math.abs(vol.master - 0.8) < 0.001 && Math.abs(vol.slider - 0.8) < 0.001 && Math.abs(vol.el - 0.8) < 0.02 && await deck.until(() => deck.key('D').feedback?.value === '80%'), { vol, d: deck.key('D').feedback?.value });

  deck.keyDown('S');
  await win.waitForFunction(() => pads.every(p => !p.playing), null, { timeout: 6000 }).catch(() => {});
  const stopped = await win.evaluate(() => pads.filter(p => p.audio).map(p => ({ playing: !!p.playing, paused: p.audio.paused })));
  check('STOP ALL silences the real app at once, and every key goes back to idle', stopped.every(p => !p.playing && p.paused) && await deck.until(() => deck.key('S').title === 'STOP\nALL' && deck.key('P1').title === 'Thunder'), { stopped, s: deck.key('S').title });

  // The plugin's own search for the settings file (no override): a home folder that holds the app's settings where the app keeps them.
  const home = path.join(work, 'home'), cfgHome = process.platform === 'win32' ? path.join(home, 'AppData', 'Roaming') : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : path.join(home, '.config');
  fs.mkdirSync(path.join(cfgHome, 'Needit Audio Cue'), { recursive: true });
  fs.copyFileSync(remoteJson, path.join(cfgHome, 'Needit Audio Cue', 'remote.json'));
  const env = { HOME: home, USERPROFILE: home, APPDATA: cfgHome, XDG_CONFIG_HOME: '', NEEDIT_AUDIO_CUE_REMOTE_JSON: '' };
  const deck2 = await startFakeStreamDeck({ pluginDir: PLUGIN_DIR, env });
  deck2.appear(A.pad, 'P0', { column: 0, row: 0 });
  const found = await deck2.until(() => deck2.key('P0').title === 'Rain bed', 8000);
  await deck2.close();
  check('with no override the plugin finds the app\'s settings where the app keeps them ("Needit Audio Cue" in the user\'s application-data folder)', found, deck2.key('P0').title);

  check('nothing went wrong in the app\'s page or in the plugin during all this', errors.length === 0 && deck.exited === null && deck.stderr === '', { errors, exited: deck.exited, stderr: deck.stderr.slice(0, 300) });
} catch (err) {
  check('the test ran to the end', false, String(err?.stack ?? err).split('\n').slice(0, 4).join(' | '));
} finally {
  if (deck) await deck.close().catch(() => {});
  if (app) {
    // the app asks "save first?" when a show has unsaved changes — answer "Don't Save"
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); }).catch(() => {});
    await Promise.race([app.close().catch(() => {}), sleep(8000)]);
  }
  fs.rmSync(work, { recursive: true, force: true });
}
t.finish();
