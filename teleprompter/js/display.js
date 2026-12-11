// Display window: shows the prompt only. Follows the operator app over a BroadcastChannel.
import { Stage, VERSION, CHANNEL, posAt, keepAwake } from './prompter.js';
import { isUnlocked } from './lock.js';

const wait = document.getElementById('wait');
const waitMsg = document.getElementById('waitMsg');

if (!isUnlocked()) {
  waitMsg.textContent = 'Unlock the operator app in this browser first, then reopen this window.';
} else if (!('BroadcastChannel' in window)) {
  waitMsg.textContent = 'This browser cannot link a display window. Use clean prompt mode instead.';
} else {
  start();
}

function start() {
  const ch = new BroadcastChannel(CHANNEL);
  const stage = new Stage(document.getElementById('stage'));
  let tr = { playing: false, pos0: 0, t0: 0, rate: 0, startAt: 0, limit: null };
  let lastOp = 0, haveState = false;

  const size = () => ({ w: Math.round(window.innerWidth), h: Math.round(window.innerHeight) });
  const fit = () => { const s = size(); stage.setSize(s.w, s.h); };
  fit();
  stage.setMirror(true);

  const hello = (type = 'hello') => ch.postMessage({ type, ...size() });

  ch.onmessage = (e) => {
    const m = e.data || {};
    lastOp = Date.now();
    if (m.type === 'full') {
      // The operator app was updated but this window still runs the old code: reload once to catch up.
      if (m.version && m.version !== VERSION && sessionStorage.getItem('rtb-reloaded-for') !== m.version) {
        sessionStorage.setItem('rtb-reloaded-for', m.version);
        location.reload();
        return;
      }
      stage.setSettings(m.settings); stage.setMirror(true);
      stage.setText(m.text);
      tr = m.tr; haveState = true;
    } else if (m.type === 'settings') { stage.setSettings(m.settings); stage.setMirror(true); }
    else if (m.type === 'text') stage.setText(m.text);
    else if (m.type === 'tr') tr = m.tr;
    else if (m.type === 'op-bye') lastOp = 0;
  };

  let resizeT;
  window.addEventListener('resize', () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => { fit(); hello('size'); }, 120);
  });
  window.addEventListener('pagehide', () => ch.postMessage({ type: 'bye' }));
  setInterval(() => hello('ping'), 1500);
  hello();

  // Keys pressed while this window has focus go to the operator.
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'f' || e.key === 'F') { toggleFs(); return; }
    ch.postMessage({ type: 'key', key: e.key });
    if ([' ', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) e.preventDefault();
  });

  function toggleFs() {
    const de = document.documentElement;
    const fe = document.fullscreenElement || document.webkitFullscreenElement;
    try {
      if (fe) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else (de.requestFullscreen || de.webkitRequestFullscreen).call(de);
    } catch (err) { /* not supported */ }
  }
  document.addEventListener('dblclick', toggleFs);
  let lastTap = 0;
  document.addEventListener('touchend', (e) => {
    const t = Date.now();
    if (t - lastTap < 320) { e.preventDefault(); toggleFs(); }
    lastTap = t;
  });

  // Show the cursor briefly when the mouse moves.
  let curT;
  document.addEventListener('mousemove', () => {
    document.body.classList.add('cursor');
    clearTimeout(curT);
    curT = setTimeout(() => document.body.classList.remove('cursor'), 1500);
  });

  let awake = null;
  function frame() {
    const t = Date.now();
    const live = haveState && t - lastOp < 5000;
    wait.hidden = live;
    if (!live) waitMsg.textContent = haveState ? 'Lost contact with the operator app. Is it still open?' : 'Waiting for the operator app…';
    stage.render(posAt(tr, t, stage.max));
    stage.setCountdown(tr.playing && tr.startAt && t < tr.startAt ? Math.ceil((tr.startAt - t) / 1000) : null);
    if (awake !== live) { awake = live; keepAwake(live); }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
