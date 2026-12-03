// What each key shows. Pure functions: (link status, app state, key settings) → { title, image }.
//
// Text goes in the key's TITLE, which Stream Deck draws itself and the user can restyle; the IMAGE is a generated SVG that
// carries only colour and shape. Nothing from the show (pad names, notes) is ever written into an SVG — only colours that
// have been validated as #rrggbb — so a show file cannot inject markup into an image.
import { STATUS } from './app-link.js';

const C = Object.freeze({
  bg: '#14161c', bgEmpty: '#0d0f13', line: '#3a4050', dim: '#565d6d',
  accent: '#3cc8f5', go: '#0f6fd6', danger: '#d31c37', dangerHot: '#e8203f', warn: '#ffbf3c',
});

// ── text ────────────────────────────────────────────────────────────────────
/** m:ss, or h:mm:ss from one hour. */
export function fmtTime(sec) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** Characters that fit across a key at the title size set in the manifest (9 pt bold), with a little room to spare. */
export const KEY_WIDTH = 9;

/** Wraps text for a key: at most `lines` lines of at most `width` characters; what does not fit ends in "…". */
export function wrapTitle(text, width = KEY_WIDTH, lines = 3) {
  const words = String(text ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const out = [];
  let cur = '';
  const push = () => { if (cur) { out.push(cur); cur = ''; } };
  for (let w of words) {
    while (w.length > width) {                      // a word longer than a line is cut across lines
      if (cur) push();
      out.push(w.slice(0, width));
      w = w.slice(width);
    }
    if (!w) continue;
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= width) cur += ' ' + w;
    else { push(); cur = w; }
  }
  push();
  if (out.length <= lines) return out.join('\n');
  const kept = out.slice(0, lines);
  const last = kept[lines - 1];
  kept[lines - 1] = (last.length >= width ? last.slice(0, width - 1) : last) + '…';
  return kept.join('\n');
}

const STATUS_TEXT = {
  [STATUS.NO_APP]: 'NO\nAPP', [STATUS.OFF]: 'REMOTE\nOFF', [STATUS.OFFLINE]: 'APP\nCLOSED',
  [STATUS.UNAUTHORIZED]: 'APP\nCLOSED', [STATUS.BUSY]: 'APP\nBUSY',
};
/** Two short lines for a key that cannot reach the app. */
export const statusTitle = status => STATUS_TEXT[status] ?? 'OFFLINE';

/** One sentence for the settings page. */
export function statusSentence(status) {
  switch (status) {
    case STATUS.ONLINE: return 'Connected to Needit Audio Cue.';
    case STATUS.NO_APP: return 'Needit Audio Cue was not found on this computer. Install and open the desktop app (version 1.3 or newer) once.';
    case STATUS.OFF: return 'Remote control is switched off. In Needit Audio Cue open Settings → Remote control and tick “Enable remote control”.';
    case STATUS.BUSY: return 'Needit Audio Cue is running, but too many remotes are connected to it. Close one (a phone page, another controller).';
    default: return 'Needit Audio Cue is not running. Open the app — the keys connect by themselves.';
  }
}

// ── colour ──────────────────────────────────────────────────────────────────
const HEX = /^#[0-9a-f]{6}$/i;
const safe = c => (HEX.test(c) ? c : C.dim);
/** `t` of colour `a` over colour `b`. */
export function mix(a, b, t) {
  const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(safe(a)), p(safe(b))];
  return '#' + x.map((v, i) => Math.round(v * t + y[i] * (1 - t)).toString(16).padStart(2, '0')).join('');
}

/**
 * A pad's colour as the background of a lit key: tinted over the dark key, and never so light that the white title on top of
 * it becomes hard to read (a white or yellow pad would otherwise give a pale grey or a bright mustard key).
 */
