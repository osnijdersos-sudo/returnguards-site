// Account dashboard: sign in with the app's Firebase account, then overview, purchases (synced from the
// app, read-only here), plan and billing (entitlements/{uid}, written by the Paddle webhook; Paddle
// checkout and portal), invite code, email-in address and settings (name, export, delete account).
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider, signInWithEmailAndPassword,
  sendPasswordResetEmail, signOut, updateProfile, reauthenticateWithPopup, reauthenticateWithCredential,
  EmailAuthProvider, signInWithCustomToken, createUserWithEmailAndPassword, sendEmailVerification,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getFirestore, doc, collection, getDocs, getDoc, setDoc, updateDoc, onSnapshot } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js';
import { initReceipts } from './receipts.js?v=20261222b';
import { initHelp } from './help.js?v=20261222b';
import { initCopilotTab } from './copilot-tab.js?v=20261222a';

const cfg = window.RG_CONFIG;
const app = initializeApp(cfg.firebase);
const auth = getAuth(app);
const db = getFirestore(app);
const functions = getFunctions(app, 'us-central1');
const call = (name, data = {}) => httpsCallable(functions, name)(data).then((r) => r.data);
const selling = Boolean(cfg.paddle.clientToken);
const REWARD = 5;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const show = (state) => {
  ['loading', 'out', 'in'].forEach((s) => $$(`[data-when="${s}"]`).forEach((el) => (el.hidden = s !== state)));
  $('[data-wrap]').classList.toggle('signed-in', state === 'in');
};
let msgTimer = null;
const say = (text, bad = false) => {
  clearTimeout(msgTimer);
  $$('[data-msg]').forEach((el) => { el.textContent = text || ''; el.classList.toggle('bad', bad); });
  if (text && !bad) msgTimer = setTimeout(() => say(''), 6000);
};
const field = (name, text) => $$(`[data-field="${name}"]`).forEach((el) => (el.textContent = text ?? ''));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const date = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : '');
const short = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '–');
const money = (amount, currency) => {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD', maximumFractionDigits: amount >= 1000 ? 0 : 2 }).format(amount);
  } catch {
    return `${(amount || 0).toFixed(2)} ${currency || ''}`.trim();
  }
};
const DAY = 86400000;
const daysLeft = (iso) => (iso ? Math.ceil((new Date(iso).setHours(23, 59, 59) - Date.now()) / DAY) : null);

const errors = {
  'auth/invalid-credential': 'That email and password don\'t match an account.',
  'auth/user-not-found': 'There\'s no account with that email.',
  'auth/wrong-password': 'That password isn\'t right.',
  'auth/too-many-requests': 'Too many attempts. Wait a minute and try again.',
  'auth/popup-closed-by-user': '',
  'auth/cancelled-popup-request': '',
  'auth/user-mismatch': 'Sign in with the same account you\'re deleting.',
  'auth/unauthorized-domain': 'Signing in isn\'t enabled for this website yet.',
  'auth/email-already-in-use': 'There is already an account with this email. Sign in instead.',
  'auth/weak-password': 'Use a password of at least 8 characters.',
  'auth/invalid-email': 'That email address doesn\'t look right.',
};
const explain = (e) => errors[e?.code] ?? 'Something went wrong. Please try again.';

// ------------------------------------------------------------------ signed-in link from the app
// The app opens account.html#login=<one-time code>&tab=<tab>. Swap the code for a sign-in token.
const hashParams = new URLSearchParams(location.hash.slice(1));
let pendingLogin = hashParams.get('login');
if (pendingLogin) {
  const tab = hashParams.get('tab') || 'overview';
  history.replaceState(null, '', `${location.pathname}${location.search}#${tab}`);
  call('webLoginRedeem', { code: pendingLogin })
    .then(({ token }) => signInWithCustomToken(auth, token).catch((e) => { throw Object.assign(e, { step: 'signin' }); }))
    .catch((e) => {
      console.warn('App sign-in link failed', e?.step || 'redeem', e?.code, e?.message);
      pendingLogin = null;
      if (!auth.currentUser) show('out');
      say(e?.step === 'signin'
        ? `Couldn't sign you in automatically (${e.code || 'error'}). Sign in below.`
        : 'That sign-in link has expired. Open it again from the app, or sign in below.', true);
    });
}

