// Shared code of the settings pages: the connection to Stream Deck, saving the form as the key's settings, and the status line.
//
// A page marks its controls with data-setting="<name>". A change saves that one setting. A control with data-type="int"
// stores a whole number where its value is one, so a pad id is saved as a number and "auto" stays text.
// The plugin answers "hello" with { type: "status", status, sentence, pads } and repeats that whenever something changes;
// pages that need the pad list pass a function to NeeditPI.onStatus().
(() => {
  let socket = null, context = null, action = null, settings = {};
  const statusListeners = [];
  const controls = () => [...document.querySelectorAll('[data-setting]')];

  const send = (event, payload) => {
    if (socket && socket.readyState === 1) socket.send(JSON.stringify({ action, context, event, payload }));
  };

  const read = el => {
    if (el.dataset.type === 'int' && /^-?\d+$/.test(el.value)) return parseInt(el.value, 10);
    return el.value;
  };
  function fill() {
    for (const el of controls()) {
      const v = settings[el.dataset.setting];
      const want = v === undefined || v === null ? el.dataset.default ?? '' : String(v);
      if ([...el.options ?? []].some(o => o.value === want)) el.value = want;
      else if (el.dataset.default !== undefined) el.value = el.dataset.default;
    }
  }
  // Only the control that was changed is saved: a list that is still being filled (the pads arrive from the app a moment
  // after the page opens) must not overwrite what the key is set to.
  function save(el) {
    settings = { ...settings, [el.dataset.setting]: read(el) };
    send('setSettings', settings);
  }

  function showStatus(msg) {
    const box = document.getElementById('status');
    if (box) {
      box.dataset.status = msg.status || '';
      box.querySelector('.text').textContent = msg.sentence || '';
    }
    for (const fn of statusListeners) fn(msg);
    fill();                                     // a page may have rebuilt its options from the status
  }

  window.NeeditPI = {
    onStatus(fn) { statusListeners.push(fn); },
    get settings() { return settings; },
  };

  // Stream Deck calls this once the page has loaded.
  window.connectElgatoStreamDeckSocket = (port, uuid, registerEvent, _info, actionInfo) => {
    context = uuid;
    try {
      const info = JSON.parse(actionInfo);
      action = info.action;
      settings = info.payload && info.payload.settings ? info.payload.settings : {};
    } catch { settings = {}; }
    fill();
    for (const el of controls()) el.addEventListener('change', () => save(el));

    socket = new WebSocket('ws://127.0.0.1:' + port);
    socket.onopen = () => {
      socket.send(JSON.stringify({ event: registerEvent, uuid }));
      send('sendToPlugin', { type: 'hello' });
    };
    socket.onmessage = ev => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.event === 'sendToPropertyInspector' && msg.payload && msg.payload.type === 'status') showStatus(msg.payload);
      else if (msg.event === 'didReceiveSettings' && msg.payload && msg.payload.settings) { settings = msg.payload.settings; fill(); }
    };
  };
})();
