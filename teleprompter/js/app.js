// Operator app: library, editor, style, transport. Owns the scroll state and sends it to the display window.
import { Stage, VERSION, DEFAULTS, FONTS, CHANNEL, posAt, pxPerSec, countWords, readMinutes, fmtTime, keepAwake, contrast, paletteMode } from './prompter.js';
import * as store from './store.js';
import { importFiles, ACCEPT } from './import.js';
import { ensureUnlocked, lock } from './lock.js';
import { VoiceFollower, voiceSupported, norm } from './voice.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const SETTINGS_KEY = 'rtbtp-settings';
const CURRENT_KEY = 'rtbtp-current';
const DEFAULT_SIZE = { w: 1920, h: 1080 };

// ---------- state ----------
let settings = { ...DEFAULTS };
try { settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch (e) { /* defaults */ }
const cleanOverrides = (o) => ({ dark: { ...((o && o.dark) || {}) }, light: { ...((o && o.light) || {}) } });
settings.speakerOverrides = cleanOverrides(settings.speakerOverrides);
let script = null;             // the open script record
let scripts = [];              // library, most recently opened first
let tr = { playing: false, pos0: 0, t0: 0, rate: 0, startAt: 0, limit: null };
let display = { connected: false, w: 0, h: 0, lastSeen: 0 };
let clean = false;
let voice = null, voiceOn = false;
let words = [];                // normalized script words, for voice-follow

const ch = 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL) : null;
const stage = new Stage($('#stage'), { wrapWords: true, preview: true });

// ---------- helpers ----------
const now = () => Date.now();
const curPos = () => posAt(tr, now(), stage.max);
const rate = () => pxPerSec(settings.speed, settings);

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

function send(msg) { if (ch) ch.postMessage(msg); }
const sendTransport = () => send({ type: 'tr', tr });
const sendSettings = () => send({ type: 'settings', settings });
const sendText = () => send({ type: 'text', text: script ? script.body : '' });
const sendFull = () => send({ type: 'full', version: VERSION, settings, text: script ? script.body : '', tr });

let saveSettingsT;
function saveSettings() {
  clearTimeout(saveSettingsT);
  saveSettingsT = setTimeout(() => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)), 300);
}

// Re-run a layout change while keeping the same relative place in the script.
function relayout(fn) {
  const oldMax = stage.max;
  const frac = oldMax > 0 ? curPos() / oldMax : 0;
  fn();
  const p = frac * stage.max;
  tr = { ...tr, pos0: p, t0: now(), limit: null, rate: voiceOn ? tr.rate : rate() };
  if (voiceOn) tr.playing = false;
  stage.render(p);
  sendTransport();
}

// ---------- transport ----------
function play() {
  if (!script || !script.body.trim()) { toast('Open a script first.'); return; }
  if (voiceOn) setVoice(false);
  let p = curPos();
  if (p >= stage.max - 1) p = 0;
  const t = now();
  tr = { playing: true, pos0: p, t0: t, rate: rate(), startAt: settings.countdown ? t + settings.countdown * 1000 : 0, limit: null };
  sendTransport();
  updatePlayBtn();
  updateAwake();
}

function pause() {
  if (voiceOn) setVoice(false);
  tr = { ...tr, playing: false, pos0: curPos(), t0: now(), startAt: 0, limit: null };
  sendTransport();
  updatePlayBtn();
  updateAwake();
}

const toggle = () => (tr.playing && !voiceOn ? pause() : play());

function seek(p) {
  p = clamp(p, 0, stage.max);
  const t = now();
  tr = { ...tr, pos0: p, t0: t, limit: null };
  if (voice) voice.ptr = wordIndexAt(p);
  stage.render(p);
  sendTransport();
}

function setSpeed(v) {
  v = clamp(Math.round(v * 2) / 2, 0.5, 20);
  settings.speed = v;
  saveSettings();
  if (tr.playing && !voiceOn) {
    tr = { ...tr, pos0: curPos(), t0: now(), rate: rate() };
    sendTransport();
  }
  $('#speedVal').textContent = v.toFixed(1);
  $('#speedRange').value = v;
}

