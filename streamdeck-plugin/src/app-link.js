// The link to the Needit Audio Cue desktop app.
//
// The app has an opt-in remote-control server on this computer (Settings → Remote control). Its port and its secret token are
// in the app's own settings file, `remote.json`, in the app's per-user data folder — so the plugin needs no set-up: it reads
// that file, follows the app's state as a server-sent-event stream, and posts playback commands. The plugin can only do what
// that server allows: start and stop sounds. It cannot edit, load, save or delete anything.
//
// The link is never "configured". It is always trying: no settings file yet, remote control switched off, the app not
// running, a new token — each is a status the keys can show, and each heals by itself as soon as the cause is gone.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

export const STATUS = Object.freeze({
  NO_APP: 'no-app',            // no settings file: the app has never been started on this computer (or is older than 1.3)
  OFF: 'off',                  // remote control is switched off in the app
  OFFLINE: 'offline',          // remote control is on, but nothing answers: the app is not running
  UNAUTHORIZED: 'unauthorized',// the token was refused (someone pressed "New…" — the file is re-read on the next try)
  BUSY: 'busy',                // the app already serves its maximum number of event streams
  ONLINE: 'online',
});

const APP_FOLDERS = ['Needit Audio Cue', 'needit-audio-cue'];   // packaged app, and the app run from source

/** Where the app keeps remote.json, most likely first. `NEEDIT_AUDIO_CUE_REMOTE_JSON` overrides it (tests, unusual set-ups). */
export function configCandidates(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.NEEDIT_AUDIO_CUE_REMOTE_JSON) return [env.NEEDIT_AUDIO_CUE_REMOTE_JSON];
  const base = platform === 'win32' ? (env.APPDATA || path.join(home, 'AppData', 'Roaming'))
    : platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : (env.XDG_CONFIG_HOME || path.join(home, '.config'));
  return APP_FOLDERS.map(n => path.join(base, n, 'remote.json'));
}

/** Read and validate the app's remote-control settings. A file that is missing, unreadable or malformed is skipped. */
export function readConfig(candidates = configCandidates()) {
  let firstDisabled = null;
  for (const file of candidates) {
    let raw;
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
    if (!raw || typeof raw !== 'object') continue;
    const port = Number(raw.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) continue;
    if (typeof raw.token !== 'string' || !/^[0-9a-f]{64}$/.test(raw.token)) continue;
    const cfg = { file, enabled: raw.enabled === true, port, token: raw.token };
    if (cfg.enabled) return cfg;
    firstDisabled ??= cfg;
  }
  return firstDisabled;
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);

/**
 * The app's state, reduced to what the keys need and to safe shapes. The stream comes from the user's own app, but it carries
 * show content (pad names, notes), so nothing is taken on trust: wrong types become defaults, text is capped, colours must be
 * #rrggbb, lists are capped.
 */
export function normalizeState(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const pads = (Array.isArray(s.pads) ? s.pads : []).slice(0, 512).map((p, pos) => ({
    id: int(p?.id, 0, 4095, -1),
    pos,                                                  // the order on screen (the app sends pads in display order)
    name: str(p?.name, 80),
    color: HEX.test(p?.color) ? p.color.toLowerCase() : '#6b7280',
    key: str(p?.key, 12),
    loaded: p?.loaded === true,
    playing: p?.playing === true,
    paused: p?.paused === true,
    stopping: p?.stopping === true,
    remain: Number.isFinite(p?.remain) && p.remain >= 0 ? Math.round(p.remain) : null,
  })).filter(p => p.id >= 0);
  const stack = (Array.isArray(s.stack) ? s.stack : []).slice(0, 2000).map(c => ({
    padId: int(c?.padId, 0, 4095, -1),
    name: str(c?.name, 80),
    note: str(c?.note, 120),
    stop: c?.stop === true,
    noAudio: c?.noAudio === true,
  }));
  const master = Number(s.masterVol);
  return {
    pads,
    stack,
    stackIdx: int(s.stackIdx, -1, stack.length - 1, -1),
    scene: str(s.scene?.name, 80),
    masterVol: Number.isFinite(master) ? Math.min(1, Math.max(0, master)) : 1,
    stopFade: s.stopFade === true,
    locked: s.locked === true,
  };
}

