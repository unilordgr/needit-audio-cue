// Master volume — a dial on Stream Deck + (turn to change), or a key that steps the volume up or down.
import { masterDialView, masterKeyView, pct } from '../render.js';
import { LinkedAction } from './linked-action.js';

export const MASTER_UUID = 'com.needitcreative.audiocue.master-volume';

const clamp01 = v => Math.min(1, Math.max(0, Math.round(v * 100) / 100));
const stepOf = (settings, fallback) => {
  const n = Number(settings?.step);
  return (Number.isFinite(n) && n >= 1 && n <= 25 ? n : fallback) / 100;
};

export class MasterVolumeAction extends LinkedAction {
  // A dial sends many small turns faster than the app reports back. `target` is the level the turns add up to; it is sent one
  // request at a time (the newest value wins) and forgotten shortly after the last turn, when the app's own figure is right again.
  #target = null;
  #sending = false;
  #dirty = false;
  #settle = null;

  constructor(link) { super(MASTER_UUID, link); }

  view(action, settings) {
    if (!action.isDial()) return masterKeyView(this.link, settings);
    const feedback = masterDialView(this.link);
    if (this.#target !== null && this.link.online) { feedback.value = pct(this.#target); feedback.indicator = { value: Math.round(this.#target * 100), enabled: true }; }
    return { feedback };
  }

  #nudge(action, delta) {
    if (!this.link.online || !this.link.state) return this.command(action, null);
    this.#target = clamp01((this.#target ?? this.link.state.masterVol) + delta);
    clearTimeout(this.#settle);
    this.#settle = setTimeout(() => { this.#target = null; this.refreshAll(); }, 700);
    this.refreshAll();
    return this.#flush(action);
  }

  async #flush(action) {
    if (this.#sending) { this.#dirty = true; return; }
    this.#sending = true;
    try {
      do {
        this.#dirty = false;
        if (this.#target === null) break;
        await this.command(action, { type: 'master', value: this.#target });
      } while (this.#dirty);
    } finally { this.#sending = false; }
  }

  onDialRotate(ev) { return this.#nudge(ev.action, ev.payload.ticks * stepOf(ev.payload.settings, 2)); }

  onKeyDown(ev) {
    const down = ev.payload.settings?.direction === 'down';
    return this.#nudge(ev.action, (down ? -1 : 1) * stepOf(ev.payload.settings, 5));
  }
}
