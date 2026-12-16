// Account page: sign in with the app's Firebase account, show the plan from entitlements/{uid}
// (written by the Paddle webhook), open Paddle checkout and the billing portal.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider, signInWithEmailAndPassword,
  sendPasswordResetEmail, signOut,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getFirestore, doc, onSnapshot } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js';

const cfg = window.RG_CONFIG;
const app = initializeApp(cfg.firebase);
const auth = getAuth(app);
const db = getFirestore(app);
const functions = getFunctions(app, 'us-central1');
const selling = Boolean(cfg.paddle.clientToken);

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const show = (state) => ['loading', 'out', 'in'].forEach((s) => $$(`[data-when="${s}"]`).forEach((el) => (el.hidden = s !== state)));
const say = (text, bad = false) => $$('[data-msg]').forEach((el) => { el.textContent = text || ''; el.classList.toggle('bad', bad); });
const field = (name, text) => $$(`[data-field="${name}"]`).forEach((el) => (el.textContent = text));
const date = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : '');

const errors = {
  'auth/invalid-credential': 'That email and password don\'t match an account.',
  'auth/user-not-found': 'There\'s no account with that email.',
  'auth/wrong-password': 'That password isn\'t right.',
  'auth/too-many-requests': 'Too many attempts. Wait a minute and try again.',
  'auth/popup-closed-by-user': '',
  'auth/unauthorized-domain': 'Signing in isn\'t enabled for this website yet.',
};
const explain = (e) => errors[e?.code] ?? 'Something went wrong. Please try again.';

// --- Sign in ---
$('[data-action="google"]').addEventListener('click', () => signInWithPopup(auth, new GoogleAuthProvider()).catch((e) => say(explain(e), true)));
$('[data-form="email"]').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  signInWithEmailAndPassword(auth, String(f.get('email')).trim(), String(f.get('password'))).catch((e) => say(explain(e), true));
});
$('[data-action="reset"]').addEventListener('click', () => {
  const email = String($('[name="email"]').value).trim();
  if (!email) return say('Type your email above first.', true);
  sendPasswordResetEmail(auth, email).then(() => say('We sent you an email to reset your password.')).catch((e) => say(explain(e), true));
});
$('[data-action="signout"]').addEventListener('click', () => signOut(auth));

// --- Plan ---
let unsubscribe = null;
let entitlement = null;
let planLoaded = false;

function render() {
  const e = entitlement;
  const plan = e?.plan;
  field('plan', plan === 'plus' ? 'Premium+' : plan === 'premium' ? 'Premium' : 'Free');
  let note = '';
  if (plan && e.canceling) note = `Cancelled: you keep it until ${date(e.endsAt)}.`;
  else if (plan && e.status === 'past_due') note = 'Your last payment didn\'t go through. Update your card to keep your plan.';
  else if (plan && e.renewsAt) note = `Renews on ${date(e.renewsAt)}.`;
  else if (!plan) note = 'Free plan: 10 receipts and 3 Copilot checks a month.';
  field('planNote', note);
  if (plan === 'premium') note += ' Want Premium+ instead? Write to us from the Support page and we\'ll switch it, so you\'re never billed twice.';
  field('planNote', note.trim());
  $('[data-action="portal"]').hidden = !e?.customerId;
  // A second checkout would start a second subscription: subscribers don't see the plans.
  $$('[data-when="upgrade"]').forEach((el) => (el.hidden = Boolean(plan)));
}

onAuthStateChanged(auth, (user) => {
  if (unsubscribe) unsubscribe();
  unsubscribe = null;
  entitlement = null;
  planLoaded = false;
  say('');
  if (!user) return show('out');
  if (user.isAnonymous) {
    signOut(auth);
    return show('out');
  }
  field('email', user.email || user.displayName || 'your account');
  show('in');
  render();
  unsubscribe = onSnapshot(doc(db, 'entitlements', user.uid), (snap) => {
    entitlement = snap.exists() ? snap.data() : null;
    planLoaded = true;
    render();
  }, () => render());
});

// --- Checkout (Paddle) ---
const params = new URLSearchParams(location.search);
const wanted = ['premium', 'plus'].includes(params.get('buy')) ? params.get('buy') : null;
if (params.get('billing') === 'monthly') $('[data-billing="monthly"]')?.click();

function billing() {
  return $('[data-billing][aria-pressed="true"]')?.dataset.billing === 'monthly' ? 'Monthly' : 'Yearly';
}

$$('[data-when="soon"]').forEach((el) => (el.hidden = selling));
$$('[data-when="selling"]').forEach((el) => (el.hidden = !selling));
$$('[data-buy]').forEach((b) => {
  if (!selling) {
    b.disabled = true;
    b.textContent = 'Coming soon';
  }
});

if (selling) {
  const s = document.createElement('script');
  s.src = 'https://cdn.paddle.com/paddle/v2/paddle.js';
  s.onload = () => {
    if (cfg.paddle.environment !== 'production') window.Paddle.Environment.set('sandbox');
    window.Paddle.Initialize({
      token: cfg.paddle.clientToken,
      eventCallback: (ev) => {
        if (ev.name === 'checkout.completed') say('Thanks! Your plan updates here and in the app within a minute.');
      },
    });
  };
  document.head.appendChild(s);

  const openCheckout = (plan) => {
    const user = auth.currentUser;
    if (!user || !window.Paddle) return;
    const priceId = cfg.paddle.prices[`${plan === 'plus' ? 'plus' : 'premium'}${billing()}`];
    if (!priceId) return say('This plan isn\'t available yet.', true);
    window.Paddle.Checkout.open({
      items: [{ priceId, quantity: 1 }],
      customer: user.email ? { email: user.email } : undefined,
      customData: { uid: user.uid },
      settings: { displayMode: 'overlay', theme: 'light', allowLogout: false },
    });
  };
  $$('[data-buy]').forEach((b) => b.addEventListener('click', () => openCheckout(b.dataset.buy)));

  // Arriving from the pricing page (account.html?buy=plus&billing=monthly): open checkout once
  // signed in and the plan is known, unless the account already has one.
  if (wanted) {
    const timer = setInterval(() => {
      if (!window.Paddle || !auth.currentUser || !planLoaded) return;
      clearInterval(timer);
      history.replaceState(null, '', 'account.html');
      if (!entitlement?.plan) openCheckout(wanted);
    }, 300);
  }
}

$('[data-action="portal"]').addEventListener('click', async (ev) => {
  const b = ev.currentTarget;
  b.disabled = true;
  try {
    const { data } = await httpsCallable(functions, 'paddlePortal')();
    if (data?.url) window.location.href = data.url;
  } catch (e) {
    say(e?.message || 'The billing page isn\'t available right now.', true);
  } finally {
    b.disabled = false;
  }
});