const nudge = (lines) => seek(curPos() + lines * stage.lineH);
const page = (dir) => seek(curPos() + dir * stage.viewH * 0.75);
function toTop() { pause(); seek(0); }

function cueJump(dir) {
  const cues = $$('.pr-cue, .pr-brk', stage.textEl).map((el) => stage.posFor(el));
  const p = curPos();
  const target = dir > 0 ? cues.find((c) => c > p + 4) : cues.reverse().find((c) => c < p - 4);
  if (target == null) { toast(dir > 0 ? 'No more cues below.' : 'No cues above.'); return; }
  seek(target);
}

function updatePlayBtn() {
  const b = $('#playBtn'), playing = tr.playing && !voiceOn;
  b.querySelector('use').setAttribute('href', playing ? '#i-pause' : '#i-play');
  b.querySelector('span').textContent = playing ? 'Pause' : 'Play';
  b.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  b.classList.toggle('is-playing', playing);
}

function updateAwake() { keepAwake(tr.playing || clean || display.connected); }

// ---------- frame loop ----------
let lastUi = 0;
function frame() {
  const t = now();
  const p = posAt(tr, t, stage.max);
  stage.render(p);
  if (tr.playing && tr.startAt && t < tr.startAt) stage.setCountdown(Math.ceil((tr.startAt - t) / 1000));
  else stage.setCountdown(null);
  if (tr.playing && !voiceOn && stage.max > 0 && p >= stage.max && t > tr.startAt) {
    tr = { ...tr, playing: false, pos0: stage.max, t0: t, startAt: 0 };
    sendTransport(); updatePlayBtn(); updateAwake();
  }
  if (t - lastUi > 200) { lastUi = t; updateTimes(p); }
  requestAnimationFrame(frame);
}

let scrubbing = false;
function updateTimes(p) {
  const r = rate();
  $('#tElapsed').textContent = fmtTime(p / r);
  $('#tLeft').textContent = fmtTime((stage.max - p) / r) + ' left';
  if (!scrubbing) $('#scrub').value = stage.max > 0 ? Math.round((p / stage.max) * 1000) : 0;
}

// ---------- preview sizing ----------
function target() {
  if (display.connected) return { w: display.w, h: display.h };
  if (clean) return { w: window.innerWidth, h: window.innerHeight };
  return DEFAULT_SIZE;
}

function applyTarget() {
  const t = target();
  if (t.w !== stage.w || t.h !== stage.h) relayout(() => stage.setSize(t.w, t.h));
  fitPreview();
}

function fitPreview() {
  const wrap = $('#preview');
  const W = wrap.clientWidth, H = wrap.clientHeight;
  if (!W || !H) return;
  const k = Math.min(W / stage.w, H / stage.h);
  const x = (W - stage.w * k) / 2, y = (H - stage.h * k) / 2;
  stage.root.style.transform = `translate(${x}px,${y}px) scale(${k})`;
  stage.scale = k;
}

new ResizeObserver(() => { if (clean && !display.connected) applyTarget(); else fitPreview(); }).observe($('#preview'));

// Drag the preview to scroll by hand; tap it to play / pause.
(() => {
  const el = $('#preview');
  let start = null, moved = false, holdT = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    start = { y: e.clientY, p: curPos() }; moved = false;
    el.setPointerCapture(e.pointerId);
    if (clean) holdT = setTimeout(() => { start = null; exitClean(); }, 800);
  });
  el.addEventListener('pointermove', (e) => {
    if (!start) return;
    const dy = e.clientY - start.y;
    if (Math.abs(dy) > 6) { moved = true; clearTimeout(holdT); }
    if (moved) {
      const k = stage.scale || 1;
      const flip = clean && settings.mirrorV ? -1 : 1;
      seek(start.p - (dy * flip) / k);
    }
  });
  const end = () => {
    clearTimeout(holdT);
    if (start && !moved && clean) toggle();
    start = null;
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', () => { clearTimeout(holdT); start = null; });
  el.addEventListener('wheel', (e) => { e.preventDefault(); seek(curPos() + e.deltaY / (stage.scale || 1)); }, { passive: false });
})();

