// Shared behaviour of every action: remember each key's settings, redraw a key only when what it shows has changed, and turn a
// press into one command for the app (with the alert triangle when the app did not take it).
import streamDeck, { SingletonAction } from '@elgato/streamdeck';

export class LinkedAction extends SingletonAction {
  /** @param {string} manifestId the action's UUID in manifest.json  @param {import('../app-link.js').AppLink} link */
  constructor(manifestId, link) {
    super();
    this.manifestId = manifestId;
    this.link = link;
    this.settings = new Map();    // key (context) id → its settings
    this.shown = new Map();       // key (context) id → what was last sent to it
  }

  /** What a key shows now: { title, image } for a key, or { feedback } for a dial. Implemented by each action. */
  view(_action, _settings) { return { title: '' }; }

  settingsOf(action) { return this.settings.get(action.id) ?? {}; }

  onWillAppear(ev) {
    this.settings.set(ev.action.id, ev.payload.settings ?? {});
    this.shown.delete(ev.action.id);
    return this.draw(ev.action);
  }

  onWillDisappear(ev) {
    this.settings.delete(ev.action.id);
    this.shown.delete(ev.action.id);
  }

  onDidReceiveSettings(ev) {
    this.settings.set(ev.action.id, ev.payload.settings ?? {});
    return this.draw(ev.action);
  }

  /** Redraw every visible key of this action. */
  refreshAll() {
    for (const action of this.actions) this.draw(action);
  }

  async draw(action) {
    const next = this.view(action, this.settingsOf(action));
    const prev = this.shown.get(action.id) ?? {};
    this.shown.set(action.id, next);
    try {
      if (action.isDial()) {
        const fb = JSON.stringify(next.feedback ?? {});
        if (fb !== JSON.stringify(prev.feedback ?? {})) await action.setFeedback(next.feedback ?? {});
      } else if (action.isKey()) {
        if (next.image !== prev.image) await action.setImage(next.image);
        if (next.title !== prev.title) await action.setTitle(next.title);
      }
    } catch (err) {
      this.shown.delete(action.id);           // not shown after all: send it again next time
      streamDeck.logger.warn(`draw failed for ${this.manifestId}: ${err?.message ?? err}`);
    }
  }

  /** Send one command; the key shows the alert triangle when the app is not reachable or refused it. */
  async command(action, command) {
    const ok = command ? await this.link.send(command) : false;
    if (!ok) {
      streamDeck.logger.warn(`${this.manifestId}: ${command ? `command ${command.type} was not accepted` : 'nothing to do'} (link ${this.link.status})`);
      try { await action.showAlert(); } catch { /* the key is gone */ }
    }
    return ok;
  }
}
