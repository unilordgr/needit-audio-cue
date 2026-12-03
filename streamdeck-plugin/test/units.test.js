// The pieces that can be checked without Stream Deck or the app: text fitting, colours, the state filter, finding and reading
// the app's settings file, the event-stream parser, and the link's handling of servers that misbehave.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { AppLink, STATUS, configCandidates, createSseParser, normalizeState, readConfig } from '../src/app-link.js';
import { KEY_WIDTH, fmtTime, mix, nextCue, padView, playCueView, resolvePad, statusSentence, statusTitle, tint, wrapTitle } from '../src/render.js';
import { reporter, showState, sleep } from './helpers.js';

const t = reporter('streamdeck plugin units');
const { check } = t;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'needit-units-'));
const TOKEN = 'ab'.repeat(32);

// ── text ──
const fits = (s, w, n) => s.split('\n').length <= n && s.split('\n').every(l => l.length <= w);
const samples = ['Rain bed', 'Thunder crack and rumble', 'Supercalifragilisticexpialidocious', 'a b c d e f g h i j k l m n o p', '   spaced   out   ', 'Ωmega Ελληνικά όνομα', 'x'.repeat(200), '', 'one\ntwo\tthree'];
check('titles are wrapped to the key: never more than 3 lines of 9 characters, whatever the name', samples.every(s => fits(wrapTitle(s), KEY_WIDTH, 3)) && fits(wrapTitle('x'.repeat(50), 6, 2), 6, 2), samples.map(s => wrapTitle(s)));
check('…words stay whole where they fit, a word longer than a line is cut across lines, and what is left out ends in "…"',
  wrapTitle('Door slam') === 'Door slam' && wrapTitle('Thunder crack and rumble') === 'Thunder\ncrack and\nrumble' && wrapTitle('Supercalifragilistic') === 'Supercali\nfragilist\nic'
  && wrapTitle('one two three four five six seven', 9, 2) === 'one two\nthree…' && wrapTitle('abcdefghi jklmnopqr stuvwxyz', 9, 2) === 'abcdefghi\njklmnopq…' && wrapTitle('   spaced   out   ') === 'spaced\nout' && wrapTitle(null) === '' && wrapTitle(42) === '42',
  [wrapTitle('Supercalifragilistic'), wrapTitle('one two three four five six seven', 9, 2)]);
check('times read m:ss, and h:mm:ss from one hour', fmtTime(0) === '0:00' && fmtTime(42) === '0:42' && fmtTime(725) === '12:05' && fmtTime(3723) === '1:02:03' && fmtTime(-5) === '0:00' && fmtTime(59.6) === '1:00', [fmtTime(725), fmtTime(3723)]);

