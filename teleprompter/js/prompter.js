// Shared prompter engine: used by the operator app (index.html) and the display window (display.html).
// Both windows render the same text at the same pixel size, so a scroll position in pixels means
// the same line in both. Timing uses Date.now(), which both windows on one device share.

export const CHANNEL = 'rtb-teleprompter';
// Bump with each release (with the cache name in sw.js). An open display window on an older version reloads itself.
export const VERSION = '12';

export const DEFAULTS = {
  fontFamily: 'Roboto',
  fontSize: 72,          // px at the display's size
  lineHeight: 1.45,
  paraSpace: 0.4,        // space between paragraphs, in lines of text
  lineParas: false,      // treat every line break as a new paragraph
  fontWeight: 500,
  uppercase: false,
  align: 'left',
  letterSpacing: 0,      // em
  textColor: '#ffffff',
  bgColor: '#000000',
  cueColor: '#e37d3d',
  marginX: 10,           // % of width: gap between the text and the screen edge
  textPos: 'center',     // where the text column sits: left, center or right
  textWidth: 80,         // % of width the text column may use
  stopOn: false,         // stop line: text ends here, as if it were the bottom of the screen
  stopPos: 75,           // % from the top (always stored this way)
  topOn: false,          // top stop line: nothing is drawn above it
  topPos: 20,            // % of the screen covered at the top
  leftOn: false,         // side stop lines: nothing is drawn beyond them
  leftPos: 20,           // % of the screen width covered at the left
  rightOn: false,
  rightPos: 20,          // % of the screen width covered at the right

  stopShow: false,       // also draw the stop line on the display (always shown in the preview)
  markerOn: true,
  markerPos: 30,         // % from the top
  markerColor: '#da291c',
  mirrorH: false,
  mirrorV: false,
  countdown: 3,          // seconds, 0 = off
  speed: 5,
  speakerColors: true,   // color each speaker's lines ("Frank:" starts a new speaker)
  // Colors picked by hand, by speaker name. Kept separately for dark and light backgrounds,
  // since a color that reads well on black usually fails on white.
  speakerOverrides: { dark: {}, light: {} },
};

// Speaker colors. Hues follow the Okabe-Ito colorblind-safe palette, adjusted so every color
// meets WCAG AAA (7:1 or better) on its background: DARK on black, LIGHT on white.
// Neighbors in each list also differ in lightness, not hue alone.
export const SPEAKER_DARK = ['#F0E442', '#56B4E9', '#5FE0B5', '#E69F00', '#F2A1CB', '#B9A7FF'];
export const SPEAKER_LIGHT = ['#004F87', '#8A4500', '#005C43', '#8E2A6B', '#A3001B', '#4B3A99'];

function hexLum(hex) {
  const h = String(hex).replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const la = hexLum(a), lb = hexLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
// The palette for a background. Any color under 4.5:1 on a custom background falls back to the text color.
export const paletteMode = (bg) => (hexLum(bg) > 0.18 ? 'light' : 'dark');
export function speakerPalette(bg, fg) {
  const pal = paletteMode(bg) === 'light' ? SPEAKER_LIGHT : SPEAKER_DARK;
  return pal.map((c) => (contrast(c, bg) >= 4.5 ? c : fg));
}

// "Frank:", "FRANK:", "Dr. Smith:", "Host 2:" at the start of a line starts a new speaker.
const SPEAKER_RE = /^\s*([A-Z][A-Za-z.'\u2019-]*(?: [A-Z][A-Za-z.'\u2019-]*){0,2}(?: \d{1,2})?)\s*:(?!\/\/)\s*(.*)$/;
const NOT_SPEAKERS = new Set(['note', 'notes', 'tip', 'example', 'step', 'cue', 'warning', 'disclaimer', 'ps', 're', 'subject', 'title', 'scene', 'shot', 'vo', 'v.o.', 'sfx', 'music']);
export function parseSpeaker(line) {
  const m = SPEAKER_RE.exec(line);
  if (!m || m[1].length > 28) return null;
  const name = m[1].trim();
  if (NOT_SPEAKERS.has(name.toLowerCase())) return null;
  return { name, rest: m[2] };
}

export const FONTS = {
  Roboto: "'Roboto', Arial, sans-serif",
  Oswald: "'Oswald', 'Arial Narrow', sans-serif",
  Arial: 'Arial, Helvetica, sans-serif',
  Helvetica: "'Helvetica Neue', Helvetica, Arial, sans-serif",
  Verdana: 'Verdana, Geneva, sans-serif',
  Georgia: 'Georgia, serif',
  System: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  Courier: "'Courier New', Courier, monospace",
};

