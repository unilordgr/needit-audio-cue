// The built plugin, run the way Stream Deck runs it (see fake-streamdeck.js), against the desktop app's real remote-control
// server with a show behind it. What a key shows is read from the commands the plugin sends to Stream Deck; what a press does
// is read from the commands that arrive at the app.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { DEVICES, startFakeStreamDeck } from './fake-streamdeck.js';
import { wrapTitle } from '../src/render.js';
import { PLUGIN_DIR, UUID, reporter, sleep, startApp } from './helpers.js';

const t = reporter('streamdeck plugin');
const { check } = t;
const A = { pad: `${UUID}.pad`, next: `${UUID}.next-cue`, play: `${UUID}.play-cue`, stop: `${UUID}.stop-all`, master: `${UUID}.master-volume` };
const svgOf = image => decodeURIComponent(String(image ?? '').replace(/^data:image\/svg\+xml,/, ''));
const last = arr => arr[arr.length - 1];

if (!fs.existsSync(path.join(PLUGIN_DIR, 'bin', 'plugin.js'))) {
  check('the plugin is built (run "npm run build" in streamdeck-plugin first)', false, 'bin/plugin.js is missing');
  t.finish();
  process.exit(1);
}

const tokens = [];
let deck, app, log = '';
try {
  // ── 1. before the app exists, and with remote control switched off ──────────────────────────────────────────────
  const noFile = path.join(os.tmpdir(), `needit-none-${process.pid}`, 'remote.json');
  deck = await startFakeStreamDeck({ pluginDir: PLUGIN_DIR, env: { NEEDIT_AUDIO_CUE_REMOTE_JSON: noFile } });
  deck.appear(A.pad, 'P', { column: 0, row: 0 });
  deck.appear(A.next, 'N', { column: 1, row: 0 });
  deck.appear(A.master, 'D', { device: DEVICES.PLUS.id, controller: 'Encoder' });
  await deck.until(() => deck.key('P').title && deck.key('N').title && deck.key('D').feedback);
  check('with no app on this computer the keys say so instead of staying blank: "NO APP" on the pad and the next-cue key, "--" on the dial',
    deck.key('P').title === 'NO\nAPP' && deck.key('N').title === 'NO\nAPP' && deck.key('D').feedback?.value === '--', { p: deck.key('P').title, n: deck.key('N').title, d: deck.key('D').feedback });
  deck.keyDown('P');
  check('a press while the app is not there shows the alert triangle (and nothing else happens)', await deck.until(() => deck.key('P').alerts === 1), deck.key('P'));
  await deck.close();

  app = await startApp({ enabled: false });
  tokens.push(app.token);
  deck = await startFakeStreamDeck({ pluginDir: PLUGIN_DIR, env: { NEEDIT_AUDIO_CUE_REMOTE_JSON: app.configPath } });
  // An XL deck (8 columns). Top row: three "automatic" pad keys, one for the 5th place (an empty pad), one set to pad id 1.
  deck.appear(A.pad, 'P0', { column: 0, row: 0 });
  deck.appear(A.pad, 'P1', { column: 1, row: 0 });
  deck.appear(A.pad, 'P4', { column: 4, row: 0 });
  deck.appear(A.pad, 'P9', { column: 1, row: 1 });                       // 10th place: the show has no pad there
  deck.appear(A.pad, 'Pid1', { column: 7, row: 3, settings: { pad: 1 } });
  deck.appear(A.pad, 'Pstop', { column: 6, row: 3, settings: { pad: 5, press: 'stop' } });
  deck.appear(A.pad, 'Pmulti', { multi: true });                          // inside a multi-action: it has no place on the deck
  deck.appear(A.next, 'N', { column: 0, row: 3 });
  deck.appear(A.play, 'C', { column: 1, row: 3 });
  deck.appear(A.stop, 'S', { column: 2, row: 3 });
  deck.appear(A.stop, 'Sfade', { column: 3, row: 3, settings: { mode: 'fade' } });
  deck.appear(A.master, 'Vup', { column: 4, row: 3 });
  deck.appear(A.master, 'Vdown', { column: 5, row: 3, settings: { direction: 'down', step: 10 } });
  deck.appear(A.master, 'D', { device: DEVICES.PLUS.id, controller: 'Encoder' });
  check('remote control switched off in the app: every key says "REMOTE OFF"', await deck.until(() => deck.key('P0').title === 'REMOTE\nOFF' && deck.key('N').title === 'REMOTE\nOFF' && deck.key('C').title === 'REMOTE\nOFF'), { p: deck.key('P0').title, n: deck.key('N').title });

  // ── 2. switching remote control on: no set-up, the keys fill in by themselves ───────────────────────────────────
  await app.enable(true);
  check('switching it on in the app is all it takes: within seconds the keys show the show (no port or token typed anywhere)',
    await deck.until(() => deck.key('P0').title === 'Rain bed' && deck.key('N').title?.startsWith('NEXT 1\n')), { p: deck.key('P0').title, n: deck.key('N').title });
  check('an "automatic" pad key shows the pad at the same place on screen: 2nd key → the 2nd pad on screen (pad id 5, "Applause")', deck.key('P1').title === 'Applause', deck.key('P1').title);
  check('a key set to a pad follows that pad wherever the key sits; a long name is wrapped to the key ("Thunder / crack and / rumble")',
    deck.key('Pid1').title === 'Thunder\ncrack and\nrumble', deck.key('Pid1').title);
  check('an empty pad and a place the show has no pad for are blank, dashed keys', deck.key('P4').title === '' && deck.key('P9').title === '' && svgOf(deck.key('P4').image).includes('stroke-dasharray') && deck.key('P4').image === deck.key('P9').image, [deck.key('P4').title, deck.key('P9').title]);
  check('a pad key carries the pad\'s colour', svgOf(deck.key('P0').image).includes('#3cc8f5') && svgOf(deck.key('P1').image).includes('#35d07f'), svgOf(deck.key('P0').image));

  // ── 3. playing, paused, fading out ──────────────────────────────────────────────────────────────────────────────
  const idle = deck.key('P0').image, others = { t: deck.key('Pid1').titles, i: deck.key('Pid1').images };
  app.update(s => { Object.assign(s.pads[0], { playing: true, remain: 42 }); });
  check('a playing pad counts down under its name ("Rain bed / -0:42") and its key lights up', await deck.until(() => deck.key('P0').title === 'Rain bed\n-0:42' && deck.key('P0').image !== idle), deck.key('P0').title);
  const playing = deck.key('P0').image;
  app.update(s => { s.pads[0].remain = 41; });
  await deck.until(() => deck.key('P0').title === 'Rain bed\n-0:41');
  check('each second only the title changes; keys whose pad did not change are not redrawn at all',
    deck.key('P0').image === playing && deck.key('Pid1').titles === others.t && deck.key('Pid1').images === others.i, { same: deck.key('P0').image === playing, t: deck.key('Pid1').titles, i: deck.key('Pid1').images });
  app.update(s => { Object.assign(s.pads[0], { playing: false, paused: true }); });
  const paused = await deck.until(() => deck.key('P0').image !== playing && deck.key('P0').image);
  app.update(s => { Object.assign(s.pads[0], { playing: true, paused: false, stopping: true }); });
  const fading = await deck.until(() => deck.key('P0').image !== paused && deck.key('P0').image);
  check('paused and fading-out look different from playing and from each other (amber frame; dashed while fading)',
    paused && fading && svgOf(paused).includes('#ffbf3c') && svgOf(fading).includes('stroke-dasharray') && paused !== fading, [svgOf(paused).slice(90, 260)]);
  app.update(s => { Object.assign(s.pads[0], { playing: false, paused: false, stopping: false, remain: null }); });
  check('a stopped pad goes back to its idle look and plain name', await deck.until(() => deck.key('P0').image === idle && deck.key('P0').title === 'Rain bed'), deck.key('P0').title);
  app.update(s => { Object.assign(s.pads[1], { playing: true, remain: 3725 }); });
  check('a long sound counts down in hours ("-1:02:05")', await deck.until(() => deck.key('P1').title === 'Applause\n-1:02:05'), deck.key('P1').title);
  app.update(s => { Object.assign(s.pads[1], { playing: false, remain: null }); });

  // ── 4. presses ──────────────────────────────────────────────────────────────────────────────────────────────────
  const sentAfter = async (fn, n = 1) => { const from = app.commands.length; fn(); await deck.until(() => app.commands.length >= from + n, 3000); await sleep(120); return app.commands.slice(from); };
  let got = await sentAfter(() => deck.keyDown('P0'));
  check('pressing a pad key plays / stops that pad, like a click on it in the app', got.length === 1 && got[0].type === 'pad_toggle' && got[0].id === 0, got);
  got = await sentAfter(() => deck.keyDown('P1'));
  check('the 2nd key runs the 2nd pad on screen — its pad id (5), not its position, is what is sent', got.length === 1 && got[0].type === 'pad_toggle' && got[0].id === 5, got);
  got = await sentAfter(() => deck.keyDown('Pstop'));
  check('a key set to "Stop only" stops its pad and can never start it', got.length === 1 && got[0].type === 'pad_stop' && got[0].id === 5, got);
  let before = app.commands.length;
  deck.keyDown('P4'); deck.keyDown('P9'); deck.keyDown('Pmulti');
  await deck.until(() => deck.key('P4').alerts === 1 && deck.key('P9').alerts === 1 && deck.key('Pmulti').alerts === 1);
  check('an empty pad, a place with no pad and an "automatic" key inside a multi-action send nothing and show the alert triangle',
    app.commands.length === before && deck.key('P4').alerts === 1 && deck.key('P9').alerts === 1 && deck.key('Pmulti').alerts === 1, { n: app.commands.length - before, a: [deck.key('P4').alerts, deck.key('P9').alerts, deck.key('Pmulti').alerts] });
  deck.setSettings('Pmulti', { pad: 2 });
  got = await sentAfter(() => deck.keyDown('Pmulti'));
  check('…and the same key set to a pad works inside a multi-action', got.length === 1 && got[0].id === 2, got);

  // ── 5. the cue list ─────────────────────────────────────────────────────────────────────────────────────────────
  check('NEXT CUE names the cue SPACE would run — before anything has played, cue 1', deck.key('N').title === 'NEXT 1\nRain bed', deck.key('N').title);
  check('with no cue selected, the PLAY CUE key says so', deck.key('C').title === 'PLAY CUE\n(none)', deck.key('C').title);
  got = await sentAfter(() => deck.keyDown('N'));
  check('pressing NEXT CUE is the app\'s SPACE (cue_next)', got.length === 1 && got[0].type === 'cue_next', got);
  app.update(s => { s.stackIdx = 0; s.pads[0].playing = true; s.pads[0].remain = 9; });
  check('after cue 1 started: NEXT names cue 2, cut to what fits ("NEXT 2 / Thunder / crack an…"), and the cue key reads STOP because cue 1 is playing',
    await deck.until(() => deck.key('N').title === 'NEXT 2\nThunder\ncrack an…' && deck.key('C').title === 'STOP 1\nRain bed'), { n: deck.key('N').title, c: deck.key('C').title });
  const stopCueImage = deck.key('C').image;
  app.update(s => { s.pads[0].playing = false; s.pads[0].remain = null; });
  check('…and PLAY again once that sound has ended', await deck.until(() => deck.key('C').title === 'PLAY 1\nRain bed' && deck.key('C').image !== stopCueImage), deck.key('C').title);
  got = await sentAfter(() => deck.keyDown('C'));
  check('pressing it is the app\'s PLAY / STOP CUE button (cue_play)', got.length === 1 && got[0].type === 'cue_play', got);
  app.update(s => { s.stackIdx = 1; });
  check('a stop cue is announced as one ("NEXT 3 / Stop Rain / bed")', await deck.until(() => deck.key('N').title === 'NEXT 3\nStop Rain\nbed'), deck.key('N').title);
  app.update(s => { s.stackIdx = 2; });
  check('on the last cue NEXT wraps to cue 1, and the cue key reads STOP for a selected stop cue (as in the app)',
    await deck.until(() => deck.key('N').title === 'NEXT 1\nRain bed' && deck.key('C').title === 'STOP 3\nStop Rain\nbed'), { n: deck.key('N').title, c: deck.key('C').title });
  app.update(s => { s.stack = []; s.stackIdx = -1; });
  check('an empty cue list reads "(no cues)"', await deck.until(() => deck.key('N').title === 'NEXT\n(no cues)' && deck.key('C').title === 'PLAY CUE\n(none)'), deck.key('N').title);

  // ── 6. stop all ─────────────────────────────────────────────────────────────────────────────────────────────────
  const calm = deck.key('S').image;
  app.update(s => { s.pads[0].playing = true; s.pads[2].playing = true; });
  check('STOP ALL says how many sounds are playing and gets brighter', await deck.until(() => deck.key('S').title === 'STOP ALL\n2 playing' && deck.key('S').image !== calm), deck.key('S').title);
  got = await sentAfter(() => deck.keyDown('S'));
  check('STOP ALL is the panic button by default: an instant cut (stop_all)', got.length === 1 && got[0].type === 'stop_all', got);
  got = await sentAfter(() => deck.keyDown('Sfade'));
  check('set to "like the app\'s STOP ALL button" it follows STOP FADE (stop_all_auto)', got.length === 1 && got[0].type === 'stop_all_auto', got);
  app.update(s => { s.pads[0].playing = false; s.pads[2].playing = false; });
  await deck.until(() => deck.key('S').title === 'STOP\nALL');

  // ── 7. master volume ────────────────────────────────────────────────────────────────────────────────────────────
  check('the volume keys and the dial show the app\'s master volume (80 %)', deck.key('Vup').title === 'VOL +\n80%' && deck.key('Vdown').title === 'VOL -\n80%' && deck.key('D').feedback?.value === '80%' && deck.key('D').feedback?.indicator?.value === 80, { up: deck.key('Vup').title, d: deck.key('D').feedback });
  got = await sentAfter(() => deck.keyDown('Vup'));
  check('a volume-up key steps by 5 % (80 → 85)', got.length === 1 && got[0].type === 'master' && Math.abs(got[0].value - 0.85) < 1e-9 && await deck.until(() => deck.key('Vup').title === 'VOL +\n85%'), got);
  await sleep(800);                                                        // let the "target" of the last change settle
  got = await sentAfter(() => deck.keyDown('Vdown'));
  check('a volume-down key with a 10 % step: 85 → 75', got.length === 1 && Math.abs(got[0].value - 0.75) < 1e-9 && await deck.until(() => deck.key('Vdown').title === 'VOL -\n75%'), got);
  await sleep(800);
  got = await sentAfter(() => deck.dialRotate('D', 3));
  check('the dial: 3 clicks clockwise = +6 % (75 → 81), shown on the touch strip at once', got.length === 1 && Math.abs(got[0].value - 0.81) < 1e-9 && deck.key('D').feedback?.value === '81%', { got, fb: deck.key('D').feedback });
  await sleep(800);
  before = app.commands.length;
  for (let i = 0; i < 12; i++) deck.dialRotate('D', -1);                   // a fast spin: 12 clicks down, faster than the app answers
  await deck.until(() => last(app.commands)?.type === 'master' && Math.abs(last(app.commands).value - 0.57) < 1e-9, 4000);
  await sleep(900);
  const spin = app.commands.slice(before);
  check('a fast spin of the dial adds up exactly (12 clicks down: 81 → 57) and never ends on a stale value',
    spin.length >= 1 && spin.length <= 12 && spin.every(c => c.type === 'master') && Math.abs(last(spin).value - 0.57) < 1e-9 && deck.key('D').feedback?.value === '57%' && Math.abs(app.state.masterVol - 0.57) < 1e-9, { n: spin.length, last: last(spin), fb: deck.key('D').feedback?.value });
  for (let i = 0; i < 40; i++) deck.dialRotate('D', 5);
  await deck.until(() => Math.abs(app.state.masterVol - 1) < 1e-9, 4000);
  await sleep(900);
  check('the volume stops at 100 % however far the dial is turned', Math.abs(app.state.masterVol - 1) < 1e-9 && deck.key('D').feedback?.value === '100%', { v: app.state.masterVol, fb: deck.key('D').feedback?.value });

  // ── 8. settings pages ───────────────────────────────────────────────────────────────────────────────────────────
  deck.openSettingsPage('P0');
  const status = await deck.until(() => last(deck.key('P0').toUi));
  check('a key\'s settings page is told the connection state in a sentence and gets the pad list in screen order (for the pad picker)',
    status && status.type === 'status' && status.status === 'online' && /Connected/.test(status.sentence) && status.pads.length === 5 && status.pads[1].id === 5 && status.pads[1].name === 'Applause' && status.pads[1].pos === 1 && status.pads[4].loaded === false, status);
  deck.setSettings('P0', { pad: 2 });
  check('choosing a pad there re-points the key at once', await deck.until(() => deck.key('P0').title === 'Door slam'), deck.key('P0').title);
  deck.setSettings('P0', { pad: 'auto' });
  await deck.until(() => deck.key('P0').title === 'Rain bed');

  // ── 9. hostile show content ─────────────────────────────────────────────────────────────────────────────────────
  app.update(s => {
    Object.assign(s.pads[0], { name: '<svg onload=alert(1)>"\'&', color: '"/><script>alert(1)</script>' });
    s.pads.push({ id: 'x', name: 5, color: 7 }, null, { id: 6, name: 'ok '.repeat(200), color: '#12345', loaded: 1 });
    s.stack = 'not a list'; s.masterVol = 'loud'; s.stackIdx = 99;
  });
  await deck.until(() => /onload/.test(deck.key('P0').title ?? ''));
  const images = [...deck.keys.values()].map(k => svgOf(k.image)).join('\n');
  check('show content cannot reach an image: a pad name full of markup is plain title text, a bad colour is replaced, and no image contains it',
    deck.key('P0').title === wrapTitle('<svg onload=alert(1)>"\'&') && deck.key('P0').title.includes('<svg') && !/onload|script|alert/i.test(images) && svgOf(deck.key('P0').image).includes('#6b7280'), { title: deck.key('P0').title });
  check('a damaged state (wrong types, a text where a list belongs) is repaired, not crashed on: the cue keys read "no cues", the volume 100 %, and the plugin is still running',
    deck.key('N').title === 'NEXT\n(no cues)' && await deck.until(() => deck.key('D').feedback?.value === '100%') && deck.exited === null && deck.stderr === '', { n: deck.key('N').title, d: deck.key('D').feedback?.value, exited: deck.exited, err: deck.stderr.slice(0, 300) });
  app.update(s => { Object.assign(s, { ...s, pads: s.pads.slice(0, 5), stack: [], masterVol: 0.5, stackIdx: -1 }); Object.assign(s.pads[0], { name: 'Rain bed', color: '#3cc8f5' }); });
  await deck.until(() => deck.key('P0').title === 'Rain bed');

  // ── 10. the link heals by itself ────────────────────────────────────────────────────────────────────────────────
  await app.remote.regenerateToken();
  tokens.push(app.token);
  app.update(s => { s.pads[0].name = 'After new token'; });
  check('a new access token in the app ("New…") needs nothing on the Stream Deck: the plugin re-reads it and reconnects',
    tokens[0] !== tokens[1] && await deck.until(() => deck.key('P0').title === 'After new\ntoken', 8000), deck.key('P0').title);
  await app.quit();
  check('when the app is closed the keys say "APP CLOSED" within seconds, and the settings page is told too',
    await deck.until(() => deck.key('P0').title === 'APP\nCLOSED' && deck.key('N').title === 'APP\nCLOSED' && last(deck.key('P0').toUi)?.status === 'offline', 8000), { p: deck.key('P0').title, ui: last(deck.key('P0').toUi)?.status });
  before = deck.key('N').alerts;
  deck.keyDown('N');
  check('…a press then shows the alert triangle', await deck.until(() => deck.key('N').alerts === before + 1), deck.key('N').alerts);
  await app.relaunch();
  check('…and when the app is opened again the keys come back by themselves', await deck.until(() => deck.key('P0').title === 'After new\ntoken' && deck.key('S').title === 'STOP\nALL', 8000), deck.key('P0').title);

  // ── 11. what the plugin tells Stream Deck, and what it leaves on disk ────────────────────────────────────────────
  const wire = JSON.stringify(deck.sent);
  const cwd = deck.cwd, exited = deck.exited, stderr = deck.stderr;
  log = await deck.close();
  deck = null;
  check('the access token never leaves the plugin: it is in nothing sent to Stream Deck and in no log line', tokens.every(tok => tok.length === 64 && !wire.includes(tok) && !log.includes(tok)), { wire: wire.length, log: log.length });
  check('the plugin ran the whole test without crashing or writing to stderr, and logged each change of the link', exited === null && stderr === '' && /link: off → online/.test(log) && /link: online → offline/.test(log) && /link: offline → online/.test(log), { exited, stderr: stderr.slice(0, 300), log: log.split('\n').filter(l => /link:/.test(l)).slice(0, 8) });
  check('the plugin folder works on its own (it ran from a copy with no node_modules beside it)', !fs.existsSync(path.join(path.dirname(cwd), 'node_modules')), cwd);
} catch (err) {
  check('the test ran to the end', false, String(err?.stack ?? err).split('\n').slice(0, 4).join(' | ') + (deck ? ' | stderr: ' + deck.stderr.slice(0, 400) : ''));
} finally {
  if (deck) await deck.close().catch(() => {});
  if (app) await app.close().catch(() => {});
}
t.finish();
