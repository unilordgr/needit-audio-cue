// The cue list: NEXT CUE (the app's SPACE / GO button), PLAY / STOP CUE, and STOP ALL.
import { nextCueView, playCueView, stopAllView } from '../render.js';
import { LinkedAction } from './linked-action.js';

export const NEXT_CUE_UUID = 'com.needitcreative.audiocue.next-cue';
export const PLAY_CUE_UUID = 'com.needitcreative.audiocue.play-cue';
export const STOP_ALL_UUID = 'com.needitcreative.audiocue.stop-all';

export class NextCueAction extends LinkedAction {
  constructor(link) { super(NEXT_CUE_UUID, link); }
  view() { return nextCueView(this.link); }
  onKeyDown(ev) { return this.command(ev.action, { type: 'cue_next' }); }
}

export class PlayCueAction extends LinkedAction {
  constructor(link) { super(PLAY_CUE_UUID, link); }
  view() { return playCueView(this.link); }
  onKeyDown(ev) { return this.command(ev.action, { type: 'cue_play' }); }
}

export class StopAllAction extends LinkedAction {
  constructor(link) { super(STOP_ALL_UUID, link); }
  view() { return stopAllView(this.link); }
  // "cut" (the default) is the panic button: instant, like Esc. "fade" does what the app's STOP ALL button does: it follows STOP FADE.
  onKeyDown(ev) { return this.command(ev.action, { type: ev.payload.settings?.mode === 'fade' ? 'stop_all_auto' : 'stop_all' }); }
}