// [ANY SHORT TEXT] in square brackets is a cue mark, e.g. [PAUSE] or [B-ROLL].
export const CUE_RE = /\[([^\[\]\n]{1,40})\]/g;

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function normalizeText(t) {
  return String(t || '')
    .replace(/\r\n?/g, '\n')
    .replace(/ /g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Break points and time markers are not spoken and never take a speaker's color.
// Time: 0:30, 01:15, 1:02:03, ranges like 0:30-1:00.
const T = String.raw`\d{1,2}:\d{2}(?::\d{2})?(?:\s*[-\u2013\u2014]\s*\d{1,2}:\d{2}(?::\d{2})?)?`;
const TIME_ONLY_RE = new RegExp(`^\\(?\\s*${T}\\s*\\)?$`);
const PAREN_TIME_RE = new RegExp(`\\(\\s*${T}\\s*\\)`, 'g');
// A time or [cue] at the very start of a line, before any speaker name: "[0:30] Frank: ..." or "0:30 - Frank: ...".
const LEAD_RE = new RegExp(`^\\s*(?:(?:\\[[^\\[\\]\\n]{1,40}\\]|\\(?\\s*${T}\\s*\\)?)\\s*[-\u2013\u2014:]?\\s*)+`);
const BREAK_WORDS = 'break|intermission|commercial|scene|segment|section|part|chapter|act|long[ -]?form|short|intro|outro|end|transition|time ?stamp';
// A whole line like "BREAK", "Short 1", "SECTION 2: Why it matters", "---", or "(B-roll here)".
// After the word and an optional number, any separator may follow: "BREAK 2 \u00b7 0:15 \u00b7 THANK YOU", "Short 1 | Intro", "Part 2 (0:45)".
const BREAK_HEAD_RE = new RegExp(`^(?:${BREAK_WORDS})\\b`, 'i');
const BREAK_SEP_RE = new RegExp(`^(?:${BREAK_WORDS})\\b\\s*(?:\\d+|[IVX]+)?\\s*(?:[^\\w\\s].*)?$`, 'i');
// An all-caps line that starts with one of the words is a marker too: "BREAK TWO THANK YOU".
const BREAK_LINE_RE = { test: (t) => BREAK_SEP_RE.test(t) || (BREAK_HEAD_RE.test(t) && !/[a-z]/.test(t)) };
const DIVIDER_RE = /^[-\u2013\u2014=*_#~\u2022\u00b7 ]{3,}$/;
export function isMarkerLine(line) {
  const t = line.trim();
  if (!t || t.length > 60) return false;
  return DIVIDER_RE.test(t) || TIME_ONLY_RE.test(t) || BREAK_LINE_RE.test(t) || /^\([^()]*\)$/.test(t)
    || /^\[[^\[\]]{1,40}\]$/.test(t) && isMarkerCue(t.slice(1, -1));
}
// A [cue] that is a time or break point is drawn in the text color rather than the cue color.
function isMarkerCue(cue) { return TIME_ONLY_RE.test(cue.trim()) || BREAK_LINE_RE.test(cue.trim()); }

export function countWords(text) {
  const t = normalizeText(text).split('\n').filter((l) => !isMarkerLine(l)).join('\n')
    .replace(CUE_RE, ' ').replace(PAREN_TIME_RE, ' ').trim();
  return t ? t.split(/\s+/).length : 0;
}

export function readMinutes(words, wpm = 150) {
  return words / wpm;
}

export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  sec = Math.round(sec);
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function scriptToHtml(text, wrapWords, speakers = []) {
  let wi = 0;
  const words = (str) => {
    if (!wrapWords) return esc(str);
    return str.split(/(\s+)/).map((tok) => (tok.trim() ? `<span class="w" data-w="${wi++}">${esc(tok)}</span>` : esc(tok))).join('');
  };
  // Plain text with any "(0:30)" time markers kept out of the speaker color.
  const withTimes = (str) => {
    let out = '', last = 0;
    str.replace(PAREN_TIME_RE, (m, idx) => {
      out += words(str.slice(last, idx)) + `<span class="pr-mark">${esc(m)}</span>`;
      last = idx + m.length;
      return m;
    });
    return out + words(str.slice(last));
  };
  const cueSpan = (cue) => `<span class="pr-cue${isMarkerCue(cue) ? ' pr-mark' : ''}">${esc(cue.trim())}</span>`;
  const withCues = (line) => {
    let out = '', last = 0;
    line.replace(CUE_RE, (m, cue, idx) => {
      out += withTimes(line.slice(last, idx)) + cueSpan(cue);
      last = idx + m.length;
      return m;
    });
    return out + withTimes(line.slice(last));
  };
  // A leading time or cue, drawn as its own marks, never in a speaker's color.
  const mark = (s) => (s.trim() ? `<span class="pr-mark">${esc(s)}</span>` : esc(s));
  const lead = (str) => {
    let out = '', last = 0;
    str.replace(CUE_RE, (m, cue, idx) => {
      out += mark(str.slice(last, idx)) + cueSpan(cue);
      last = idx + m.length;
      return m;
    });
    return out + mark(str.slice(last));
  };
  const body = normalizeText(text);
  if (!body) return '';
  let cur = -1; // current speaker index, carried across paragraphs until the next name
  return body.split(/\n{2,}/).map((p) => {
    const lines = p.split('\n').map((line) => {
      // A whole break or time line: text color, and the current speaker carries on after it.
      if (isMarkerLine(line)) {
        const t = line.trim();
        return t.search(CUE_RE) >= 0 ? withCues(t) : `<span class="pr-mark pr-brk">${esc(t)}</span>`;
      }
      // "[0:30] Frank: ..." or "0:30 Welcome back": the time stays out of the speaker color.
      let pre = '';
      const lm = LEAD_RE.exec(line);
      if (lm && (parseSpeaker(line.slice(lm[0].length)) || !/^\s*\[/.test(lm[0]))) {
        pre = lead(lm[0]);
        line = line.slice(lm[0].length);
      }
      const sp = parseSpeaker(line);
      let label = '';
      if (sp) {
        const key = sp.name.toLowerCase().replace(/\s+/g, ' ');
        let i = speakers.findIndex((x) => x.key === key);
        if (i < 0) { i = speakers.length; speakers.push({ key, name: sp.name }); }
        cur = i;
        label = `<span class="pr-name" style="--sp:var(--s${i})">${esc(sp.name)}</span>`;
        line = sp.rest;
      }
      const inner = withCues(line);
      return pre + label + (cur >= 0 && inner ? `<span class="sp" style="--sp:var(--s${cur})">${inner}</span>` : inner);
    });
    return `<p>${lines.map((l) => `<span class="ln">${l}</span>`).join('<br>')}</p>`;
  }).join('');
}

// Position in px for a transport state at time `now`.
// tr = { playing, pos0, t0, rate (px/s), startAt (countdown end, ms), limit (px or null) }
export function posAt(tr, now, max) {
  let p = tr.pos0 || 0;
  if (tr.playing) {
    const start = Math.max(tr.t0 || 0, tr.startAt || 0);
    const dt = Math.max(0, now - start) / 1000;
    p += (tr.rate || 0) * dt;
    if (tr.limit != null) p = Math.min(p, tr.limit);
  }
  return Math.max(0, Math.min(p, max));
}

// Scroll rate in px/s. Speed 5 is roughly 150 words a minute at the default size.
export function pxPerSec(speed, s) {
  return speed * s.fontSize * s.lineHeight / 12;
}

export class Stage {
  constructor(root, { wrapWords = false, preview = false } = {}) {
    this.root = root;
    this.wrapWords = wrapWords;
    root.classList.add('pr-stage');
    root.classList.toggle('pr-preview', preview);
    root.innerHTML =
      '<div class="pr-flip">' +
      '<div class="pr-view"><div class="pr-scroll"><div class="pr-text"></div></div></div>' +
      '<div class="pr-below" aria-hidden="true"></div>' +
      '<div class="pr-above" aria-hidden="true"></div>' +
      '<div class="pr-stop" aria-hidden="true"><span>Stop line</span></div>' +
      '<div class="pr-stop pr-stop-top" aria-hidden="true"><span>Top stop line</span></div>' +
      '<div class="pr-side pr-side-l" aria-hidden="true"><span>Left</span></div>' +
      '<div class="pr-side pr-side-r" aria-hidden="true"><span>Right</span></div>' +
      '<div class="pr-marker" aria-hidden="true"><b></b><i class="l"></i><i class="r"></i></div>' +
      '<div class="pr-countdown" hidden><span></span></div>' +
      '<div class="pr-msg" hidden></div>' +
      '</div>';
    this.flip = root.querySelector('.pr-flip');
    this.scroll = root.querySelector('.pr-scroll');
    this.view = root.querySelector('.pr-view');
    this.below = root.querySelector('.pr-below');
    this.stopEl = root.querySelector('.pr-stop');
    this.above = root.querySelector('.pr-above');
    this.topEl = root.querySelector('.pr-stop-top');
    this.sideL = root.querySelector('.pr-side-l');
    this.sideR = root.querySelector('.pr-side-r');
    this.textEl = root.querySelector('.pr-text');
    this.marker = root.querySelector('.pr-marker');
    this.cdEl = root.querySelector('.pr-countdown');
    this.msgEl = root.querySelector('.pr-msg');
    this.w = 1920; this.h = 1080;
    this.s = { ...DEFAULTS };
    this.text = '';
    this.speakers = [];
    this.max = 0;
    this.pos = -1;
    this.mirrored = false;
    this.applySize();
    this.applySettings();
    if (document.fonts) document.fonts.ready.then(() => this.layout());
  }

  setSize(w, h) {
    w = Math.round(w); h = Math.round(h);
    if (w === this.w && h === this.h) return false;
    this.w = w; this.h = h;
    this.applySize();
    this.layout();
    return true;
  }

  applySize() {
    this.root.style.width = this.w + 'px';
    this.root.style.height = this.h + 'px';
  }

  setSettings(s) {
    this.s = { ...DEFAULTS, ...s };
    this.applySettings();
    this.layout();
  }

  applySettings() {
    const s = this.s, st = this.root.style;
    st.setProperty('--pr-bg', s.bgColor);
    st.setProperty('--pr-fg', s.textColor);
    st.setProperty('--pr-cue', s.cueColor);
    st.setProperty('--pr-marker', s.markerColor);
    st.setProperty('--pr-font', FONTS[s.fontFamily] || FONTS.Roboto);
    st.setProperty('--pr-size', s.fontSize + 'px');
    st.setProperty('--pr-lh', String(s.lineHeight));
    st.setProperty('--pr-para', String(s.paraSpace));
    this.root.classList.toggle('pr-line-paras', !!s.lineParas);
    st.setProperty('--pr-weight', String(s.fontWeight));
    st.setProperty('--pr-ls', s.letterSpacing + 'em');
    st.setProperty('--pr-align', s.align);
    st.setProperty('--pr-case', s.uppercase ? 'uppercase' : 'none');
    // Column placement. Center keeps equal side gaps; left or right hugs that edge
    // (with the edge margin as the gap) and leaves the rest of the screen empty.
    const free = Math.max(0, 100 - s.textWidth);
    let pl, pr;
    if (s.textPos === 'left') { pl = s.marginX; pr = Math.max(s.marginX, free - s.marginX); }
    else if (s.textPos === 'right') { pr = s.marginX; pl = Math.max(s.marginX, free - s.marginX); }
    else { pl = pr = Math.max(s.marginX, free / 2); }
    st.setProperty('--pr-pl', pl + '%');
    st.setProperty('--pr-pr', pr + '%');
    this.applySpeakerColors();
    this.root.classList.toggle('pr-nospk', !s.speakerColors);
    this.marker.hidden = !s.markerOn;
    this.root.classList.toggle('pr-stop-on', !!s.stopOn);
    this.root.classList.toggle('pr-top-on', !!s.topOn);
    this.root.classList.toggle('pr-left-on', !!s.leftOn);
    this.root.classList.toggle('pr-right-on', !!s.rightOn);
    this.root.classList.toggle('pr-stop-show', !!s.stopShow);
    this.setMirror(this.mirrored);
  }

  // The color for speaker i: a hand-picked one for this background type, else the palette's.
  speakerColor(i) {
    const s = this.s, sp = this.speakers[i];
    const ov = (s.speakerOverrides || {})[paletteMode(s.bgColor)] || {};
    if (sp && ov[sp.key]) return ov[sp.key];
    return speakerPalette(s.bgColor, s.textColor)[i % 6];
  }

  applySpeakerColors() {
    if (!this.speakers) return;
    this.speakers.forEach((x, i) => this.root.style.setProperty(`--s${i}`, this.speakerColor(i)));
  }

  setMirror(on) {
    this.mirrored = on;
    const sx = on && this.s.mirrorH ? -1 : 1;
    const sy = on && this.s.mirrorV ? -1 : 1;
    this.flip.style.transform = sx === 1 && sy === 1 ? '' : `scale(${sx},${sy})`;
  }

  setText(text) {
    this.text = text || '';
    this.speakers = [];
    this.textEl.innerHTML = scriptToHtml(this.text, this.wrapWords, this.speakers);
    this.applySpeakerColors();
    this.layout();
  }

  get lineH() { return this.s.fontSize * this.s.lineHeight; }
  // Height of the readable area: the whole screen, or down to the stop line.
  // The readable band runs from the top stop line (or the top of the screen)
  // down to the bottom stop line (or the bottom of the screen).
  get viewBot() { return this.s.stopOn ? Math.round(this.h * this.s.stopPos / 100) : this.h; }
  get viewTop() {
    if (!this.s.topOn) return 0;
    const min = Math.round(Math.max(this.lineH * 1.5, this.h * 0.15)); // always leave room to read
    return Math.max(0, Math.min(Math.round(this.h * this.s.topPos / 100), this.viewBot - min));
  }
  get viewH() { return this.viewBot - this.viewTop; }
  // Left and right stop lines (px from each side). At least 30% of the width always stays readable.
  get viewSides() {
    let l = this.s.leftOn ? this.w * this.s.leftPos / 100 : 0;
    let r = this.s.rightOn ? this.w * this.s.rightPos / 100 : 0;
    const maxSum = this.w * 0.7;
    if (l + r > maxSum) { const k = maxSum / (l + r); l *= k; r *= k; }
    return { l: Math.round(l), r: Math.round(r) };
  }
  // The reading line (screen y) stays inside the band, half a line from either edge.
  get markerY() {
    const lh = this.lineH, top = this.viewTop, bot = this.viewBot;
    return Math.max(top + Math.min(lh / 2, (bot - top) / 2), Math.min(this.h * this.s.markerPos / 100, bot - lh / 2));
  }

  layout() {
    const lh = this.lineH, top = this.viewTop, bot = this.viewBot, vh = bot - top;
    const my = this.markerY - top; // reading line inside the band
    const { l, r } = this.viewSides;
    this.view.style.top = top + 'px';
    this.view.style.height = vh + 'px';
    this.view.style.left = this.marker.style.left = this.cdEl.style.left = this.msgEl.style.left = l + 'px';
    this.view.style.right = this.marker.style.right = this.cdEl.style.right = this.msgEl.style.right = r + 'px';
    this.sideL.style.width = l + 'px';
    this.sideR.style.width = r + 'px';
    this.below.style.top = bot + 'px';
    this.stopEl.style.top = bot + 'px';
    this.above.style.height = top + 'px';
    this.topEl.style.top = top + 'px';
    this.cdEl.style.top = this.msgEl.style.top = top + 'px';
    this.cdEl.style.bottom = this.msgEl.style.bottom = (this.h - bot) + 'px';
    this.textEl.style.paddingTop = Math.max(0, my - lh / 2) + 'px';
    this.textEl.style.paddingBottom = Math.max(0, vh - my - lh / 2) + 'px';
    this.marker.style.top = this.markerY + 'px';
    this.max = Math.max(0, this.textEl.offsetHeight - vh);
    const p = this.pos; this.pos = -1;
    if (p >= 0) this.render(p);
    return this.max;
  }

  render(pos) {
    pos = Math.max(0, Math.min(pos, this.max));
    if (Math.abs(pos - this.pos) < 0.05) return;
    this.pos = pos;
    this.scroll.style.transform = `translate3d(0,${-pos.toFixed(2)}px,0)`;
  }

  // Scroll position that puts an element (inside the text) on the reading line.
  posFor(el) {
    return el.offsetTop + el.offsetHeight / 2 - (this.markerY - this.viewTop);
  }

  setCountdown(n) {
    if (n == null) { if (!this.cdEl.hidden) this.cdEl.hidden = true; return; }
    this.cdEl.hidden = false;
    const span = this.cdEl.firstChild;
    if (span.textContent !== String(n)) span.textContent = n;
  }

  setMessage(html) {
    this.msgEl.hidden = !html;
    this.msgEl.innerHTML = html || '';
  }
}

// Keeps the screen on while `on`. Safari 16.4+ and Chrome support the Wake Lock API.
let wakeSentinel = null, wakeWanted = false;
export async function keepAwake(on) {
  wakeWanted = on;
  if (!('wakeLock' in navigator)) return false;
  try {
    if (on && !wakeSentinel && document.visibilityState === 'visible') {
      wakeSentinel = await navigator.wakeLock.request('screen');
      wakeSentinel.addEventListener('release', () => { wakeSentinel = null; });
    } else if (!on && wakeSentinel) {
      await wakeSentinel.release();
      wakeSentinel = null;
    }
    return true;
  } catch (e) { return false; }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wakeWanted) keepAwake(true);
});
