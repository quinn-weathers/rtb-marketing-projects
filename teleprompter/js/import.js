// Turns TXT and DOCX files into script text. Everything runs in the browser.
import { normalizeText } from './prompter.js';

let mammothP = null;
function loadMammoth() {
  if (window.mammoth) return Promise.resolve(window.mammoth);
  if (mammothP) return mammothP;
  mammothP = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'vendor/mammoth.browser.min.js';
    s.onload = () => resolve(window.mammoth);
    s.onerror = () => { mammothP = null; reject(new Error('Could not load the Word reader. Check your connection and try again.')); };
    document.head.appendChild(s);
  });
  return mammothP;
}

const titleFrom = (name) => name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Untitled script';

export const ACCEPT = '.txt,.text,.docx,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function readText(file) {
  const buf = await file.arrayBuffer();
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('�')) {
    // Not UTF-8: most likely a Windows-saved file.
    try { text = new TextDecoder('windows-1252').decode(buf); } catch (e) { /* keep utf-8 */ }
  }
  return text.replace(/^﻿/, '');
}

async function readDocx(file) {
  const mammoth = await loadMammoth();
  const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return value;
}

export async function importFile(file) {
  const name = file.name || 'script';
  const ext = (name.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
  let raw;
  if (ext === 'docx') raw = await readDocx(file);
  else if (ext === 'txt' || ext === 'text' || file.type === 'text/plain') raw = await readText(file);
  else if (ext === 'doc') throw new Error(`${name}: old .doc files can't be read. Save it as .docx in Word and import again.`);
  else throw new Error(`${name}: only TXT and DOCX files can be imported.`);
  const body = normalizeText(raw);
  if (!body) throw new Error(`${name}: no text found in this file.`);
  return { title: titleFrom(name), body, source: name };
}

// Returns { ok: [{title, body, source}], errors: [message] }
export async function importFiles(files) {
  const ok = [], errors = [];
  for (const f of files) {
    try { ok.push(await importFile(f)); } catch (e) { errors.push(e.message || String(e)); }
  }
  return { ok, errors };
}