// ------------------------------------------------------------------ sign in
$('[data-action="google"]').addEventListener('click', () => signInWithPopup(auth, new GoogleAuthProvider()).catch((e) => say(explain(e), true)));
let creating = false;
$('[data-action="mode"]').addEventListener('click', () => {
  creating = !creating;
  $('[data-submit]').textContent = creating ? 'Create free account' : 'Sign in';
  $('[data-action="mode"]').textContent = creating ? 'Already have an account? Sign in' : 'New here? Create a free account';
  $('[data-action="reset"]').hidden = creating;
  $('[data-form="email"] [name="password"]').autocomplete = creating ? 'new-password' : 'current-password';
  say('');
});
$('[data-form="email"]').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  const email = String(f.get('email')).trim();
  const password = String(f.get('password'));
  try {
    if (creating) {
      if (password.length < 8) return say('Use a password of at least 8 characters.', true);
      const { user } = await createUserWithEmailAndPassword(auth, email, password);
      sendEmailVerification(user, { url: 'https://returnguards.com/account.html' }).catch(() => {});
      say('Welcome! We sent you an email to confirm your address.');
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
$$('[data-action="signout"]').forEach((b) => b.addEventListener('click', () => signOut(auth)));

// ------------------------------------------------------------------ tabs
const TABS = ['overview', 'copilot', 'purchases', 'money', 'plan', 'invite', 'email', 'settings'];
const loaded = new Set();
function openTab(name, push = true) {
  if (!TABS.includes(name)) name = 'overview';
  $$('[data-tab]').forEach((a) => a.setAttribute('aria-selected', String(a.dataset.tab === name)));
  $$('[data-panel]').forEach((p) => (p.hidden = p.dataset.panel !== name));
  if (push && location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
  if (auth.currentUser && !loaded.has(name)) {
    loaded.add(name);
    ({ invite: loadInvite, email: loadInbox, copilot: () => cop.refreshAllowance() })[name]?.();
  }
}
$$('[data-tab], [data-tab-link]').forEach((a) => a.addEventListener('click', (ev) => {
  ev.preventDefault();
  openTab(a.dataset.tab || a.dataset.tabLink);
  if (window.innerWidth < 860) $('.dash-main').scrollIntoView({ behavior: 'smooth', block: 'start' });
}));
window.addEventListener('hashchange', () => openTab(location.hash.slice(1), false));

// ------------------------------------------------------------------ state
let unsubs = [];
let entitlement = null;
let planLoaded = false;
let receipts = [];
let savings = [];
let bonus = 0;

onAuthStateChanged(auth, (user) => {
  unsubs.forEach((u) => u());
  unsubs = [];
  entitlement = null;
  planLoaded = false;
  receipts = [];
  savings = [];
  loaded.clear();
  say('');
  if (!user) return pendingLogin ? show('loading') : show('out');
  pendingLogin = null;
  if (user.isAnonymous) {
    signOut(auth);
    return show('out');
  }
  renderProfile(user);
  show('in');
  renderPlan();
  openTab(location.hash.slice(1) || 'overview', false);
  unsubs.push(onSnapshot(doc(db, 'entitlements', user.uid), (snap) => {
    entitlement = snap.exists() ? snap.data() : null;
    planLoaded = true;
    renderPlan();
  }, () => renderPlan()));
  unsubs.push(onSnapshot(doc(db, 'rewards', user.uid), (snap) => {
    bonus = snap.exists() ? Number(snap.data().copilotBonus || 0) : 0;
    renderPlan();
  }, () => {}));
  loadPurchases(user.uid);
  loadPrefs(user.uid);
});

// ------------------------------------------------------------------ profile
function renderProfile(user) {
  const name = user.displayName || (user.email || '').split('@')[0] || 'there';
  field('name', user.displayName || 'Your account');
  field('firstName', name.split(' ')[0]);
  field('email', user.email || '');
  field('initials', name.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || 'R');
  const names = { 'google.com': 'Google', password: 'Email and password', 'apple.com': 'Apple', 'facebook.com': 'Facebook' };
  field('providers', user.providerData.map((p) => names[p.providerId] || p.providerId).join(', ') || 'Email');
  field('since', date(user.metadata.creationTime));
  $('[data-form="profile"] [name="name"]').value = user.displayName || '';
  const hasPassword = user.providerData.some((p) => p.providerId === 'password');
  $('[data-action="password"]').hidden = !hasPassword;
  $('[data-when="needsPassword"]').hidden = !hasPassword || user.providerData.some((p) => p.providerId === 'google.com');
}

$('[data-form="profile"]').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const name = String(new FormData(ev.target).get('name')).trim().slice(0, 60);
  try {
    await updateProfile(auth.currentUser, { displayName: name || null });
    renderProfile(auth.currentUser);
    say('Name saved.');
  } catch (e) {
    say(explain(e), true);
  }
});
$('[data-action="password"]').addEventListener('click', () => sendPasswordResetEmail(auth, auth.currentUser.email)
  .then(() => say(`We sent a reset link to ${auth.currentUser.email}.`)).catch((e) => say(explain(e), true)));

// ------------------------------------------------------------------ purchases + overview
const isDone = (r) => ['returned', 'resolved'].includes(r.status);
const warrantyEnd = (r) => [r.warrantyExpiration, r.manufacturerWarrantyExpiration, ...(r.itemWarranties || []).map((w) => w.warrantyExpiration)]
  .filter(Boolean).sort().pop() || null;
const returnOpen = (r) => !isDone(r) && daysLeft(r.returnDeadline) !== null && daysLeft(r.returnDeadline) >= 0;
const underWarranty = (r) => !isDone(r) && warrantyEnd(r) && new Date(warrantyEnd(r)) > new Date();
const itemText = (r) => (Array.isArray(r.items) ? r.items : []).filter(Boolean).join(', ');

async function loadPurchases(uid) {
  try {
    const [rs, ss] = await Promise.all([
      getDocs(collection(db, 'users', uid, 'receipts')),
      getDocs(collection(db, 'users', uid, 'savings')).catch(() => ({ docs: [] })),
      help.load(uid).catch(() => {}),
      cop.load(uid).catch(() => {}),
    ]);
    if (auth.currentUser?.uid !== uid) return;
    receipts = rs.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => String(b.purchaseDate).localeCompare(String(a.purchaseDate)));
    savings = ss.docs.map((d) => d.data());
  } catch {
    receipts = [];
  }
  renderOverview();
  renderPurchases();
  help.renderTab();
  help.sync().catch(() => {});
  cop.after().catch(() => {});
}