/** Splits a text/event-stream into the `data:` payload of each event. Comment lines (the heartbeat) yield nothing. */
export function createSseParser(onData) {
  let buf = '';
  return chunk => {
    buf += chunk;
    if (buf.length > 4 * 1024 * 1024) buf = '';             // a runaway stream is dropped, not accumulated
    let i;
    while ((i = buf.search(/\r?\n\r?\n/)) !== -1) {
      const block = buf.slice(0, i);
      buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
      const data = block.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).replace(/^ /, '')).join('\n');
      if (data) onData(data);
    }
  };
}

export class AppLink extends EventEmitter {
  status = STATUS.NO_APP;
  state = null;                 // normalizeState() of the latest event, or null while not online
  config = null;                // { file, enabled, port, token } — the token never leaves this object

  #stopped = true;
  #req = null;
  #timer = null;
  #candidates;
  #timing;
  #log;

  /**
   * @param {object} [options]
   * @param {string[]} [options.candidates] settings files to look for
   * @param {object} [options.timing] retryMs: pause between attempts; idleMs: a silent stream is dropped (the app sends a
   *   heartbeat every 15 s); commandMs: a command that takes longer has failed
   * @param {(msg: string) => void} [options.log]
   */
  constructor({ candidates = configCandidates(), timing = {}, log = () => {} } = {}) {
    super();
    this.#candidates = candidates;
    this.#timing = { retryMs: 1500, idleMs: 40000, commandMs: 3000, ...timing };
    this.#log = log;
  }

  get online() { return this.status === STATUS.ONLINE; }

  start() {
    if (!this.#stopped) return;
    this.#stopped = false;
    this.#attempt();
  }

  stop() {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#req?.destroy();
    this.#req = null;
    this.#set(STATUS.OFFLINE);          // a stopped link is not "online": nothing may be sent through it
  }

  #set(status, state = null) {
    const changed = status !== this.status || state !== this.state;
    if (status !== this.status) this.#log(`link: ${this.status} → ${status}`);
    this.status = status;
    this.state = state;
    if (changed) this.emit('change');
  }

  #retry() {
    if (this.#stopped) return;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#attempt(), this.#timing.retryMs);
  }

  #attempt() {
    if (this.#stopped) return;
    const cfg = this.config = readConfig(this.#candidates);
    if (!cfg) { this.#set(STATUS.NO_APP); return this.#retry(); }
    if (!cfg.enabled) { this.#set(STATUS.OFF); return this.#retry(); }

    let done = false, idle = null;
    const finish = status => {
      if (done) return;
      done = true;
      clearTimeout(idle);
      req.destroy();
      if (this.#req === req) this.#req = null;
      if (this.#stopped) return;
      this.#set(status);
      this.#retry();
    };
    const alive = () => { clearTimeout(idle); idle = setTimeout(() => finish(STATUS.OFFLINE), this.#timing.idleMs); };

    const req = this.#req = http.get({
      host: '127.0.0.1', port: cfg.port, path: '/events', agent: false,
      headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'text/event-stream' },
    }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        return finish(res.statusCode === 401 ? STATUS.UNAUTHORIZED : res.statusCode === 503 ? STATUS.BUSY : STATUS.OFFLINE);
      }
      res.setEncoding('utf8');
      const parse = createSseParser(data => {
        let raw;
        try { raw = JSON.parse(data); } catch { return; }
        this.#set(STATUS.ONLINE, normalizeState(raw));
      });
      res.on('data', chunk => { alive(); parse(chunk); });
      res.on('end', () => finish(STATUS.OFFLINE));
      res.on('error', () => finish(STATUS.OFFLINE));
    });
    req.on('error', () => finish(STATUS.OFFLINE));
    alive();
  }

  /**
   * Send one playback command to the app. Resolves true only when the app accepted it.
   * @param {{type: string, id?: number, index?: number, value?: number}} command
   */
  send(command) {
    const cfg = this.config;
    if (!this.online || !cfg) return Promise.resolve(false);
    const body = JSON.stringify(command);
    return new Promise(resolve => {
      const req = http.request({
        host: '127.0.0.1', port: cfg.port, path: '/command', method: 'POST', agent: false, timeout: this.#timing.commandMs,
        headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      }, res => { res.resume(); res.on('end', () => resolve(res.statusCode === 200)); res.on('error', () => resolve(false)); });
      req.on('timeout', () => req.destroy());
      req.on('error', () => resolve(false));
      req.end(body);
    });
  }
}