export function tint(color, t = 0.4) {
  const lum = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  let out = mix(color, C.bg, t);
  while (t > 0.08 && lum(out) > 0.13) { t -= 0.04; out = mix(color, C.bg, t); }      // white text on it: contrast ≥ 5.8 : 1
  return out;
}

// ── images ──────────────────────────────────────────────────────────────────
const svg = body => 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">${body}</svg>`);
const rect = (x, y, w, h, fill, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"${extra}/>`;
const frame = (color, width, extra = '') => {
  const o = width / 2;
  return `<rect x="${o}" y="${o}" width="${144 - width}" height="${144 - width}" fill="none" stroke="${color}" stroke-width="${width}"${extra}/>`;
};
const GLYPH = {
  play: c => `<polygon points="58,14 58,54 92,34" fill="${c}"/>`,
  next: c => `<polygon points="46,14 46,54 78,34" fill="${c}"/><rect x="84" y="14" width="10" height="40" fill="${c}"/>`,
  stop: c => `<rect x="54" y="14" width="36" height="36" rx="4" fill="${c}"/>`,
  pause: c => `<rect x="108" y="110" width="8" height="22" fill="${c}"/><rect x="121" y="110" width="8" height="22" fill="${c}"/>`,   // bottom right, clear of the title
};

const IMG = {
  offline: () => svg(rect(0, 0, 144, 144, C.bgEmpty) + frame(C.line, 4, ' stroke-dasharray="6 10"')),
  padEmpty: () => svg(rect(0, 0, 144, 144, C.bgEmpty) + frame(C.line, 4, ' stroke-dasharray="14 10"')),
  padIdle: c => svg(rect(0, 0, 144, 144, C.bg) + rect(0, 0, 144, 14, c) + frame(mix(c, C.bg, 0.45), 4)),
  padPlaying: c => svg(rect(0, 0, 144, 144, tint(c)) + frame(c, 10)),
  padPaused: c => svg(rect(0, 0, 144, 144, tint(c, 0.2)) + frame(C.warn, 10) + GLYPH.pause(C.warn)),
  padStopping: c => svg(rect(0, 0, 144, 144, tint(c, 0.24)) + frame(C.warn, 10, ' stroke-dasharray="20 12"')),
  next: on => svg(rect(0, 0, 144, 144, on ? C.go : mix(C.go, C.bg, 0.25)) + GLYPH.next(on ? '#ffffff' : C.dim)),
  cuePlay: on => svg(rect(0, 0, 144, 144, C.bg) + frame(on ? C.accent : C.line, 6) + GLYPH.play(on ? C.accent : C.dim)),
  cueStop: () => svg(rect(0, 0, 144, 144, mix(C.danger, C.bg, 0.3)) + frame(C.dangerHot, 6) + GLYPH.stop(C.dangerHot)),
  stopAll: hot => svg(rect(0, 0, 144, 144, hot ? C.dangerHot : C.danger) + (hot ? frame('#ffffff', 6) : '') + GLYPH.stop('#ffffff')),
  stopAllOff: () => svg(rect(0, 0, 144, 144, mix(C.danger, C.bg, 0.35)) + GLYPH.stop(C.dim)),
  master: (v, on) => svg(rect(0, 0, 144, 144, C.bg) + frame(C.line, 4) + rect(14, 20, 116, 16, mix(C.accent, C.bg, 0.2), ' rx="8"')
    + (v > 0 ? rect(14, 20, Math.max(16, Math.round(116 * v)), 16, on ? C.accent : C.dim, ' rx="8"') : '')),
};

// ── views ───────────────────────────────────────────────────────────────────
const padById = (state, id) => state.pads.find(p => p.id === id);

/**
 * Which pad a Pad key shows. `settings.pad` is a pad id, or "auto" (the default): the pad that sits at the same place on
 * screen as the key does on the device, counting left to right, top to bottom.
 */
export function resolvePad(state, settings, slot) {
  const pick = settings?.pad;
  if (Number.isInteger(pick)) return padById(state, pick) ?? null;
  return Number.isInteger(slot) ? state.pads[slot] ?? null : null;
}

export function padView(link, settings, slot) {
  if (link.status !== STATUS.ONLINE || !link.state) return { title: statusTitle(link.status), image: IMG.offline() };
  const pad = resolvePad(link.state, settings, slot);
  if (!pad) return { title: '', image: IMG.padEmpty() };
  if (!pad.loaded) return { title: wrapTitle(pad.name), image: IMG.padEmpty() };
  const active = pad.playing || pad.paused;
  const time = active && pad.remain !== null ? '\n-' + fmtTime(pad.remain) : '';
  const title = wrapTitle(pad.name || `Pad ${pad.pos + 1}`, KEY_WIDTH, time ? 2 : 3) + time;
  const image = pad.stopping ? IMG.padStopping(pad.color) : pad.playing ? IMG.padPlaying(pad.color)
    : pad.paused ? IMG.padPaused(pad.color) : IMG.padIdle(pad.color);
  return { title, image };
}

/** The cue NEXT CUE (SPACE) will run: the one after the selected cue, wrapping to the first. */
export function nextCue(state) {
  if (!state.stack.length) return null;
  const index = (state.stackIdx + 1) % state.stack.length;
  return { index, cue: state.stack[index] };
}
// A cue on a key: its number goes on the first line with the verb ("NEXT 2"), so the name has the other two lines to itself.
const cueName = cue => wrapTitle(`${cue.stop ? 'Stop ' : ''}${cue.name || 'Unnamed'}`, KEY_WIDTH, 2);

export function nextCueView(link) {
  if (link.status !== STATUS.ONLINE || !link.state) return { title: statusTitle(link.status), image: IMG.next(false) };
  const next = nextCue(link.state);
  if (!next) return { title: 'NEXT\n(no cues)', image: IMG.next(false) };
  return { title: `NEXT ${next.index + 1}\n${cueName(next.cue)}`, image: IMG.next(true) };
}

export function playCueView(link) {
  if (link.status !== STATUS.ONLINE || !link.state) return { title: statusTitle(link.status), image: IMG.cuePlay(false) };
  const s = link.state, cue = s.stackIdx >= 0 ? s.stack[s.stackIdx] : null;
  if (!cue) return { title: 'PLAY CUE\n(none)', image: IMG.cuePlay(false) };
  const stops = cue.stop || padById(s, cue.padId)?.playing === true;      // same rule as the app's STOP / PLAY CUE button
  return { title: `${stops ? 'STOP' : 'PLAY'} ${s.stackIdx + 1}\n${cueName(cue)}`, image: stops ? IMG.cueStop() : IMG.cuePlay(true) };
}

export function stopAllView(link) {
  if (link.status !== STATUS.ONLINE || !link.state) return { title: 'STOP\nALL', image: IMG.stopAllOff() };
  const n = link.state.pads.filter(p => p.playing).length;
  return { title: n ? `STOP ALL\n${n} playing` : 'STOP\nALL', image: IMG.stopAll(n > 0) };
}

export const pct = v => `${Math.round(v * 100)}%`;

export function masterKeyView(link, settings) {
  const dir = settings?.direction === 'down' ? 'VOL -' : 'VOL +';
  if (link.status !== STATUS.ONLINE || !link.state) return { title: dir, image: IMG.master(0, false) };
  return { title: `${dir}\n${pct(link.state.masterVol)}`, image: IMG.master(link.state.masterVol, true) };
}

/** Touch-strip content for the dial (built-in layout $B1: title, value, bar). */
export function masterDialView(link) {
  if (link.status !== STATUS.ONLINE || !link.state) return { title: 'Master volume', value: '--', indicator: { value: 0, enabled: false } };
  return { title: 'Master volume', value: pct(link.state.masterVol), indicator: { value: Math.round(link.state.masterVol * 100), enabled: true } };
}