/** Amounts per currency, shown as the largest one plus "+ n more". */
function totals(list, amountOf) {
  const t = {};
  list.forEach((x) => {
    const a = Number(amountOf(x)) || 0;
    if (a > 0) t[x.currency || 'USD'] = (t[x.currency || 'USD'] || 0) + a;
  });
  const [main, ...rest] = Object.entries(t).sort((a, b) => b[1] - a[1]);
  if (!main) return money(0, receipts[0]?.currency || 'USD');
  return money(main[1], main[0]) + (rest.length ? ` +${rest.length}` : '');
}

function renderOverview() {
  const open = receipts.filter(returnOpen);
  const soon = open.filter((r) => daysLeft(r.returnDeadline) <= 7);
  const warr = receipts.filter(underWarranty);
  field('openReturns', String(open.length));
  field('openReturnsNote', soon.length ? `${soon.length} closing this week` : open.length ? 'none closing this week' : 'nothing to return');
  field('warranties', String(warr.length));
  const nextWarr = warr.map(warrantyEnd).sort()[0];
  field('warrantiesNote', nextWarr ? `next ends ${short(nextWarr)}` : 'add receipts to track');
  const protectedSet = new Set([...open, ...warr]);
  field('protected', totals([...protectedSet], (r) => r.total));
  field('saved', totals(savings, (s) => s.amount));
  field('savedNote', savings.length ? `${savings.length} win${savings.length === 1 ? '' : 's'} recorded` : 'refunds and price drops');

  const events = [];
  open.forEach((r) => events.push({ r, when: r.returnDeadline, label: 'Return by' }));
  warr.forEach((r) => {
    const end = warrantyEnd(r);
    if (daysLeft(end) <= 90) events.push({ r, when: end, label: 'Warranty ends' });
  });
  events.push(...help.events());
  events.sort((a, b) => String(a.when).localeCompare(String(b.when)));
  const ul = $('[data-list="upcoming"]');
  ul.innerHTML = events.slice(0, 6).map(({ r, when, label, tone: fixed }) => {
    const d = daysLeft(when);
    const tone = fixed || (d <= 3 ? 'urgent' : d <= 7 ? 'soon' : '');
    return `<li data-open="${esc(r.id)}" tabindex="0"><span class="dash-store">${esc(r.store || 'Purchase')}</span><span class="muted">${esc(itemText(r)).slice(0, 60)}</span>
      <span class="dash-when ${tone}">${label} ${short(when)} · ${d === 0 ? 'today' : `${d} day${d === 1 ? '' : 's'}`}</span></li>`;
  }).join('') || `<li class="dash-empty">${receipts.length ? 'Nothing due in the next 90 days.' : 'No purchases yet. Click <strong>+ Add a receipt</strong> to add your first one.'}</li>`;
}

