// Sign in, create account, forgot password and "confirm your email": one flow for the account page and the
// Copilot page. Account emails go out through our own authEmail function (Postmark, links to reset.html);
// if that isn't available, Firebase's own email is the fallback, so a link always arrives.
import {
  signInWithPopup, GoogleAuthProvider, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendPasswordResetEmail, sendEmailVerification, signOut,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js';
import { RULES_HTML, showRules } from './pwrules.js?v=20261222a';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const GOOGLE = '<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
const MAIL = '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/></svg>';
const ERRORS = {
  'auth/email-already-in-use': 'There\'s already an account with this email. Sign in instead, or reset your password.',
  'auth/invalid-credential': 'That email and password don\'t match. Check them, or reset your password.',
  'auth/wrong-password': 'That email and password don\'t match. Check them, or reset your password.',
  'auth/user-not-found': 'That email and password don\'t match. Check them, or reset your password.',
  'auth/invalid-email': 'That email address doesn\'t look right.',
  'auth/weak-password': 'Choose a stronger password.',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes and try again.',
  'auth/network-request-failed': 'No connection. Check your internet and try again.',
  'auth/user-disabled': 'This account has been turned off. Write to support@returnguards.com.',
  'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for returnguards.com and try again.',
  'auth/popup-closed-by-user': '',
  'auth/cancelled-popup-request': '',
};
const explain = (e) => ERRORS[e?.code] ?? 'Something went wrong. Please try again.';
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const lang = () => (/^es\b/i.test(navigator.language || '') ? 'es' : 'en');
const isPasswordOnly = (u) => u.providerData.length === 1 && u.providerData[0].providerId === 'password';

/** "Choose a new password" link by our own email, or Firebase's if ours can't be sent. Same result whether or not the account exists. */
export async function sendResetLink(auth, functions, addr, continueUrl = 'https://returnguards.com/account.html') {
  try {
    const { data } = await httpsCallable(functions, 'authEmail')({ type: 'reset', email: addr, lang: lang(), continueUrl });
    if (!data?.fallback) return;
  } catch (e) {
    if (e?.code === 'functions/resource-exhausted') throw e;
    if (e?.code === 'functions/invalid-argument') throw Object.assign(new Error(), { code: 'auth/invalid-email' });
  }
  try {
    await sendPasswordResetEmail(auth, addr, { url: continueUrl });
  } catch (e) {
    if (e?.code !== 'auth/user-not-found') throw e;
  }
}

/**
 * opts: { auth, functions, root, start: 'signin'|'signup', requireVerified, continueUrl, intro: {signin, signup},
 *         canSkipVerify, onVerified(user) }
 * Returns { check(user) -> true while this card should stay on screen, view(name) }.
 */
export function mountAuth(opts) {
  const { auth, root } = opts;
  const authEmail = httpsCallable(opts.functions, 'authEmail');
  const continueUrl = opts.continueUrl || location.href.split('#')[0];
  let email = '';
  let justCreated = false;
  let poll = null;
  let cooldownUntil = 0;
  let current = '';

  const $ = (s) => root.querySelector(s);
  const say = (text, bad = false) => { const m = $('[data-auth-msg]'); if (m) { m.textContent = text || ''; m.classList.toggle('bad', bad); } };
  const head = (title, sub) => `<div class="auth-head"><h2>${title}</h2>${sub ? `<p class="muted">${sub}</p>` : ''}</div>`;
  const google = `<button class="btn btn-ghost account-google" type="button" data-auth="google">${GOOGLE}Continue with Google</button><div class="account-or"><span>or with your email</span></div>`;
  const pw = (autocomplete) => `<span class="pw-wrap"><input name="password" type="password" autocomplete="${autocomplete}" required><button class="linkish pw-show" type="button" data-auth="show">Show</button></span>`;
  const msg = '<p class="account-msg" data-auth-msg role="status" aria-live="polite"></p>';

  const VIEWS = {
    signin: () => `${head('Sign in', opts.intro?.signin || 'Welcome back. Use the same account as in the app.')}${google}
      <form class="account-form" data-auth-form="signin" novalidate>
        <label>Email<input name="email" type="email" autocomplete="email" inputmode="email" required value="${esc(email)}"></label>
        <label><span class="auth-label-row">Password<button class="linkish" type="button" data-auth="forgot">Forgot password?</button></span>${pw('current-password')}</label>
        <button class="btn btn-primary" type="submit">Sign in</button>
      </form>${msg}
      <p class="auth-switch">New to ReturnGuards? <button class="linkish" type="button" data-auth="to-signup">Create an account</button></p>`,
    signup: () => `${head('Create your account', opts.intro?.signup || 'Free to start. Works in the app and in your browser.')}${google}
      <form class="account-form" data-auth-form="signup" novalidate>
        <label>Email<input name="email" type="email" autocomplete="email" inputmode="email" required value="${esc(email)}"></label>
        <label>Password${pw('new-password')}</label>
        ${RULES_HTML}
        <button class="btn btn-primary" type="submit">Create account</button>
      </form>${msg}
      <p class="fineprint">By creating an account you agree to the <a href="terms-of-service.html">terms</a> and <a href="privacy-policy.html">privacy policy</a>.</p>
      <p class="auth-switch">Already have an account? <button class="linkish" type="button" data-auth="to-signin">Sign in</button></p>`,
    forgot: () => `${head('Reset your password', 'Type the email of your account. We\'ll send you a link to choose a new password.')}
      <form class="account-form" data-auth-form="forgot" novalidate>
        <label>Email<input name="email" type="email" autocomplete="email" inputmode="email" required value="${esc(email)}"></label>
        <button class="btn btn-primary" type="submit">Send me a link</button>
      </form>${msg}
      <p class="auth-switch"><button class="linkish" type="button" data-auth="to-signin">← Back to sign in</button></p>`,
    sent: () => `<div class="auth-icon">${MAIL}</div>${head('Check your inbox', `If there's an account for <strong>${esc(email)}</strong>, a link to choose a new password is on its way. It works for one hour.`)}
      <p class="muted small">Nothing after a few minutes? Check your spam folder, or send it again.</p>
      <div class="auth-actions"><button class="btn btn-ghost" type="button" data-auth="resend-reset">Send it again</button><button class="btn btn-primary" type="button" data-auth="to-signin">Back to sign in</button></div>${msg}`,
    verify: () => `<div class="auth-icon">${MAIL}</div>${head('Confirm your email', `We sent a link to <strong>${esc(email)}</strong>. Click it, and this page continues by itself.`)}
      <p class="auth-wait"><span class="auth-dot" aria-hidden="true"></span>Waiting for you to click the link…</p>
      <p class="muted small">No email? Check your spam folder, or send it again.</p>
      <div class="auth-actions"><button class="btn btn-ghost" type="button" data-auth="resend-verify">Send it again</button>${opts.canSkipVerify ? '<button class="btn btn-ghost" type="button" data-auth="skip">Later</button>' : ''}</div>${msg}
      <p class="auth-switch"><button class="linkish" type="button" data-auth="other-email">Use a different email</button></p>`,
  };

  function view(name, keepMsg = '') {
    if (name !== 'verify') stopPoll();
    current = name;
    root.innerHTML = VIEWS[name]();
    root.dataset.view = name;
    if (keepMsg) say(keepMsg);
    // Focus the first empty field, but only after the user moved between views (not on page load).
    const first = [...root.querySelectorAll('input')].find((i) => !i.value) || root.querySelector('input');
    if (moved && first) first.focus();
  }
  let moved = false;
  const go = (name) => { moved = true; say(''); view(name); };
  const rememberEmail = () => { const i = $('[name="email"]'); if (i) email = i.value.trim(); };

  // ---------------------------------------------------------------- sending emails
  const sendReset = (addr) => sendResetLink(auth, opts.functions, addr, continueUrl);
  async function sendVerify(user) {
    try {
      const { data } = await authEmail({ type: 'verify', lang: lang(), continueUrl });
      if (!data?.fallback) return;
    } catch (e) {
      if (e?.code === 'functions/resource-exhausted') throw e;
    }
    await sendEmailVerification(user, { url: continueUrl });
  }
  const limitText = (e) => (e?.message === 'wait' || e?.code === 'auth/too-many-requests'
    ? 'We just sent one. Wait a minute before asking again.'
    : 'Too many emails asked for this address. Try again in an hour.');
  function cooldown(btn) {
    cooldownUntil = Date.now() + 60000;
    const tick = () => {
      const left = Math.ceil((cooldownUntil - Date.now()) / 1000);
      if (!btn.isConnected) return;
      if (left <= 0) { btn.disabled = false; btn.textContent = 'Send it again'; return; }
      btn.disabled = true;
      btn.textContent = `Send again in ${left}s`;
      setTimeout(tick, 1000);
    };
    tick();
  }

  // ---------------------------------------------------------------- waiting for the confirmation click
  function stopPoll() { clearInterval(poll); poll = null; }
  async function checkVerified() {
    const user = auth.currentUser;
    if (!user) return stopPoll();
    try {
      await user.reload();
    } catch { return; }
    if (!auth.currentUser?.emailVerified) return;
    stopPoll();
    justCreated = false;
    await auth.currentUser.getIdToken(true).catch(() => {});
    opts.onVerified?.(auth.currentUser);
  }
  function startPoll() {
    stopPoll();
    poll = setInterval(checkVerified, 4000);
  }
  // reset.html tells other tabs the moment the link was clicked; returning to the tab also checks at once.
  window.addEventListener('storage', (ev) => { if (ev.key === 'rgVerified' && current === 'verify') checkVerified(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && current === 'verify') checkVerified(); });

  // ---------------------------------------------------------------- clicks and forms
  root.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-auth]');
    if (!b) return;
    const act = b.dataset.auth;
    if (act === 'google') {
      say('');
      signInWithPopup(auth, new GoogleAuthProvider()).catch((e) => say(explain(e), true));
    } else if (act === 'show') {
      const i = b.previousElementSibling;
      const show = i.type === 'password';
      i.type = show ? 'text' : 'password';
      b.textContent = show ? 'Hide' : 'Show';
    } else if (act === 'forgot') { rememberEmail(); go('forgot'); }
    else if (act === 'to-signup') { rememberEmail(); go('signup'); }
    else if (act === 'to-signin') { rememberEmail(); go('signin'); }
    else if (act === 'resend-reset') {
      if (Date.now() < cooldownUntil) return;
      b.disabled = true;
      try { await sendReset(email); say('Sent again.'); cooldown(b); } catch (e) { b.disabled = false; say(limitText(e), true); }
    } else if (act === 'resend-verify') {
      if (Date.now() < cooldownUntil || !auth.currentUser) return;
      b.disabled = true;
      try { await sendVerify(auth.currentUser); say('Sent again. Check your inbox.'); cooldown(b); } catch (e) { b.disabled = false; say(e?.code === 'functions/resource-exhausted' || e?.code === 'auth/too-many-requests' ? limitText(e) : explain(e), true); }
    } else if (act === 'skip') {
      stopPoll();
      justCreated = false;
      opts.onVerified?.(auth.currentUser);
    } else if (act === 'other-email') {
      stopPoll();
      justCreated = false;
      const u = auth.currentUser;
      email = '';
      // A brand-new, unconfirmed account with a typo in the email is of no use: remove it.
      if (u && isPasswordOnly(u) && !u.emailVerified && Date.now() - new Date(u.metadata.creationTime).getTime() < 3600e3) await u.delete().catch(() => signOut(auth));
      else await signOut(auth);
      go('signup');
    }
  });

  root.addEventListener('input', (ev) => {
    const f = ev.target.closest('[data-auth-form="signup"]');
    if (f && (ev.target.name === 'password' || ev.target.name === 'email')) showRules(f, f.elements.password.value, f.elements.email.value);
  });

  root.addEventListener('submit', async (ev) => {
    const f = ev.target.closest('[data-auth-form]');
    if (!f) return;
    ev.preventDefault();
    const kind = f.dataset.authForm;
    const addr = f.elements.email.value.trim();
    email = addr;
    if (!EMAIL_RE.test(addr)) { f.elements.email.focus(); return say('That email address doesn\'t look right.', true); }
    const btn = f.querySelector('button[type="submit"]');
    const password = f.elements.password?.value || '';
    if (kind !== 'forgot' && !password) { f.elements.password.focus(); return say('Type your password.', true); }
    if (kind === 'signup' && !showRules(f, password, addr)) return say('Choose a password that meets all three points.', true);
    btn.disabled = true;
    say('');
    try {
      if (kind === 'signin') {
        await signInWithEmailAndPassword(auth, addr, password);
      } else if (kind === 'signup') {
        justCreated = true;
        const { user } = await createUserWithEmailAndPassword(auth, addr, password);
        view('verify');
        startPoll();
        await sendVerify(user).catch((e) => say(e?.code === 'functions/resource-exhausted' ? limitText(e) : 'We couldn\'t send the email just now. Use "Send it again".', true));
      } else if (kind === 'forgot') {
        await sendReset(addr);
        go('sent');
        cooldown($('[data-auth="resend-reset"]'));
      }
    } catch (e) {
      if (kind === 'signup') justCreated = false;
      say(e?.code === 'functions/resource-exhausted' ? limitText(e) : explain(e), true);
    } finally {
      if (btn.isConnected) btn.disabled = false;
    }
  });

  view(opts.start || 'signin');

  return {
    view: go,
    /** Call from onAuthStateChanged. True = keep showing this card (signed out, or waiting for the email to be confirmed). */
    check(user) {
      if (!user) {
        if (current === 'verify') view('signin');
        return true;
      }
      if (isPasswordOnly(user) && !user.emailVerified && (opts.requireVerified || justCreated)) {
        email = user.email || email;
        if (current !== 'verify') view('verify');
        if (!poll) startPoll();
        return true;
      }
      stopPoll();
      return false;
    },
  };
}