// ---------- clean prompt mode ----------
function enterClean() {
  clean = true;
  document.body.classList.add('clean');
  stage.root.classList.remove('pr-preview'); // clean mode is the real output: no shading
  stage.setMirror(true);
  const de = document.documentElement;
  const req = de.requestFullscreen || de.webkitRequestFullscreen;
  if (req) { try { const r = req.call(de); if (r && r.catch) r.catch(() => {}); } catch (e) { /* not allowed here */ } }
  const hint = $('#cleanHint');
  hint.classList.add('show');
  setTimeout(() => hint.classList.remove('show'), 3000);
  applyTarget();
  updateAwake();
}

function exitClean() {
  if (!clean) return;
  clean = false;
  document.body.classList.remove('clean');
  stage.root.classList.add('pr-preview');
  stage.setMirror(false);
  const fe = document.fullscreenElement || document.webkitFullscreenElement;
  const exit = document.exitFullscreen || document.webkitExitFullscreen;
  if (fe && exit) { try { const r = exit.call(document); if (r && r.catch) r.catch(() => {}); } catch (e) { /* ignore */ } }
  applyTarget();
  updateAwake();
}
const onFsChange = () => { if (clean && !(document.fullscreenElement || document.webkitFullscreenElement) && document.body.dataset.fsSeen) exitClean(); document.body.dataset.fsSeen = (document.fullscreenElement || document.webkitFullscreenElement) ? '1' : ''; };
document.addEventListener('fullscreenchange', onFsChange);
document.addEventListener('webkitfullscreenchange', onFsChange);

// ---------- display window ----------
const isIPad = () => /iPad/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

async function openDisplay() {
  // Already open and linked: don't re-open it, which on iPad can pull the window off the monitor.
  if (display.connected) { toast(`The display window is already connected (${display.w}×${display.h}).`); return; }
  let features = 'popup=yes,width=1280,height=720';
  if ('getScreenDetails' in window) {
    try {
      const sd = await window.getScreenDetails();
      const other = sd.screens.find((s) => s !== sd.currentScreen);
      if (other) features = `popup=yes,left=${other.availLeft},top=${other.availTop},width=${other.availWidth},height=${other.availHeight}`;
    } catch (e) { /* permission denied: open normally */ }
  }
  const w = window.open('display.html', 'rtb-prompter-display', features);
  if (!w) toast('The browser blocked the new window. Allow pop-ups for this site and try again.', 4500);
  else if (isIPad()) toast('Display window opened in a new tab. Move it to the monitor once and leave it open: it reconnects on its own next time.', 7000);
  else toast('Display window opened. Move it to the monitor.');
}

function setDisplay(connected, w, h) {
  const was = display.connected;
  display.connected = connected;
  if (connected) { display.w = w; display.h = h; display.lastSeen = now(); }
  const pill = $('#displayPill');
  pill.classList.toggle('on', connected);
  pill.querySelector('span').textContent = connected ? `Display connected · ${w}×${h}` : 'No display window';
  $('#outputStatus').innerHTML = connected
    ? `<b>Display window connected</b> at ${w}×${h}. The preview here matches it line for line.`
    : 'No display window is open. The preview shows a 1920×1080 screen.';
  applyTarget();
  updateAwake();
  if (connected && !was) toast('Display window connected.');
  if (!connected && was) toast('Display window closed.');
}