let filter = 'all';
$$('[data-filter]').forEach((b) => b.addEventListener('click', () => {
  filter = b.dataset.filter;
  $$('[data-filter]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  renderPurchases();
}));
$('[data-input="search"]').addEventListener('input', () => renderPurchases());

function renderPurchases() {
  const q = $('[data-input="search"]').value.trim().toLowerCase();
  const list = receipts.filter((r) => (filter === 'all' || (filter === 'open' && returnOpen(r)) || (filter === 'warranty' && underWarranty(r)) || (filter === 'done' && isDone(r)))
    && (!q || `${r.store} ${itemText(r)} ${r.category || ''}`.toLowerCase().includes(q)));
  field('purchaseCount', receipts.length ? `${receipts.length} in total` : '');
  $('[data-list="purchases"]').innerHTML = list.map((r) => {
    const d = daysLeft(r.returnDeadline);
    const ret = isDone(r) ? '<span class="tag">Returned</span>'
      : d === null ? '–'
        : d < 0 ? `<span class="muted">${short(r.returnDeadline)}</span>`
          : `<span class="tag ${d <= 3 ? 'urgent' : d <= 7 ? 'soon' : 'ok'}">${short(r.returnDeadline)} · ${d}d</span>`;
    const w = warrantyEnd(r);
    return `<tr data-open="${esc(r.id)}" tabindex="0" title="Open"><td><strong>${esc(r.store || 'Purchase')}</strong><small>${esc(itemText(r)).slice(0, 80)}</small></td>
      <td>${short(r.purchaseDate)}</td><td class="num">${r.total ? money(Number(r.total), r.currency) : '–'}</td>
      <td>${ret}</td><td>${w ? (new Date(w) > new Date() ? short(w) : `<span class="muted">${short(w)}</span>`) : '–'}</td></tr>`;
  }).join('') || `<tr><td colspan="5" class="dash-empty">${receipts.length ? 'No purchases match.' : 'No purchases yet. Click <strong>+ Add a receipt</strong>.'}</td></tr>`;
}

// ------------------------------------------------------------------ plan
function renderPlan() {
  const e = entitlement;
  const plan = e?.plan;
  const label = plan === 'plus' ? 'Premium+' : plan === 'premium' ? 'Premium' : 'Free';
  field('plan', label);
  field('planBadge', label);
  $$('[data-field="planBadge"]').forEach((el) => el.classList.toggle('paid', Boolean(plan)));
  let note = '';
  if (plan && e.canceling) note = `Cancelled: you keep it until ${date(e.endsAt)}.`;
  else if (plan && e.status === 'past_due') note = 'Your last payment didn\'t go through. Update your card to keep your plan.';
  else if (plan && e.status === 'trialing' && e.renewsAt) note = `Free trial: your first payment is on ${date(e.renewsAt)}. Cancel before then and you pay nothing.`;
  else if (plan && e.renewsAt) note = `Renews on ${date(e.renewsAt)}.`;
  else if (!plan) note = 'Free plan: 10 receipts and 3 Copilot checks a month.';
  if (plan === 'premium') note += ' Want Premium+ instead? Write to us from the Support page and we\'ll switch it, so you\'re never billed twice.';
  field('planNote', note.trim());
  field('bonus', String(bonus));
  $('[data-when="copilotBonus"]').hidden = !bonus || plan === 'plus';
  $('[data-when="promo"]').hidden = plan === 'plus';
  $('[data-action="portal"]').hidden = !e?.customerId;
  // A second checkout would start a second subscription: subscribers don't see the plans.
  $$('[data-when="upgrade"]').forEach((el) => (el.hidden = Boolean(plan)));
}

// ------------------------------------------------------------------ invite
const inviteLink = (code) => `https://play.google.com/store/apps/details?id=com.returnguards.app&referrer=rg_${code}`;
let invite = null;
async function loadInvite() {
  try {
    const { code, friends } = await call('referralCode');
    invite = code;
    field('inviteCode', code);
    $('[data-field-value="inviteLink"]').value = inviteLink(code);
    field('inviteStats', friends
      ? `${friends} friend${friends === 1 ? '' : 's'} joined with your code. You have ${bonus} extra Copilot check${bonus === 1 ? '' : 's'}.`
      : 'No friends have joined yet. Send your link to someone who shops online a lot.');
  } catch {
    loaded.delete('invite');
    field('inviteStats', 'Your code isn\'t available right now. Try again in a minute.');
  }
}
$('[data-action="shareInvite"]').addEventListener('click', async () => {
  if (!invite) return;
  const text = `I use ReturnGuards to check products before I buy and never miss a return deadline. Use my code ${invite} and we both get ${REWARD} free Copilot checks:`;
  if (navigator.share) {
    navigator.share({ title: 'ReturnGuards', text, url: inviteLink(invite) }).catch(() => {});
  } else {
    await navigator.clipboard.writeText(`${text} ${inviteLink(invite)}`);
    say('Invite copied. Paste it in a message to a friend.');
  }
});

// ------------------------------------------------------------------ email receipts
function renderSenders(senders = []) {
  const me = (auth.currentUser?.email || '').toLowerCase();
  $('[data-list="senders"]').innerHTML = senders.map((s) => {
    const email = typeof s === 'string' ? s : s.email;
    return `<li><span>${esc(email)}</span>${email === me ? '<span class="muted">your account</span>'
      : `<button class="linkish" type="button" data-remove-sender="${esc(email)}">Remove</button>`}</li>`;
  }).join('') || '<li class="dash-empty">Your account email is added automatically once it\'s verified.</li>';
}
async function loadInbox(rotate = false) {
  try {
    const r = await call('inboxAddress', rotate ? { rotate: true } : {});
    field('inboxAddress', r.address);
    field('sharedAddress', r.shared);
    renderSenders(r.senders);
    if (rotate) say('New address ready. The old one no longer works.');
  } catch {
    loaded.delete('email');
    field('inboxAddress', 'Not available right now');
  }
}
$('[data-action="rotateInbox"]').addEventListener('click', () => {
  if (confirm('Get a new private address? The old one stops working right away.')) loadInbox(true);
});
$('[data-list="senders"]').addEventListener('click', async (ev) => {
  const email = ev.target.closest('[data-remove-sender]')?.dataset.removeSender;
  if (!email) return;
  try {
    renderSenders((await call('inboxSenders', { remove: email })).senders);
  } catch {
    say('Couldn\'t remove that address. Try again.', true);
  }
});

$$('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
  const text = $(`[data-field="${b.dataset.copy}"]`).textContent.trim();
  if (!text || text.includes('…') || text.includes('·')) return;
  await navigator.clipboard.writeText(text);
  b.textContent = 'Copied';
  setTimeout(() => (b.textContent = 'Copy'), 1500);
}));

