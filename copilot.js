// Copilot on the website (copilot.html): sign in, then the shared Copilot engine (copilot-core.js), the same checks
// as the app's Copilot through the same Cloud Functions. Needs a real account; the monthly allowance is counted by
// the webCopilot function. Signed-in users get history and price watches in account.html#copilot.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { startAppCheck } from './appcheck.js?v=20261222a';
import { mountAuth } from './auth-ui.js?v=20261222a';
import { getAuth, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getFunctions } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js';
import { createCopilot, bindCountryToUser } from './copilot-core.js?v=20261223b';

const cfg = window.RG_CONFIG;
const app = initializeApp(cfg.firebase);
startAppCheck(app);
const auth = getAuth(app);
const functions = getFunctions(app, 'us-central1');

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const show = (state) => ['loading', 'out', 'verify', 'in'].forEach((s) => $$(`[data-when="${s}"]`).forEach((el) => (el.hidden = s !== state)));
const say = (text, bad = false) => $$('[data-msg]').forEach((el) => { el.textContent = text || ''; el.classList.toggle('bad', bad); });
const field = (name, text) => $$(`[data-field="${name}"]`).forEach((el) => (el.textContent = text ?? ''));

// ------------------------------------------------------------------ device hints
const ua = navigator.userAgent;
const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
$(ios ? '[data-ios]' : /Android/.test(ua) ? '[data-android]' : '[data-desktop]').hidden = false;

const copilot = createCopilot($('[data-when="in"]'), {
  functions,
  say,
  setLeft: (t) => field('left', t),
  warrantyNote: 'Many credit cards add extra warranty: <a href="account.html#money">add your cards</a> to see which of yours do.',
  actions: () => '<p class="small muted">Your checks are saved in <a href="account.html#copilot">your account</a>, where you can also watch the price.</p>',
  onUpdate: (r) => { if (auth.currentUser) saveHistory(r); },
});

// Checks made here also show in the account's Copilot history.
let fs = null;
async function saveHistory(r) {
  try {
    fs = fs || await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js');
    const { getFirestore, doc, setDoc } = fs;
    const { recalls, fromPhoto, ...rest } = r;
    await setDoc(doc(getFirestore(app), 'users', auth.currentUser.uid, 'copilotHistory', r.id), { ...rest, recallCount: recalls.length });
  } catch { /* history is a bonus */ }
}

// ------------------------------------------------------------------ account (auth-ui.js)
const authUi = mountAuth({
  auth, functions, root: $('[data-auth-root]'),
  start: 'signup',
  requireVerified: true, // web Copilot needs a confirmed email
  intro: { signup: '3 free checks every month. Already use the ReturnGuards app? Sign in with the same account.' },
  onVerified: (user) => enter(user),
});
document.querySelectorAll('[data-action="signout"]').forEach((b) => b.addEventListener('click', () => signOut(auth)));

function enter(user) {
  bindCountryToUser(user.uid);
  field('email', user.email);
  say('');
  show('in');
  copilot.refreshAllowance();
}

onAuthStateChanged(auth, (user) => {
  say('');
  if (user?.isAnonymous) {
    signOut(auth);
    return;
  }
  if (authUi.check(user)) return show('out');
  enter(user);
});
