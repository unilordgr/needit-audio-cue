// Pad — one key per sound. Shows the pad's name and colour, lights up while it plays and counts down; a press starts or stops it
// exactly like a click on the pad in the app.
import { padView, resolvePad } from '../render.js';
import { LinkedAction } from './linked-action.js';

export const PAD_UUID = 'com.needitcreative.audiocue.pad';

/** The key's place on its device, counted left to right, top to bottom — or null where a key has no place (a multi-action). */
export function slotOf(action) {
  const at = action.isKey() ? action.coordinates : undefined;
  const columns = action.device?.size?.columns;
  return at && Number.isInteger(columns) && columns > 0 ? at.row * columns + at.column : null;
}

export class PadAction extends LinkedAction {
  constructor(link) { super(PAD_UUID, link); }

  view(action, settings) { return padView(this.link, settings, slotOf(action)); }

  onKeyDown(ev) {
    const settings = ev.payload.settings ?? {};
    const pad = this.link.state ? resolvePad(this.link.state, settings, slotOf(ev.action)) : null;
    if (!pad || !pad.loaded) return this.command(ev.action, null);
    return this.command(ev.action, { type: settings.press === 'stop' ? 'pad_stop' : 'pad_toggle', id: pad.id });
  }
}