if (ch) {
  ch.onmessage = (e) => {
    const m = e.data || {};
    if (m.type === 'hello' || m.type === 'size') { setDisplay(true, m.w, m.h); sendFull(); }
    else if (m.type === 'ping') {
      if (!display.connected || m.w !== display.w || m.h !== display.h) { setDisplay(true, m.w, m.h); sendFull(); }
      display.lastSeen = now();
    } else if (m.type === 'bye') setDisplay(false);
    else if (m.type === 'key') handleKey(m.key);
  };
  setInterval(() => {
    send({ type: 'op-ping' });
    if (display.connected && now() - display.lastSeen > 4500) setDisplay(false);
  }, 1500);
  window.addEventListener('pagehide', () => send({ type: 'op-bye' }));
}

// ---------- keyboard / clicker ----------
function handleKey(key) {
  switch (key) {
    case ' ': case 'Spacebar': case 'b': case 'B': case '.': case 'k': case 'K': toggle(); return true;
    case 'ArrowRight': case 'PageDown': case '+': case '=': setSpeed(settings.speed + 0.5); return true;
    case 'ArrowLeft': case 'PageUp': case '-': case '_': setSpeed(settings.speed - 0.5); return true;
    case 'ArrowDown': nudge(1); return true;
    case 'ArrowUp': nudge(-1); return true;
    case ']': cueJump(1); return true;
    case '[': cueJump(-1); return true;
    case 'Home': toTop(); return true;
    case 'End': seek(stage.max); return true;
    case 'Escape': if (clean) { exitClean(); return true; } return false;
    default: return false;
  }
}

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  const typing = t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !['range', 'checkbox', 'color', 'file'].includes(t.type)) || t.tagName === 'SELECT' || t.isContentEditable);
  if (typing && e.key !== 'Escape') return;
  if (t && t.tagName === 'INPUT' && t.type === 'range' && e.key.startsWith('Arrow')) return;
  if (handleKey(e.key)) e.preventDefault();
});

// ---------- scripts ----------
function setScriptOnStage() {
  stage.setText(script ? script.body : '');
  words = $$('.w', stage.textEl).map((el) => norm(el.textContent));
  renderLegend();
  stage.setMessage(script && script.body.trim() ? '' : (script ? 'This script is empty. Add text on the Edit tab.' : 'Open a script from the Scripts tab, or import one.'));
}

