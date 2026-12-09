// Voice-follow: listens to the speaker and reports which script word they just said.
// Uses the browser's speech recognition (Safari: Siri dictation; Chrome: Google). Beta:
// it needs a network connection and a fairly quiet room.

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voiceSupported = () => !!SR;

export const norm = (w) => w.toLowerCase().normalize('NFKD').replace(/[^a-z0-9']/g, '').replace(/'/g, '');

export class VoiceFollower {
  // words(): normalized script words; onWord(index): the speaker reached word `index`;
  // onStatus(text, isError)
  constructor({ words, onWord, onStatus }) {
    this.words = words; this.onWord = onWord; this.onStatus = onStatus;
    this.ptr = 0; this.active = false; this.rec = null;
  }

  start(fromIndex = 0) {
    if (!SR) { this.onStatus('Voice-follow is not supported in this browser.', true); return false; }
    this.ptr = fromIndex; this.active = true;
    this._spawn();
    return true;
  }

  stop() {
    this.active = false;
    if (this.rec) { try { this.rec.abort(); } catch (e) { /* ignore */ } }
    this.rec = null;
  }

  _spawn() {
    const rec = new SR();
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onstart = () => this.onStatus('Listening…');
    rec.onresult = (e) => {
      let text = '';
      for (let i = e.resultIndex; i < e.results.length; i++) text += ' ' + e.results[i][0].transcript;
      this._match(text);
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.onStatus('Microphone or speech recognition was blocked. Allow it in the browser settings.', true);
        this.active = false;
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        this.onStatus('Voice-follow error: ' + e.error, true);
      }
    };
    rec.onend = () => {
      // Recognition stops on its own after silence; restart while active.
      if (this.active) setTimeout(() => this.active && this._spawn(), 150);
      else this.onStatus('');
    };
    this.rec = rec;
    try { rec.start(); } catch (e) { this.onStatus('Could not start the microphone.', true); }
  }

  _match(text) {
    const spoken = text.split(/\s+/).map(norm).filter(Boolean);
    if (!spoken.length) return;
    const words = this.words();
    const tail = spoken.slice(-4);
    const lo = Math.max(0, this.ptr - 4), hi = Math.min(words.length - 1, this.ptr + 40);
    let best = -1, bestScore = 0;
    for (let j = lo; j <= hi; j++) {
      // Score how well the spoken tail lines up ending at script word j.
      let score = 0;
      for (let k = 0; k < tail.length; k++) {
        const sw = tail[tail.length - 1 - k], idx = j - k;
        if (idx < 0) break;
        if (words[idx] === sw) score += sw.length > 3 ? 2 : 1;
      }
      // Prefer the nearest match going forward.
      const adj = score - Math.abs(j - this.ptr) * 0.02;
      if (score > 0 && adj > bestScore) { bestScore = adj; best = j; }
    }
    const needed = tail.length >= 2 ? 2.5 : 1.9;
    if (best >= 0 && bestScore >= needed && best >= this.ptr - 2) {
      this.ptr = best + 1;
      this.onWord(best);
    }
  }
}
