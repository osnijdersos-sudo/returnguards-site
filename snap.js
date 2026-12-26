// The phone side of "Use your phone's camera" (see functions/handoff.js). No sign-in: the link's
// one-time session id and token (in the URL fragment, never sent to a server log) allow sending
// photos to that one desktop session for 15 minutes.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js';

const app = initializeApp(window.RG_CONFIG.firebase);
const functions = getFunctions(app, 'us-central1');
const upload = (data) => httpsCallable(functions, 'handoffUpload', { timeout: 60000 })(data).then((r) => r.data);

const $ = (s) => document.querySelector(s);
const show = (state) => document.querySelectorAll('[data-when]').forEach((el) => (el.hidden = el.dataset.when !== state));
const say = (t, bad = false) => { const m = $('[data-msg]'); m.textContent = t || ''; m.classList.toggle('bad', bad); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const [id, token, from] = location.hash.slice(1).split('.');
// Opened from the return page without an account: photos only.
if (from === 'photo') {
  document.querySelectorAll('[data-pick]').forEach((i) => (i.accept = 'image/*'));
  $('[data-pick-text]').textContent = 'Choose a photo';
  $('[data-intro]').textContent = 'Take a photo of the receipt, or choose one on this phone. The result appears on your computer.';
}
history.replaceState(null, '', location.pathname); // keep the token out of shared screenshots of the address bar

upload({ id, token, ping: true }).then(() => show('ready')).catch(() => show('expired'));

/** Photos: at most 1600 px on the long side as JPEG (plenty for receipt text, quick to send). PDFs as they are. */
async function prepare(file) {
  if (file.type === 'application/pdf') {
    if (file.size > 8 * 1024 * 1024) throw new Error('too-big');
    return { type: 'application/pdf', data: await toBase64(file) };
  }
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!bmp) {
    if (file.size > 8 * 1024 * 1024) throw new Error('too-big');
    return { type: file.type || 'image/jpeg', data: await toBase64(file) };
  }
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
  return { type: 'image/jpeg', data: await toBase64(blob), preview: c.toDataURL('image/jpeg', 0.5) };
}
const toBase64 = (blob) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1]);
  r.onerror = rej;
  r.readAsDataURL(blob);
});

let busy = false;
document.querySelectorAll('[data-pick]').forEach((input) => input.addEventListener('change', async () => {
  const file = input.files?.[0];
  input.value = '';
  if (!file || busy) return;
  busy = true;
  const li = document.createElement('li');
  li.innerHTML = `<span class="snap-thumb">${file.type === 'application/pdf' ? 'PDF' : ''}</span><span>${esc(file.name || 'Photo')}</span><small>Sending…</small>`;
  $('[data-sent]').prepend(li);
  say('');
  try {
    const f = await prepare(file);
    if (f.preview) li.querySelector('.snap-thumb').style.backgroundImage = `url(${f.preview})`;
    await upload({ id, token, type: f.type, data: f.data });
    li.querySelector('small').textContent = 'On your computer ✓';
    li.classList.add('ok');
    say('Sent. Check your computer. You can send another one.');
  } catch (e) {
    li.querySelector('small').textContent = 'Not sent';
    const m = e?.message || '';
    if (m === 'expired') { show('expired'); return; }
    say(m === 'too-big' ? 'That file is too large (8 MB at most).' : m === 'too-many' ? 'That\'s the most for one session. Get a new QR code on your computer.' : 'Couldn\'t send it. Check your connection and try again.', true);
  } finally {
    busy = false;
  }
}));