// ------------------------------------------------------------------ export
function download(name, type, content) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const stamp = () => new Date().toISOString().slice(0, 10);
$('[data-action="exportCsv"]').addEventListener('click', () => {
  const cols = ['store', 'items', 'purchaseDate', 'total', 'currency', 'returnDeadline', 'warrantyUntil', 'status', 'category', 'country', 'receiptNumber'];
  const cell = (v) => {
    const s = String(v ?? '');
    // Quote everything; neutralise spreadsheet formulas in shop-supplied text.
    return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  };
  const rows = receipts.map((r) => [r.store, itemText(r), (r.purchaseDate || '').slice(0, 10), r.total, r.currency,
    (r.returnDeadline || '').slice(0, 10), (warrantyEnd(r) || '').slice(0, 10), r.status || 'active', r.category, r.country, r.receiptNumber]);
  download(`returnguards-purchases-${stamp()}.csv`, 'text/csv;charset=utf-8', `﻿${[cols, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}`);
});
$('[data-action="exportJson"]').addEventListener('click', () => {
  const u = auth.currentUser;
  const data = {
    exportedAt: new Date().toISOString(),
    account: { email: u.email, name: u.displayName, createdAt: u.metadata.creationTime },
    plan: entitlement, purchases: receipts, savings,
  };
  download(`returnguards-export-${stamp()}.json`, 'application/json', JSON.stringify(data, null, 2));
});

