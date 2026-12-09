// Soft lock. GitHub Pages has no server, so this check runs in the browser: it keeps casual
// visitors out but is not real security. Scripts never leave the device either way.
//
// To change the password, put the SHA-256 of 'rtb-teleprompter:' + the new password below
// (see README.md in this folder for the one-line command).
export const LOCK_HASH = '13566afd51460db216917a679519114939748e00b15d39aacde9a27d97216ef3';
const KEY = 'rtbtp-unlock';

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const isUnlocked = () => localStorage.getItem(KEY) === LOCK_HASH;

export function lock() {
  localStorage.removeItem(KEY);
  location.reload();
}

// Shows the password screen until the right password is entered. Resolves once unlocked.
export function ensureUnlocked() {
  if (isUnlocked()) return Promise.resolve();
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'lock';
    el.innerHTML = `
      <form class="lock-card" autocomplete="off">
        <img class="lock-logo" src="img/rtb-logo-dark-bg.png" alt="Right To Bear">
        <h1>Teleprompter</h1>
        <p>For Right To Bear staff. Enter the team password to continue.</p>
        <label for="lockPw">Password</label>
        <input id="lockPw" type="password" autocomplete="current-password" required>
        <div class="lock-err" role="alert"></div>
        <button class="btn primary" type="submit">Unlock</button>
      </form>`;
    document.body.appendChild(el);
    const form = el.querySelector('form'), input = el.querySelector('input'), err = el.querySelector('.lock-err');
    setTimeout(() => input.focus(), 50);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!crypto.subtle) { err.textContent = 'This page must be opened over https.'; return; }
      const h = await sha256('rtb-teleprompter:' + input.value);
      if (h === LOCK_HASH) {
        localStorage.setItem(KEY, h);
        el.remove();
        resolve();
      } else {
        err.textContent = 'That password is not right. Try again.';
        input.select();
      }
    });
  });
}
