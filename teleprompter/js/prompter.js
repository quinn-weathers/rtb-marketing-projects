// Shared prompter engine: used by the operator app (index.html) and the display window (display.html).
// Both windows render the same text at the same pixel size, so a scroll position in pixels means
// the same line in both. Timing uses Date.now(), which both windows on one device share.

export const CHANNEL = 'rtb-teleprompter';

export const DEFAULTS = {
  fontFamily: 'Roboto',
  fontSize: 72,          // px at the display's size
  lineHeight: 1.45,
  fontWeight: 500,
  uppercase: false,
  align: 'left',
  letterSpacing: 0,      // em
  textColor: '#ffffff',
  bgColor: '#000000',
  cueColor: '#e37d3d',
  marginX: 10,           // % of width, each side
  markerOn: true,
  markerPos: 30,         // % from the top
  markerColor: '#da291c',
  mirrorH: false,
  mirrorV: false,
  countdown: 3,          // seconds, 0 = off
  speed: 5,
};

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

export function countWords(text) {
  const t = normalizeText(text).replace(CUE_RE, ' ').trim();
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

export function scriptToHtml(text, wrapWords) {
  let wi = 0;
  const words = (s) => {
    if (!wrapWords) return esc(s);
    return s.split(/(\s+)/).map((tok) => (tok.trim() ? `<span class="w" data-w="${wi++}">${esc(tok)}</span>` : esc(tok))).join('');
  };
  const body = normalizeText(text);
  if (!body) return '';
  return body.split(/\n{2,}/).map((p) => {
    const lines = p.split('\n').map((line) => {
      let out = '', last = 0;
      line.replace(CUE_RE, (m, cue, idx) => {
        out += words(line.slice(last, idx));
        out += `<span class="pr-cue">${esc(cue.trim())}</span>`;
        last = idx + m.length;
        return m;
      });
      return out + words(line.slice(last));
    });
    return `<p>${lines.join('<br>')}</p>`;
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
  constructor(root, { wrapWords = false } = {}) {
    this.root = root;
    this.wrapWords = wrapWords;
    root.classList.add('pr-stage');
    root.innerHTML =
      '<div class="pr-flip">' +
      '<div class="pr-scroll"><div class="pr-text"></div></div>' +
      '<div class="pr-marker" aria-hidden="true"><b></b><i class="l"></i><i class="r"></i></div>' +
      '<div class="pr-countdown" hidden><span></span></div>' +
      '<div class="pr-msg" hidden></div>' +
      '</div>';
    this.flip = root.querySelector('.pr-flip');
    this.scroll = root.querySelector('.pr-scroll');
    this.textEl = root.querySelector('.pr-text');
    this.marker = root.querySelector('.pr-marker');
    this.cdEl = root.querySelector('.pr-countdown');
    this.msgEl = root.querySelector('.pr-msg');
    this.w = 1920; this.h = 1080;
    this.s = { ...DEFAULTS };
    this.text = '';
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
    st.setProperty('--pr-weight', String(s.fontWeight));
    st.setProperty('--pr-ls', s.letterSpacing + 'em');
    st.setProperty('--pr-align', s.align);
    st.setProperty('--pr-case', s.uppercase ? 'uppercase' : 'none');
    st.setProperty('--pr-mx', s.marginX + '%');
    this.marker.hidden = !s.markerOn;
    this.setMirror(this.mirrored);
  }

  setMirror(on) {
    this.mirrored = on;
    const sx = on && this.s.mirrorH ? -1 : 1;
    const sy = on && this.s.mirrorV ? -1 : 1;
    this.flip.style.transform = sx === 1 && sy === 1 ? '' : `scale(${sx},${sy})`;
  }

  setText(text) {
    this.text = text || '';
    this.textEl.innerHTML = scriptToHtml(this.text, this.wrapWords);
    this.layout();
  }

  get lineH() { return this.s.fontSize * this.s.lineHeight; }
  get markerY() { return this.h * this.s.markerPos / 100; }

  layout() {
    const lh = this.lineH, my = this.markerY;
    this.textEl.style.paddingTop = Math.max(0, my - lh / 2) + 'px';
    this.textEl.style.paddingBottom = Math.max(0, this.h - my - lh / 2) + 'px';
    this.marker.style.top = my + 'px';
    this.max = Math.max(0, this.textEl.offsetHeight - this.h);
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
    return el.offsetTop + el.offsetHeight / 2 - this.markerY;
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