async function refreshList() {
  scripts = await store.list();
  const ul = $('#scriptList');
  ul.innerHTML = '';
  $('#listEmpty').hidden = scripts.length > 0;
  for (const s of scripts) {
    const li = document.createElement('li');
    li.className = 'script' + (script && s.id === script.id ? ' current' : '');
    const wc = countWords(s.body);
    const date = new Date(s.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    li.innerHTML = `
      <button class="open" data-id="${s.id}">
        <span class="title"></span>
        <span class="meta">${wc} words · ~${fmtTime(readMinutes(wc) * 60)} · edited ${date}</span>
      </button>
      <button class="icon-btn sm" data-edit="${s.id}" aria-label="Edit"><svg class="ic"><use href="#i-edit"/></svg></button>`;
    li.querySelector('.title').textContent = s.title || 'Untitled script';
    ul.appendChild(li);
  }
}

async function openScript(id, { edit = false } = {}) {
  const s = await store.get(id);
  if (!s) return;
  if (voiceOn) setVoice(false);
  s.lastOpenedAt = now();
  await store.put(s);
  script = s;
  localStorage.setItem(CURRENT_KEY, s.id);
  tr = { playing: false, pos0: 0, t0: now(), rate: rate(), startAt: 0, limit: null };
  setScriptOnStage();
  stage.render(0);
  sendText(); sendTransport(); updatePlayBtn(); updateAwake();
  fillEditor();
  updateTitle();
  await refreshList();
  if (edit) showTab('edit');
}

function updateTitle() {
  $('#nowTitle').textContent = script ? script.title || 'Untitled script' : 'No script loaded';
}

async function newScript() {
  const s = store.makeScript();
  await store.put(s);
  await openScript(s.id, { edit: true });
  $('#titleInput').select();
  $('#titleInput').focus();
}

async function deleteCurrent() {
  if (!script) return;
  if (!confirm(`Delete “${script.title || 'Untitled script'}”? This can't be undone.`)) return;
  await store.remove(script.id);
  script = null;
  localStorage.removeItem(CURRENT_KEY);
  pause();
  setScriptOnStage();
  sendText();
  fillEditor(); updateTitle();
  await refreshList();
  showTab('scripts');
  toast('Script deleted.');
}

async function doImport(files) {
  if (!files || !files.length) return;
  const { ok, errors } = await importFiles(Array.from(files));
  let last = null;
  for (const r of ok) { const s = store.makeScript(r); await store.put(s); last = s; }
  if (last) await openScript(last.id);
  else await refreshList();
  const msg = ok.length ? (ok.length === 1 ? `Imported “${ok[0].title}”.` : `Imported ${ok.length} scripts.`) : '';
  if (errors.length) toast([msg, ...errors].filter(Boolean).join(' '), 6500);
  else if (msg) toast(msg);
}

// ---------- editor ----------
function fillEditor() {
  $('#editEmpty').hidden = !!script;
  $('#editor').hidden = !script;
  if (!script) return;
  $('#titleInput').value = script.title;
  $('#bodyInput').value = script.body;
  updateEditMeta();
  $('#saveState').textContent = '';
}

function updateEditMeta() {
  const wc = countWords($('#bodyInput').value);
  $('#wordCount').textContent = `${wc} word${wc === 1 ? '' : 's'}`;
  $('#readTime').textContent = `~${fmtTime(readMinutes(wc) * 60)} at 150 wpm`;
}

let editT;
function onEdit() {
  if (!script) return;
  script.title = $('#titleInput').value;
  script.body = $('#bodyInput').value;
  updateEditMeta(); updateTitle();
  $('#saveState').textContent = 'Saving…';
  clearTimeout(editT);
  editT = setTimeout(async () => {
    script.updatedAt = now();
    await store.put(script);
    $('#saveState').textContent = 'Saved';
    relayout(() => setScriptOnStage());
    sendText();
    refreshList();
  }, 450);
}

function insertCue(label) {
  if (label === '') {
    label = prompt('Cue text (short, e.g. SMILE):', '');
    if (!label) return;
  }
  label = label.replace(/[\[\]\n]/g, '').trim().toUpperCase().slice(0, 40);
  const ta = $('#bodyInput');
  const a = ta.selectionStart, b = ta.selectionEnd, v = ta.value;
  const before = v.slice(0, a), after = v.slice(b);
  const pre = before && !/\s$/.test(before) ? ' ' : '';
  const post = after && !/^\s/.test(after) ? ' ' : '';
  const ins = `${pre}[${label}]${post}`;
  ta.value = before + ins + after;
  ta.focus();
  ta.selectionStart = ta.selectionEnd = a + ins.length;
  onEdit();
}

// ---------- style ----------
// WCAG contrast label for a speaker color on the current background.
function ratioLabel(color) {
  const r = contrast(color, settings.bgColor);
  const grade = r >= 7 ? 'AAA' : r >= 4.5 ? 'AA' : 'too low';
  return { text: `${r.toFixed(1)}:1 · ${grade}`, low: r < 4.5 };
}

function renderLegend() {
  const el = $('#speakerLegend');
  if (!el) return;
  const sp = stage.speakers || [];
  el.style.setProperty('--legend-bg', settings.bgColor);
  const mode = paletteMode(settings.bgColor);
  const ov = settings.speakerOverrides[mode];
  $('#speakerMode').textContent = mode === 'light' ? 'light backgrounds' : 'dark backgrounds';
  if (!sp.length) { el.innerHTML = '<span class="hint">No speakers found in this script.</span>'; return; }
  el.innerHTML = sp.map((x, i) => `
    <div class="spk-row" data-i="${i}">
      <span class="spk-chip"></span>
      <input type="color" aria-label="Color for ${x.name.replace(/"/g, '')}">
      <span class="spk-ratio"></span>
      <button class="link-btn spk-reset" type="button">Default</button>
    </div>`).join('');
  $$('.spk-row', el).forEach((row) => {
    const i = Number(row.dataset.i), key = sp[i].key;
    const chip = $('.spk-chip', row), input = $('input', row), ratio = $('.spk-ratio', row), reset = $('.spk-reset', row);
    chip.textContent = sp[i].name;
    const paint = () => {
      const c = stage.speakerColor(i);
      chip.style.setProperty('--c', c);
      input.value = c.toLowerCase();
      const r = ratioLabel(c);
      ratio.textContent = r.text;
      ratio.classList.toggle('low', r.low);
      reset.hidden = !ov[key];
    };
    paint();
    // Update in place (no re-render) so the color picker stays open while dragging.
    input.addEventListener('input', () => {
      ov[key] = input.value;
      stage.applySpeakerColors();
      sendSettings(); saveSettings();
      paint();
    });
    reset.addEventListener('click', () => {
      delete ov[key];
      stage.applySpeakerColors();
      sendSettings(); saveSettings();
      paint();
    });
  });
}

function fillStyle() {
  for (const el of $$('[data-set]')) {
    const k = el.dataset.set;
    if (el.type === 'checkbox') el.checked = !!settings[k];
    else el.value = settings[k];
  }
  for (const seg of $$('[data-seg]')) {
    const k = seg.dataset.seg;
    for (const b of $$('button', seg)) b.setAttribute('aria-pressed', String(String(settings[k]) === b.dataset.v));
  }
  // Stop line slider: stopPos is stored from the top; from the bottom it shows the covered part.
  const fromBottom = settings.stopFrom !== 'top';
  const sp = $('#s-stopPos');
  sp.min = fromBottom ? 0 : 30; sp.max = fromBottom ? 70 : 100;
  sp.value = fromBottom ? 100 - settings.stopPos : settings.stopPos;
  $('#stopPosLabel').textContent = fromBottom ? 'Stop line from bottom' : 'Stop line from top';
  $('#stopPosOut').textContent = `${sp.value}%`;
  for (const o of $$('[data-out]')) {
    const k = o.dataset.out, v = settings[k];
    o.textContent = k === 'fontSize' ? `${v}px` : k === 'lineHeight' ? Number(v).toFixed(2) : k === 'paraSpace' ? `${Number(v).toFixed(1)} lines` : k === 'letterSpacing' ? `${Number(v).toFixed(2)}em` : `${v}%`;
  }
}

function applySettings() {
  relayout(() => stage.setSettings(settings));
  stage.setMirror(clean);
  sendSettings();
  saveSettings();
  fillStyle();
  renderLegend();
}

function bindStyle() {
  const sel = $('#s-fontFamily');
  sel.innerHTML = Object.keys(FONTS).map((f) => `<option value="${f}">${f}</option>`).join('');
  for (const el of $$('[data-set]')) {
    const k = el.dataset.set;
    el.addEventListener('input', () => {
      settings[k] = el.type === 'checkbox' ? el.checked : el.hasAttribute('data-num') ? Number(el.value) : el.value;
      if (k === 'textWidth') delete settings.widthBeforeHug; // a width chosen by hand stays
      applySettings();
    });
  }
  $('#s-stopPos').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    settings.stopPos = settings.stopFrom === 'top' ? v : 100 - v;
    applySettings();
  });
  for (const seg of $$('[data-seg]')) {
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      settings[seg.dataset.seg] = seg.hasAttribute('data-num') ? Number(b.dataset.v) : b.dataset.v;
      // A full-width column can't move to one side, so narrow it the first time.
      if (seg.dataset.seg === 'textPos' && b.dataset.v !== 'center' && settings.textWidth > 70) {
        settings.widthBeforeHug = settings.textWidth;
        settings.textWidth = 60;
        toast('Text width set to 60% so the text can sit to one side. Adjust it under Text width.', 4500);
      }
      // Going back to center undoes that automatic narrowing.
      if (seg.dataset.seg === 'textPos' && b.dataset.v === 'center' && settings.widthBeforeHug) {
        settings.textWidth = settings.widthBeforeHug;
      }
      if (seg.dataset.seg === 'textPos' && b.dataset.v === 'center') delete settings.widthBeforeHug;
      applySettings();
    });
  }
  $('#presets').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const [fg, bg, cue] = b.dataset.preset.split(',');
    settings.textColor = fg; settings.bgColor = bg;
    if (cue) settings.cueColor = cue; // cue colors chosen for 7:1 contrast on that background
    applySettings();
  });
  $('#resetStyleBtn').addEventListener('click', () => {
    settings = { ...DEFAULTS, speed: settings.speed, speakerOverrides: cleanOverrides(null) };
    applySettings();
    toast('Style reset to defaults.');
  });
}

