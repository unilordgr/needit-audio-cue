// Needit Audio Cue — Stream Deck plugin. Keys that show and run the pads and the cue list of the Needit Audio Cue desktop app.
import streamDeck from '@elgato/streamdeck';

import { AppLink } from './app-link.js';
import { NextCueAction, PlayCueAction, StopAllAction } from './actions/cues.js';
import { MasterVolumeAction } from './actions/master.js';
import { PadAction } from './actions/pad.js';
import { statusSentence } from './render.js';

const link = new AppLink({ log: message => streamDeck.logger.info(message) });
const actions = [new PadAction(link), new NextCueAction(link), new PlayCueAction(link), new StopAllAction(link), new MasterVolumeAction(link)];
for (const action of actions) streamDeck.actions.registerAction(action);

/** What a settings page needs: is the app there, and which pads does it have (for the pad picker). */
function statusPayload() {
  return {
    type: 'status',
    status: link.status,
    sentence: statusSentence(link.status),
    pads: (link.state?.pads ?? []).map(p => ({ id: p.id, pos: p.pos, name: p.name, loaded: p.loaded })),
  };
}
function tellSettingsPage() {
  if (!streamDeck.ui.action) return;                       // no settings page is open
  streamDeck.ui.sendToPropertyInspector(statusPayload()).catch(() => {});
}

link.on('change', () => {
  for (const action of actions) action.refreshAll();
  tellSettingsPage();
});
streamDeck.ui.onSendToPlugin(tellSettingsPage);            // a settings page asks when it opens
streamDeck.ui.onDidAppear(tellSettingsPage);

streamDeck.connect().then(() => link.start());