// ------------------------------------------------------------------ delete account
$('[data-form="delete"]').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  const f = new FormData(form);
  if (String(f.get('confirm')).trim() !== 'DELETE') return say('Type DELETE in capitals to confirm.', true);
  const user = auth.currentUser;
  const button = $('button[type="submit"]', form);
  button.disabled = true;
  try {
    // The server only deletes for a fresh sign-in, so confirm who this is first.
    if (user.providerData.some((p) => p.providerId === 'google.com')) {
      await reauthenticateWithPopup(user, new GoogleAuthProvider());
    } else {
      const password = String(f.get('password') || '');
      if (!password) throw Object.assign(new Error(), { code: 'need-password' });
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
    }
    await user.getIdToken(true);
    await call('deleteAccount', { confirm: 'DELETE' });
    await signOut(auth).catch(() => {});
    form.reset();
    say('Your account and data have been deleted. Thanks for trying ReturnGuards.');
  } catch (e) {
    const key = e?.message;
    if (e?.code === 'need-password') say('Enter your password to confirm.', true);
    else if (key === 'active-subscription') {
      say('Cancel your subscription first (Plan & billing → Change card, invoices or cancel), so you aren\'t charged again. Then delete your account.', true);
    } else if (key === 'recent-login') say('Please sign in again and retry.', true);
    else say(explain(e), true);
  } finally {
    button.disabled = false;
  }
});