// ---------- voice-follow ----------
function wordIndexAt(p) {
  const els = $$('.w', stage.textEl);
  for (let i = 0; i < els.length; i++) if (stage.posFor(els[i]) >= p - 2) return i;
  return Math.max(0, els.length - 1);
}

function setVoiceStatus(text, isErr) {
  const el = $('#voiceStatus');
  el.hidden = !text;
  el.textContent = text ? `Voice-follow (beta): ${text}` : '';
  el.classList.toggle('err', !!isErr);
  if (isErr && voiceOn) setVoice(false, true);
}

function setVoice(on, keepStatus) {
  if (on) {
    if (!voiceSupported()) { toast('Voice-follow is not available in this browser.'); return; }
    if (!script || !script.body.trim()) { toast('Open a script first.'); return; }
    const p = curPos();
    voiceOn = true;
    tr = { playing: false, pos0: p, t0: now(), rate: 0, startAt: 0, limit: null };
    sendTransport();
    voice = voice || new VoiceFollower({
      words: () => words,
      onStatus: setVoiceStatus,
      onWord: (i) => {
        const el = stage.textEl.querySelector(`[data-w="${i}"]`);
        if (!el) return;
        const target = clamp(stage.posFor(el), 0, stage.max);
        const p0 = curPos();
        if (target <= p0 + 1) return; // only move forward
        tr = { playing: true, pos0: p0, t0: now(), startAt: 0, rate: Math.max(60, (target - p0) / 0.6), limit: target };
        sendTransport();
      },
    });
    voice.start(wordIndexAt(p));
  } else {
    voiceOn = false;
    if (voice) voice.stop();
    tr = { ...tr, playing: false, pos0: curPos(), t0: now(), startAt: 0, limit: null };
    sendTransport();
    if (!keepStatus) setVoiceStatus('');
  }
  const b = $('#voiceBtn');
  b.setAttribute('aria-pressed', String(voiceOn));
  b.classList.toggle('active', voiceOn);
  updatePlayBtn(); updateAwake();
}

