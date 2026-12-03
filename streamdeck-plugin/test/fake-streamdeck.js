// A stand-in for the Stream Deck app, for tests.
//
// Stream Deck starts a plugin as `node bin/plugin.js -port … -pluginUUID … -registerEvent … -info …` with the plugin folder as
// the working directory, and then talks to it over a WebSocket: events one way (a key appeared, a key was pressed), commands
// the other (set this key's title, set its image). This does exactly that with a *copy* of the built plugin folder — so the
// test also proves the folder is complete on its own — and records everything the plugin sends.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer } from 'ws';

export const DEVICES = {
  XL: { id: 'DEV-XL', name: 'Stream Deck XL', size: { columns: 8, rows: 4 }, type: 2 },
  PLUS: { id: 'DEV-PLUS', name: 'Stream Deck +', size: { columns: 4, rows: 2 }, type: 7 },
};

export async function startFakeStreamDeck({ pluginDir, env = {} }) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'needit-sd-'));
  const cwd = path.join(work, path.basename(pluginDir));
  fs.cpSync(pluginDir, cwd, { recursive: true, filter: src => path.basename(src) !== 'logs' });

  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise(resolve => wss.once('listening', resolve));
  const port = wss.address().port;

  const sent = [];                 // every command the plugin sent, in order
  const keys = new Map();          // context → { title, image, feedback, alerts, titles, images }
  const key = context => {
    if (!keys.has(context)) keys.set(context, { title: undefined, image: undefined, feedback: undefined, alerts: 0, titles: 0, images: 0, toUi: [] });
    return keys.get(context);
  };
  let socket = null, registered = null;
  const registration = new Promise(resolve => { registered = resolve; });

  wss.on('connection', ws => {
    socket = ws;
    ws.on('message', data => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      sent.push(msg);
      if (msg.event === 'registerPlugin') return registered(msg);
      const k = msg.context ? key(msg.context) : null;
      if (!k) return;
      if (msg.event === 'setTitle') { k.title = msg.payload?.title; k.titles++; }
      else if (msg.event === 'setImage') { k.image = msg.payload?.image; k.images++; }
      else if (msg.event === 'setFeedback') { k.feedback = { ...(k.feedback ?? {}), ...msg.payload }; }
      else if (msg.event === 'showAlert') k.alerts++;
      else if (msg.event === 'sendToPropertyInspector') k.toUi.push(msg.payload);
    });
  });

  const info = {
    application: { font: 'Arial', language: 'en', platform: process.platform === 'win32' ? 'windows' : 'mac', platformVersion: '14.0', version: '7.6.0.0' },
    colors: { buttonMouseOverBackgroundColor: '#464646', buttonPressedBackgroundColor: '#303030', buttonPressedBorderColor: '#646464', buttonPressedTextColor: '#969696', highlightColor: '#0078FF' },
    devicePixelRatio: 2,
    devices: Object.values(DEVICES),
    plugin: { uuid: 'com.needitcreative.audiocue', version: '1.0.0.0' },
  };
  let stderr = '';
  const child = spawn(process.execPath, ['bin/plugin.js', '-port', String(port), '-pluginUUID', 'PLUGIN-UUID', '-registerEvent', 'registerPlugin', '-info', JSON.stringify(info)], {
    cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', d => { stderr += d; });
  child.stdout.on('data', () => {});
  let exited = null;
  child.on('exit', code => { exited = code; });

  const emit = msg => socket.send(JSON.stringify(msg));
  const instances = new Map();     // context → { action, device, payload }
  const base = (context, extra = {}) => {
    const it = instances.get(context);
    return { action: it.action, context, device: it.device, payload: { ...it.payload, ...extra } };
  };

  const deck = {
    cwd, sent, keys, key,
    get stderr() { return stderr; },
    get exited() { return exited; },
    registration,

    /** A key (or dial) of the plugin becomes visible. */
    appear(action, context, { settings = {}, column = 0, row = 0, device = DEVICES.XL.id, controller = 'Keypad', multi = false } = {}) {
      const payload = multi ? { settings, controller: 'Keypad', isInMultiAction: true }
        : { settings, coordinates: { column, row }, controller, isInMultiAction: false };
      instances.set(context, { action, device, payload });
      emit({ ...base(context), event: 'willAppear' });
    },
    disappear(context) { emit({ ...base(context), event: 'willDisappear' }); instances.delete(context); },
    keyDown(context) { emit({ ...base(context), event: 'keyDown' }); },
    dialRotate(context, ticks) { emit({ ...base(context, { ticks, pressed: false }), event: 'dialRotate' }); },
    /** The user changed the key's settings in its settings page. */
    setSettings(context, settings) {
      instances.get(context).payload.settings = settings;
      emit({ ...base(context), event: 'didReceiveSettings' });
    },
    /** The settings page of a key opens and says hello. */
    openSettingsPage(context) {
      const it = instances.get(context);
      emit({ action: it.action, context, device: it.device, event: 'propertyInspectorDidAppear' });
      emit({ action: it.action, context, event: 'sendToPlugin', payload: { type: 'hello' } });
    },

    /** Waits until `check()` is truthy; returns its value, or false after `ms`. */
    async until(check, ms = 6000) {
      const t0 = Date.now();
      for (;;) {
        let v;
        try { v = check(); } catch { v = false; }
        if (v) return v;
        if (Date.now() - t0 > ms) return false;
        await new Promise(r => setTimeout(r, 25));
      }
    },

    async close() {
      child.kill();
      await new Promise(r => { if (exited !== null) r(); else child.once('exit', r); });
      await new Promise(r => wss.close(r));
      for (const c of wss.clients) c.terminate();
      const logs = path.join(cwd, 'logs');
      const log = fs.existsSync(logs) ? fs.readdirSync(logs).map(f => fs.readFileSync(path.join(logs, f), 'utf8')).join('\n') : '';
      fs.rmSync(work, { recursive: true, force: true });
      return log;
    },
  };

  const ok = await Promise.race([registration, new Promise(r => setTimeout(() => r(null), 8000))]);
  if (!ok) { await deck.close(); throw new Error('the plugin did not register with the fake Stream Deck:\n' + stderr); }
  return deck;
}
