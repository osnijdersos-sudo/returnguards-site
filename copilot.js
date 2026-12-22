// Copilot on the website (copilot.html): sign in, then the shared Copilot engine (copilot-core.js), the same checks
// as the app's Copilot through the same Cloud Functions. Needs a real account; the monthly allowance is counted by
// the webCopilot function. Signed-in users get history and price watches in account.html#copilot.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { startAppCheck } from './appcheck.js?v=20261222a';
import {
  getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signOut,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getFunctions } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js';
import { createCopilot } from './copilot-core.js?v=20261223a';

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

// ------------------------------------------------------------------ account
let creating = true;
const setMode = (create) => {
  creating = create;
  $('[data-submit]').textContent = create ? 'Create free account' : 'Sign in';
  $('[data-action="mode"]').textContent = create ? 'Already have an account? Sign in' : 'New here? Create a free account';
  $('[data-action="reset"]').hidden = create;
  $('[name="password"]').autocomplete = create ? 'new-password' : 'current-password';
};
const explain = (e) => ({
  'auth/email-already-in-use': 'There is already an account with this email. Sign in instead.',
  'auth/invalid-credential': 'Email or password is not right.',
  'auth/wrong-password': 'Email or password is not right.',
  'auth/user-not-found': 'No account with this email yet. Create one.',
  'auth/weak-password': 'Use a password of at least 8 characters.',
  'auth/invalid-email': 'That email address doesn\'t look right.',
  'auth/popup-closed-by-user': '',
  'auth/too-many-requests': 'Too many tries. Wait a minute and try again.',
}[e?.code] ?? 'Something went wrong. Please try again.');

$('[data-action="google"]').addEventListener('click', () => signInWithPopup(auth, new GoogleAuthProvider()).catch((e) => say(explain(e), true)));
$('[data-action="mode"]').addEventListener('click', () => setMode(!creating));
$('[data-form="email"]').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  const email = String(f.get('email')).trim();
  const password = String(f.get('password'));
  if (creating && password.length < 8) return say('Use a password of at least 8 characters.', true);
  try {
    if (creating) {
      const { user } = await createUserWithEmailAndPassword(auth, email, password);
      await sendEmailVerification(user, { url: location.href });
    } else {
      await signInWithEmailAndPassword(auth, email, password);
    }
  } catch (e) {
    say(explain(e), true);
  }
});
$('[data-action="reset"]').addEventListener('click', () => {
  const email = String($('[name="email"]').value).trim();
  if (!email) return say('Type your email above first.', true);
  sendPasswordResetEmail(auth, email).then(() => say('We sent you an email to reset your password.')).catch((e) => say(explain(e), true));
});
$('[data-action="resend"]').addEventListener('click', () =>
  sendEmailVerification(auth.currentUser, { url: location.href }).then(() => say('Sent. Check your inbox (and spam).')).catch((e) => say(explain(e), true)));
$('[data-action="verified"]').addEventListener('click', async () => {
  await auth.currentUser.reload();
  if (!auth.currentUser.emailVerified) return say('Not confirmed yet. Click the link in the email first.', true);
  await auth.currentUser.getIdToken(true);
  enter(auth.currentUser);
});
$$('[data-action="signout"]').forEach((b) => b.addEventListener('click', () => signOut(auth)));

function enter(user) {
  field('email', user.email);
  say('');
  show('in');
  copilot.refreshAllowance();
}

onAuthStateChanged(auth, (user) => {
  say('');
  if (!user) return show('out');
  if (user.isAnonymous) {
    signOut(auth);
    return show('out');
  }
  field('email', user.email);
  const password = user.providerData.length === 1 && user.providerData[0].providerId === 'password';
  if (password && !user.emailVerified) return show('verify');
  enter(user);
});