// ---------- backup ----------
async function exportAll() {
  const all = await store.list();
  const blob = new Blob([JSON.stringify({ app: 'rtb-teleprompter', version: 1, exportedAt: new Date().toISOString(), scripts: all }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `rtb-teleprompter-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`Backed up ${all.length} script${all.length === 1 ? '' : 's'}.`);
}

async function restore(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'rtb-teleprompter' || !Array.isArray(data.scripts)) throw new Error();
    let n = 0;
    for (const s of data.scripts) {
      if (!s || !s.id || typeof s.body !== 'string') continue;
      const existing = await store.get(s.id);
      if (!existing || (existing.updatedAt || 0) < (s.updatedAt || 0)) { await store.put({ folderId: null, tags: [], ...s }); n++; }
    }
    await refreshList();
    toast(`Restored ${n} script${n === 1 ? '' : 's'}.`);
  } catch (e) {
    toast('That file is not a teleprompter backup.');
  }
}

// ---------- tabs ----------
function showTab(name) {
  for (const t of $$('.tab')) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  for (const p of $$('.pane')) p.hidden = p.dataset.pane !== name;
}

// ---------- wiring ----------
function bind() {
  $$('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
  $('#playBtn').addEventListener('click', toggle);
  $('#topBtn').addEventListener('click', toTop);
  $('#pgUpBtn').addEventListener('click', () => page(-1));
  $('#pgDnBtn').addEventListener('click', () => page(1));
  $('#cuePrevBtn').addEventListener('click', () => cueJump(-1));
  $('#cueNextBtn').addEventListener('click', () => cueJump(1));
  $('#slowerBtn').addEventListener('click', () => setSpeed(settings.speed - 0.5));
  $('#fasterBtn').addEventListener('click', () => setSpeed(settings.speed + 0.5));
  $('#speedRange').addEventListener('input', (e) => setSpeed(Number(e.target.value)));
  $('#voiceBtn').addEventListener('click', () => setVoice(!voiceOn));
  const scrub = $('#scrub');
  scrub.addEventListener('pointerdown', () => { scrubbing = true; });
  scrub.addEventListener('input', () => seek((scrub.value / 1000) * stage.max));
  const endScrub = () => { scrubbing = false; };
  scrub.addEventListener('pointerup', endScrub);
  scrub.addEventListener('change', endScrub);

  ['#openDisplayBtn', '#openDisplayBtn2'].forEach((s) => $(s).addEventListener('click', openDisplay));
  ['#cleanBtn', '#cleanBtn2'].forEach((s) => $(s).addEventListener('click', enterClean));
  $('#lockBtn').addEventListener('click', () => { if (confirm('Lock the teleprompter on this device? You will need the password again.')) lock(); });

  $('#newBtn').addEventListener('click', newScript);
  const imp = $('#importInput');
  imp.accept = ACCEPT;
  imp.addEventListener('change', async () => { await doImport(imp.files); imp.value = ''; });
  const drop = $('#dropZone'), panel = $('.panel');
  panel.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  panel.addEventListener('dragleave', (e) => { if (!panel.contains(e.relatedTarget)) drop.classList.remove('over'); });
  panel.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); doImport(e.dataTransfer.files); });

  $('#scriptList').addEventListener('click', (e) => {
    const open = e.target.closest('[data-id]'), edit = e.target.closest('[data-edit]');
    if (edit) openScript(edit.dataset.edit, { edit: true });
    else if (open) openScript(open.dataset.id);
  });
  $('#titleInput').addEventListener('input', onEdit);
  $('#bodyInput').addEventListener('input', onEdit);
  $$('[data-cue]').forEach((b) => b.addEventListener('click', () => insertCue(b.dataset.cue)));
  $('#deleteBtn').addEventListener('click', deleteCurrent);
  $('#exportBtn').addEventListener('click', exportAll);
  const rest = $('#restoreInput');
  rest.addEventListener('change', async () => { if (rest.files[0]) await restore(rest.files[0]); rest.value = ''; });

  bindStyle();
  window.addEventListener('resize', () => { if (clean) applyTarget(); });
}

async function init() {
  await ensureUnlocked();
  $('#app').hidden = false;
  bind();
  stage.setSettings(settings);
  setSpeed(settings.speed);
  fillStyle();
  if (!voiceSupported()) { $('#voiceBtn').disabled = true; $('#voiceBtn').title = 'Voice-follow is not available in this browser'; }
  setDisplay(false);
  const cur = localStorage.getItem(CURRENT_KEY);
  if (cur && await store.get(cur)) await openScript(cur);
  else { setScriptOnStage(); fillEditor(); await refreshList(); }
  if (!ch) toast('This browser cannot link a display window. Use clean prompt mode.', 5000);
  sendFull();
  store.persist();
  fitPreview();
  requestAnimationFrame(frame);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

init();
