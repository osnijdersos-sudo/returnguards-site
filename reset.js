// The page Firebase's account emails link to (Authentication → Templates → action URL):
// ?mode=resetPassword | verifyEmail | recoverEmail | verifyAndChangeEmail &oobCode=…&continueUrl=…
// Replaces Firebase's generic page, so the new password follows our rules (8+ characters, typed
// twice, not a common one) for the app and the website alike.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { startAppCheck } from './appcheck.js?v=20261222a';
import {
  getAuth, verifyPasswordResetCode, confirmPasswordReset, applyActionCode, checkActionCode, sendPasswordResetEmail,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';

const fbApp = initializeApp(window.RG_CONFIG.firebase);
startAppCheck(fbApp);
const auth = getAuth(fbApp);
const $ = (s) => document.querySelector(s);
const q = new URLSearchParams(location.search);
const mode = q.get('mode');
const code = q.get('oobCode');
// Only our own pages as the next step.
const next = (() => {
  try {
    const u = new URL(q.get('continueUrl') || '', location.origin);
    return u.origin === location.origin || u.hostname === 'returnguards.com' ? u.href : 'account.html';
  } catch {
    return 'account.html';
  }
})();
// The code stays out of the address bar, history and screenshots.
history.replaceState(null, '', location.pathname);

const title = (t) => { $('[data-title]').textContent = t; document.title = `${t} – ReturnGuards`; };
const intro = (t) => { $('[data-intro]').textContent = t; };
const say = (t, bad = false) => { const m = $('[data-msg]'); m.textContent = t; m.classList.toggle('bad', bad); };
const done = (label = 'Sign in', href = next) => {
  const d = $('[data-done]');
  d.hidden = false;
  const a = $('[data-next]');
  a.textContent = label;
  a.href = href;
};
const expired = {
  'auth/expired-action-code': 'This link has expired.',
  'auth/invalid-action-code': 'This link has already been used or isn\'t valid anymore.',
  'auth/user-disabled': 'This account has been turned off. Write to support@returnguards.com.',
  'auth/user-not-found': 'There\'s no account for this link anymore.',
};

// ------------------------------------------------------------------ password rules
const COMMON = new Set(['password', 'password1', 'password123', '12345678', '123456789', '1234567890', 'qwertyuiop', 'qwerty123',
  '11111111', '00000000', 'iloveyou', 'abcd1234', 'abc12345', 'letmein1', 'welcome1', 'returnguards', 'returnguard', 'passw0rd']);
let email = '';
function rules(pw) {
  const local = email.split('@')[0].toLowerCase();
  return {
    length: pw.length >= 8,
    mix: /[a-z]/i.test(pw) && /[^a-z]/i.test(pw),
    common: pw.length > 0 && !COMMON.has(pw.toLowerCase()) && !/^(.)\1+$/.test(pw)
      && !(local.length >= 4 && pw.toLowerCase().includes(local)) && pw.toLowerCase() !== email.toLowerCase(),
  };
}
function showRules() {
  const r = rules($('[name="password"]').value);
  document.querySelectorAll('[data-rule]').forEach((li) => li.classList.toggle('ok', r[li.dataset.rule]));
  return Object.values(r).every(Boolean);
}

async function resetPassword() {
  title('Choose a new password');
  try {
    email = await verifyPasswordResetCode(auth, code);
  } catch (e) {
    title('Link not valid');
    intro(`${expired[e?.code] || 'This link can\'t be used.'} Ask for a new one: on the sign-in page, choose "Forgot your password?".`);
    return done('Go to sign in', 'account.html');
  }
  intro(`For ${email}`);
  const form = $('[data-form="password"]');
  form.hidden = false;
  form.elements.password.addEventListener('input', showRules);
  $('[data-show]').addEventListener('click', (ev) => {
    const show = form.elements.password.type === 'password';
    form.elements.password.type = form.elements.confirm.type = show ? 'text' : 'password';
    ev.target.textContent = show ? 'Hide' : 'Show';
  });
  form.elements.password.focus();
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const pw = form.elements.password.value;
    if (!showRules()) return say('Choose a password that meets all three points above.', true);
    if (pw !== form.elements.confirm.value) return say('The two passwords aren\'t the same.', true);
    const b = form.querySelector('button[type="submit"]');
    b.disabled = true;
    say('');
    try {
      await confirmPasswordReset(auth, code, pw);
      form.hidden = true;
      title('Password changed');
      intro(`You can now sign in as ${email} with your new password.`);
      done('Sign in', 'account.html');
    } catch (e) {
      if (e?.code === 'auth/weak-password') say('Choose a stronger password.', true);
      else if (expired[e?.code]) { say(`${expired[e.code]} Ask for a new link.`, true); form.hidden = true; done('Go to sign in', 'account.html'); }
      else say('Couldn\'t save it. Check your connection and try again.', true);
    } finally {
      b.disabled = false;
    }
  });
}

async function verifyEmail() {
  title('Confirming your email');
  try {
    await applyActionCode(auth, code);
    title('Email confirmed');
    intro('Thanks! Your email address is confirmed. Copilot on the website and receipts by email are ready to use.');
    done('Continue', next);
  } catch (e) {
    title('Link not valid');
    intro(`${expired[e?.code] || 'This link can\'t be used.'} If your email is already confirmed, there's nothing else to do.`);
    done('Go to your account', 'account.html');
  }
}

async function recoverEmail() {
  title('Undo email change');
  try {
    const info = await checkActionCode(auth, code);
    const restored = info.data.email;
    await applyActionCode(auth, code);
    title('Email change undone');
    intro(`Your account's email is ${restored} again. If you didn't change it yourself, choose a new password now.`);
    const a = $('[data-next]');
    done('Send me a password reset link', '#');
    a.addEventListener('click', async (ev) => {
      ev.preventDefault();
      try {
        await sendPasswordResetEmail(auth, restored);
        say(`We sent a reset link to ${restored}.`);
      } catch {
        say('Couldn\'t send it right now. Use "Forgot your password?" on the sign-in page.', true);
      }
    }, { once: true });
  } catch (e) {
    title('Link not valid');
    intro(expired[e?.code] || 'This link can\'t be used.');
    done('Go to your account', 'account.html');
  }
}

async function changeEmail() {
  title('Confirming your new email');
  try {
    await applyActionCode(auth, code);
    title('Email changed');
    intro('Your new email address is confirmed. Sign in with it from now on.');
    done('Sign in', 'account.html');
  } catch (e) {
    title('Link not valid');
    intro(expired[e?.code] || 'This link can\'t be used.');
    done('Go to your account', 'account.html');
  }
}

const run = { resetPassword, verifyEmail, recoverEmail, verifyAndChangeEmail: changeEmail }[mode];
if (!code || !run) {
  title('Link not valid');
  intro('This link is incomplete. Open it again from the email, or ask for a new one.');
  done('Go to your account', 'account.html');
} else {
  run();
}