// ── colour ──
const lum = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = hex => 1.05 / (lum(hex) + 0.05);
const palette = ['#ffffff', '#ffd23c', '#3cc8f5', '#35d07f', '#ff3ea5', '#ff7a45', '#8b5cf6', '#000000', '#f5f5dc'];
check('a lit pad key keeps its white title readable for every pad colour, white and yellow included (contrast at least 5.5 : 1)',
  palette.every(c => /^#[0-9a-f]{6}$/.test(tint(c)) && contrast(tint(c)) >= 5.5) && tint('#3cc8f5') !== tint('#ff3ea5'), palette.map(c => [c, tint(c), +contrast(tint(c)).toFixed(1)]));
check('colour mixing is exact and never trusts its input (anything that is not #rrggbb becomes grey)', mix('#ff0000', '#000000', 0.5) === '#800000' && mix('#ffffff', '#000000', 0) === '#000000' && /^#[0-9a-f]{6}$/.test(mix('red', '"/><script>', 0.5)), [mix('red', '"/><script>', 0.5)]);

// ── the app's state ──
const hostile = normalizeState({
  pads: [{ id: 0, name: 'a'.repeat(500), color: 'javascript:alert(1)', loaded: 'yes', playing: 1, remain: -3 }, { id: -1 }, { id: 2.5 }, 'x', null, { id: 9, name: 7, color: '#ABCDEF', loaded: true, playing: true, remain: 12.6 },
    ...Array.from({ length: 600 }, (_, i) => ({ id: 100 + i }))],
  stack: [{ padId: 9, name: 'n'.repeat(300), note: 'x'.repeat(500), stop: 'true' }, { padId: 'zero' }, 5], stackIdx: 77, masterVol: 9, stopFade: 'yes', locked: 1,
});
check('the app\'s state is taken with care: text is capped, colours must be #rrggbb, wrong types become defaults, lists are capped, a bad cue index means "none"',
  hostile.pads[0].name.length === 80 && hostile.pads[0].color === '#6b7280' && hostile.pads[0].loaded === false && hostile.pads[0].playing === false && hostile.pads[0].remain === null
  && hostile.pads.every(p => Number.isInteger(p.id) && p.id >= 0) && hostile.pads.length <= 512 && hostile.pads.find(p => p.id === 9).color === '#abcdef' && hostile.pads.find(p => p.id === 9).remain === 13
  && hostile.stack.length === 3 && hostile.stack[0].name.length === 80 && hostile.stack[0].note.length === 120 && hostile.stack[0].stop === false && hostile.stack[1].padId === -1
  && hostile.stackIdx === -1 && hostile.masterVol === 1 && hostile.stopFade === false && hostile.locked === false, { pads: hostile.pads.length, p0: hostile.pads[0], idx: hostile.stackIdx });
const empty = [undefined, null, 'text', 42, [], {}].map(normalizeState);
check('no state at all (nothing, text, a number) is an empty show, not an error', empty.every(s => s.pads.length === 0 && s.stack.length === 0 && s.stackIdx === -1 && s.masterVol === 1), empty[0]);
const st = normalizeState(showState());
check('pads keep the order they have on screen, with their place and their id', st.pads.map(p => p.id).join() === '0,5,1,2,3' && st.pads[1].pos === 1 && st.pads[1].name === 'Applause', st.pads.map(p => [p.pos, p.id]));

// ── which pad a key shows ──
check('"automatic" picks the pad at the key\'s place; a chosen pad is found by its id; no place and no choice means no pad',
  resolvePad(st, {}, 1).id === 5 && resolvePad(st, { pad: 'auto' }, 2).id === 1 && resolvePad(st, { pad: 5 }, 0).id === 5 && resolvePad(st, { pad: 5 }, null).id === 5
  && resolvePad(st, {}, null) === null && resolvePad(st, {}, 99) === null && resolvePad(st, { pad: 77 }, 0) === null && resolvePad(st, { pad: '5' }, 0).id === 0, null);
const online = { status: STATUS.ONLINE, state: st };
check('next cue: the one after the selected cue, wrapping to the first; none for an empty list', nextCue(st).index === 0 && nextCue({ ...st, stackIdx: 1 }).index === 2 && nextCue({ ...st, stackIdx: 2 }).index === 0 && nextCue({ ...st, stack: [] }) === null, nextCue(st));
check('every state of the link has two short lines for a key and a sentence for the settings page; "off" says where to switch it on',
  Object.values(STATUS).filter(s => s !== STATUS.ONLINE).every(s => fits(statusTitle(s), KEY_WIDTH, 2) && statusSentence(s).length > 30) && /Settings → Remote control/.test(statusSentence(STATUS.OFF)) && /Connected/.test(statusSentence(STATUS.ONLINE))
  && padView({ status: STATUS.OFF, state: null }, {}, 0).title === 'REMOTE\nOFF' && playCueView({ status: STATUS.OFFLINE, state: null }).title === 'APP\nCLOSED' && padView(online, {}, 0).title === 'Rain bed', Object.values(STATUS).map(statusTitle));

// ── finding and reading the app's settings ──
const home = path.join('/home', 'someone');
const win = configCandidates({ APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, 'win32', 'C:\\Users\\me');
check('the settings file is looked for where the app keeps it: %APPDATA% on Windows, ~/Library/Application Support on a Mac — "Needit Audio Cue" first, then the name used when the app runs from source',
  win.length === 2 && win[0].includes('Roaming') && win[0].includes('Needit Audio Cue') && win[0].endsWith('remote.json') && win[1].includes('needit-audio-cue')
  && configCandidates({}, 'darwin', home)[0] === path.join(home, 'Library', 'Application Support', 'Needit Audio Cue', 'remote.json')
  && configCandidates({}, 'linux', home)[0] === path.join(home, '.config', 'Needit Audio Cue', 'remote.json') && configCandidates({ XDG_CONFIG_HOME: '/x' }, 'linux', home)[0] === path.join('/x', 'Needit Audio Cue', 'remote.json')
  && configCandidates({}, 'win32', 'C:\\Users\\me')[0].includes(path.join('AppData', 'Roaming'))
  && configCandidates({ NEEDIT_AUDIO_CUE_REMOTE_JSON: '/tmp/r.json' }, 'darwin', home).join() === '/tmp/r.json', win);
const file = (name, content) => { const p = path.join(tmp, name); fs.writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content)); return p; };
const good = file('good.json', { enabled: true, lan: false, port: 28491, token: TOKEN });
const off = file('off.json', { enabled: false, port: 30000, token: TOKEN });
const bad = [file('b1.json', '{not json'), file('b2.json', { enabled: true, port: 80, token: TOKEN }), file('b3.json', { enabled: true, port: 28491, token: 'short' }), file('b4.json', { enabled: true, port: 99999, token: TOKEN }),
  file('b5.json', '[]'), file('b6.json', { enabled: true, port: 28491.5, token: TOKEN }), file('b7.json', { enabled: true, port: 28491, token: TOKEN.toUpperCase() }), path.join(tmp, 'missing.json')];
check('a settings file is used only if it is whole: valid JSON, a port from 1024 to 65535, a 64-digit token; anything else counts as "no app"',
  readConfig([good]).port === 28491 && readConfig([good]).enabled === true && readConfig([good]).token === TOKEN && bad.every(b => readConfig([b]) === null) && readConfig([]) === null, bad.map(b => readConfig([b])));
check('with two installs (the app, and the app run from source) the one that has remote control on wins; if neither has, the first is reported as "off"',
  readConfig([off, good]).file === good && readConfig([good, off]).file === good && readConfig([off, bad[0]]).file === off && readConfig([off]).enabled === false && readConfig([bad[0], good]).file === good, null);

// ── the event stream ──
const events = [];
const feed = createSseParser(d => events.push(d));
for (const chunk of ['data: {"a"', ':1}\n', '\n: hb\n\n', 'data: {"b":2}\r\n\r\ndata: one\ndata: two\n\n', 'event: x\nid: 7\ndata:{"c":3}\n\ndata: {"unfinished"']) feed(chunk);
check('the event stream is read correctly however it is cut into pieces: events split across packets, Windows line ends, heartbeat comments, several events at once',
  JSON.stringify(events) === JSON.stringify(['{"a":1}', '{"b":2}', 'one\ntwo', '{"c":3}']), events);

// ── a server that misbehaves ──
const serve = handler => new Promise(resolve => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => resolve(s)); });
const linkTo = (server, timing = {}) => new AppLink({ candidates: [file(`cfg-${server.address().port}.json`, { enabled: true, port: server.address().port, token: TOKEN })], timing: { retryMs: 150, idleMs: 400, commandMs: 300, ...timing } });
const seen = link => { const list = [link.status]; link.on('change', () => { if (list[list.length - 1] !== link.status) list.push(link.status); }); return list; };
const until = async (fn, ms = 4000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(20); } return false; };