// ------------------------------------------------------------------ edit a purchase
// Writes straight to users/{uid}/receipts/{id} with a new modifiedAt, so the app takes the change the
// next time it starts (its sync keeps whichever copy changed last) and re-plans its reminders.
const dialog = $('[data-dialog="edit"]');
const editForm = $('[data-form="edit"]');
// Local calendar day (the app stores local times), as yyyy-mm-dd for <input type="date">.
const dayValue = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fromDay = (v, keepIso) => {
  if (!v) return null;
  if (keepIso && dayValue(keepIso) === v) return keepIso; // unchanged: keep the exact time the app stored
  return new Date(`${v}T12:00:00`).toISOString();
};
let editing = null;

function openEdit(id) {
  const r = receipts.find((x) => x.id === id);
  if (!r) return;
  editing = r;
  const f = editForm.elements;
  f.store.value = r.store || '';
  f.items.value = itemText(r);
  f.total.value = r.total ?? '';
  field('editCurrency', r.currency || 'USD');
  f.purchaseDate.value = dayValue(r.purchaseDate);
  f.returnDeadline.value = dayValue(r.returnDeadline);
  f.warranty.value = dayValue(warrantyEnd(r));
  f.status.value = ['return_pending', 'returned'].includes(r.status) ? r.status : 'active';
  field('editMsg', '');
  dialog.showModal();
}
['purchases', 'upcoming', 'drops', 'savings', 'alerts'].forEach((list) => {
  $(`[data-list="${list}"]`).addEventListener('click', (ev) => {
    const id = ev.target.closest('[data-open]')?.dataset.open;
    if (id) rc.openDetail(id);
  });
  $(`[data-list="${list}"]`).addEventListener('keydown', (ev) => {
    const id = ev.target.closest('[data-open]')?.dataset.open;
    if (id && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); rc.openDetail(id); }
  });
});

// ------------------------------------------------------------------ add / open / delete receipts (receipts.js)
const h = { $, $$, esc, money, short, daysLeft, warrantyEnd, itemText, isDone, say, field };
const changed = () => { renderOverview(); renderPurchases(); help.renderTab(); cop.render(); };
const rc = initReceipts({
  app, auth, db, functions, h,
  receipts: () => receipts,
  plan: () => entitlement?.plan || null,
  add: (r) => { receipts.unshift(r); receipts.sort((a, b) => String(b.purchaseDate).localeCompare(String(a.purchaseDate))); changed(); help.sync().catch(() => {}); },
  remove: (id) => { receipts = receipts.filter((x) => x.id !== id); changed(); },
  changed,
  openEdit: (id) => openEdit(id),
  extras: (r) => cop.detailHtml(r) + help.detailHtml(r),
  onExtra: async (act, r, el) => { if (!(await cop.detailAction(act, r, el))) help.detailAction(act, r); },
});
const help = initHelp({
  auth, db, functions, h,
  receipts: () => receipts,
  savings: () => savings,
  setSavings: (list) => { savings = list; changed(); },
  changed,
  openDetail: (id) => rc.openDetail(id),
  openTab: (name) => openTab(name),
  counterView: (r) => rc.counterView(r),
});
const cop = initCopilotTab({
  auth, db, functions, h,
  receipts: () => receipts,
  changed,
  openDetail: (id) => rc.openDetail(id),
  openTab: (name) => openTab(name),
});
$$('[data-action="closeEdit"]').forEach((b) => b.addEventListener('click', () => dialog.close()));

editForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const r = editing;
  const f = editForm.elements;
  const store = f.store.value.trim();
  const total = Number(String(f.total.value).replace(',', '.'));
  if (!store) return field('editMsg', 'Add the store name.');
  if (!Number.isFinite(total) || total < 0) return field('editMsg', 'The total should be a number.');
  if (!f.purchaseDate.value || !f.returnDeadline.value) return field('editMsg', 'Add the purchase date and return date.');
  const now = new Date().toISOString();
  const items = f.items.value.split(',').map((x) => x.trim()).filter(Boolean);
  const changes = {
    store,
    items: items.length ? items : (r.items || []),
    total,
    purchaseDate: fromDay(f.purchaseDate.value, r.purchaseDate),
    returnDeadline: fromDay(f.returnDeadline.value, r.returnDeadline),
    modifiedAt: now,
  };
  // The field shows the latest warranty (store or manufacturer); only a changed date is written.
  if (f.warranty.value !== dayValue(warrantyEnd(r))) {
    changes.warrantyExpiration = fromDay(f.warranty.value);
    if (!changes.warrantyExpiration) changes.manufacturerWarrantyExpiration = null;
    changes.warrantyMonths = changes.warrantyExpiration
      ? Math.max(0, Math.round((new Date(changes.warrantyExpiration) - new Date(changes.purchaseDate)) / (30.44 * DAY)))
      : null;
  }
  const status = f.status.value === 'active' ? (r.status === 'resolved' ? 'resolved' : 'active') : f.status.value;
  if (status !== (r.status || 'active')) {
    changes.status = status;
    changes.statusUpdatedAt = now;
  }
  const button = $('button[type="submit"]', editForm);
  button.disabled = true;
  try {
    await updateDoc(doc(db, 'users', auth.currentUser.uid, 'receipts', r.id), changes);
    Object.assign(r, changes);
    dialog.close();
    renderOverview();
    renderPurchases();
    say(`Saved. Your phone picks up the change the next time you open the app.`);
  } catch {
    field('editMsg', 'Couldn\'t save. Check your connection and try again.');
  } finally {
    button.disabled = false;
  }
});

// ------------------------------------------------------------------ weekly summary email
const weeklyBox = $('[data-input="weekly"]');
async function loadPrefs(uid) {
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    weeklyBox.checked = snap.exists() ? snap.data().weeklySummary !== false : true;
  } catch {
    weeklyBox.checked = true;
  }
}
weeklyBox.addEventListener('change', async () => {
  try {
    await setDoc(doc(db, 'users', auth.currentUser.uid), { weeklySummary: weeklyBox.checked }, { merge: true });
    say(weeklyBox.checked ? 'Weekly summary on.' : 'Weekly summary off. You won\'t get it anymore.');
  } catch {
    weeklyBox.checked = !weeklyBox.checked;
    say('Couldn\'t save that. Try again.', true);
  }
});
$('[data-action="weeklyPreview"]').addEventListener('click', async (ev) => {
  const b = ev.currentTarget;
  b.disabled = true;
  try {
    const { result } = await call('weeklySummaryPreview');
    say({
      email: `Sent to ${auth.currentUser.email}. Check your inbox.`,
      nothing: 'Nothing is due in the next week or warranty ending this month, so there\'s nothing to send right now.',
      'email-off': 'The weekly email is starting soon. Your setting is saved.',
      'no-email': 'Your account has no email address to send to.',
    }[result] || 'Done.', result === 'no-email');
  } catch (e) {
    say(e?.message === 'wait' ? 'Wait a minute before sending another preview.' : 'Couldn\'t send it right now.', true);
  } finally {
    b.disabled = false;
  }
});

// ------------------------------------------------------------------ checkout (Paddle)
const params = new URLSearchParams(location.search);
const wanted = ['premium', 'plus'].includes(params.get('buy')) ? params.get('buy') : null;
if (wanted && !location.hash) history.replaceState(null, '', `${location.pathname}${location.search}#plan`);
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
      history.replaceState(null, '', 'account.html#plan');
      if (!entitlement?.plan) openCheckout(wanted);
    }, 300);
  }
}

$('[data-action="portal"]').addEventListener('click', async (ev) => {
  const b = ev.currentTarget;
  b.disabled = true;
  try {
    const data = await call('paddlePortal');
    if (data?.url) window.location.href = data.url;
  } catch (e) {
    say(e?.message || 'The billing page isn\'t available right now.', true);
  } finally {
    b.disabled = false;
  }
});