let hits = 0, auth = '';
const refusing = await serve((req, res) => { hits++; auth = req.headers.authorization; res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{"error":"unauthorized"}'); });
let link = linkTo(refusing), states = seen(link);
link.start();
await until(() => hits >= 3);
link.stop();
check('a refused token is "unauthorized", and the plugin keeps trying (it re-reads the file each time) — sending the token only as a Bearer header', states.includes(STATUS.UNAUTHORIZED) && !states.includes(STATUS.ONLINE) && hits >= 3 && auth === `Bearer ${TOKEN}`, { states, hits });
refusing.close();

const full = await serve((req, res) => { res.writeHead(503); res.end('{"error":"too many event streams"}'); });
link = linkTo(full); states = seen(link); link.start();
await until(() => states.includes(STATUS.BUSY));
link.stop(); full.close();
check('an app that already serves its maximum number of remotes is "busy", not "closed"', states.includes(STATUS.BUSY), states);

let opened = 0;
const silent = await serve((req, res) => { opened++; res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write('data: {"v":1,"pads":[],"stack":[]}\n\n'); /* …and then nothing, not even the heartbeat */ });
link = linkTo(silent); states = seen(link); link.start();
await until(() => opened >= 2, 5000);
link.stop(); silent.closeAllConnections(); silent.close();
check('a connection that goes silent (no data, no heartbeat) is dropped and opened again instead of showing a frozen show for ever', opened >= 2 && states.join().includes(`${STATUS.ONLINE},${STATUS.OFFLINE}`), { opened, states });

const posts = [];
const picky = await serve((req, res) => {
  if (req.url === '/events') { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write('data: {"v":1,"pads":[],"stack":[]}\n\n'); const hb = setInterval(() => res.write(': hb\n\n'), 100); req.on('close', () => clearInterval(hb)); return; }
  let body = ''; req.on('data', c => { body += c; }); req.on('end', () => {
    posts.push({ type: req.headers['content-type'], auth: req.headers.authorization, host: req.headers.host, origin: req.headers.origin, body });
    const cmd = JSON.parse(body);
    if (cmd.type === 'hang') return;                                   // never answers
    res.writeHead(cmd.type === 'bad' ? 422 : 200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}');
  });
});
link = linkTo(picky); link.start();
await until(() => link.online);
const results = [await link.send({ type: 'cue_next' }), await link.send({ type: 'bad' }), await link.send({ type: 'hang' })];
check('a command counts as done only when the app answers OK: a refusal or an app that does not answer in time is a failure (the key shows the alert)',
  results.join() === 'true,false,false' && posts[0].type === 'application/json' && posts[0].auth === `Bearer ${TOKEN}` && posts[0].host === `127.0.0.1:${picky.address().port}` && posts[0].origin === undefined && posts[0].body === '{"type":"cue_next"}', { results, post: posts[0] });
link.stop();
check('…and nothing is sent at all while the link is down', await link.send({ type: 'cue_next' }) === false && posts.length === 3, posts.length);
picky.closeAllConnections(); picky.close();

const gone = new AppLink({ candidates: [path.join(tmp, 'never.json')], timing: { retryMs: 100 } });
states = seen(gone); gone.start();
await sleep(250);
const late = file('never.json', { enabled: false, port: 28491, token: TOKEN });
await until(() => states.includes(STATUS.OFF));
gone.stop();
check('the plugin keeps looking: once the app has been started for the first time (its settings file appears) the keys move on from "no app" by themselves', states[0] === STATUS.NO_APP && states.includes(STATUS.OFF) && fs.existsSync(late), states);

fs.rmSync(tmp, { recursive: true, force: true });
t.finish();
