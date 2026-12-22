// Copilot in the account (account.html#copilot): the shared Copilot check (copilot-core.js) plus what the app keeps
// around it: the history of checks (users/{uid}/copilotHistory), price watches (users/{uid}/priceWatches, checked
// when the dashboard opens, at most once a day each, for 60 days, like lib/services/price_watch.dart) and safety
// recalls on purchases (users/{uid}/recalls + recallChecks, like lib/services/recall_service.dart: CPSC brand
// search, then Gemini decides per item whether a recall really covers it).
import { doc, setDoc, updateDoc, deleteDoc, collection, getDocs } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { createCopilot, offersPrompt, goodOffers, countryName, localName, cpscSearch, judgeRecalls } from './copilot-core.js?v=20261223b';

const DAY = 86400000;
const WATCH_DAYS = 60;
const WATCH_CHECKS_PER_VISIT = 3;
const RECALL_JUDGES_PER_VISIT = 12;

export function initCopilotTab(ctx) {
  const { auth, db, functions, h } = ctx;
  const { $, esc, money, short, say, field } = h;
  const uid = () => auth.currentUser?.uid;
  const panel = $('[data-panel="copilot"]');
  const cpSay = (text, bad = false) => { const el = $('[data-cp-msg]', panel); el.textContent = text || ''; el.classList.toggle('bad', bad); };

  let history = [];
  let watches = [];
  let recalls = [];
  let judged = {}; // receiptId -> { itemKey: [recallIds] }

  const watchId = (name, country) => `${String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 80)}_${country || 'US'}`;
  const watching = (r) => watches.find((w) => w.id === watchId(r.name, r.country));
  const lowest = (r) => [r.cheaperPrice, r.price, ...(r.offers || []).map((o) => o.price)].filter((v) => typeof v === 'number' && v > 0).sort((a, b) => a - b)[0] ?? null;

  const copilot = createCopilot(panel, {
    functions,
    say: cpSay,
    setLeft: (t) => field('cpLeft', t),
    warrantyNote: 'Many credit cards add extra warranty: <a href="#money" data-tab-link="money">add your cards</a> to see which of yours do.',
    actions: (r) => {
      const w = watching(r);
      const low = lowest(r);
      return `<div class="dash-row">${w ? `<span class="tag ok">Watching the price ✓</span> <button class="linkish" type="button" data-cpa="unwatch" data-id="${esc(w.id)}">Stop</button>`
        : low != null ? `<button class="btn btn-primary btn-sm" type="button" data-cpa="watch">Watch the price</button><span class="muted small">We check it every day for ${WATCH_DAYS} days and tell you here when it drops under ${esc(money(low, r.currency))}.</span>`
          : '<span class="muted small">Saved to your history below.</span>'}</div>`;
    },
    onUpdate: (r) => saveHistory(r),
  });

  async function load(id) {
    history = []; watches = []; recalls = []; judged = {};
    const get = (name) => getDocs(collection(db, 'users', id, name)).catch(() => ({ docs: [] }));
    const [hs, ws, rs, js] = await Promise.all([get('copilotHistory'), get('priceWatches'), get('recalls'), get('recallChecks')]);
    if (uid() !== id) return;
    history = hs.docs.map((d) => d.data()).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    watches = ws.docs.map((d) => ({ id: d.id, ...d.data() }));
    recalls = rs.docs.map((d) => ({ key: d.id, ...d.data() }));
    js.docs.forEach((d) => (judged[d.id] = d.data().items || {}));
  }

  // ---------------------------------------------------------------- history
  async function saveHistory(r) {
    const { recalls: found, fromPhoto, ...rest } = r;
    const entry = { ...rest, recallCount: found.length };
    history = [entry, ...history.filter((x) => x.id !== r.id)];
    render();
    await setDoc(doc(db, 'users', uid(), 'copilotHistory', r.id), entry).catch(() => {});
    // Keep the last 30, like the app.
    const extra = history.slice(30);
    if (extra.length) {
      history = history.slice(0, 30);
      extra.forEach((x) => deleteDoc(doc(db, 'users', uid(), 'copilotHistory', x.id)).catch(() => {}));
    }
  }

  // ---------------------------------------------------------------- price watches
  async function watch(r) {
    const target = lowest(r);
    if (target == null) return;
    const w = {
      id: watchId(r.name, r.country), name: r.name, brand: r.brand || null, category: r.category || 'other', store: r.store || '',
      country: r.country || 'US', currency: r.currency || r.offers?.[0]?.currency || 'USD', target, startPrice: target,
      createdAt: new Date().toISOString(), lastChecked: new Date().toISOString(), drop: null,
    };
    await setDoc(doc(db, 'users', uid(), 'priceWatches', w.id), w);
    watches = [...watches.filter((x) => x.id !== w.id), w];
    say(`Watching ${r.name}. We check the price every day when you open your account.`);
    render();
  }
  async function unwatch(id) {
    await deleteDoc(doc(db, 'users', uid(), 'priceWatches', id)).catch(() => {});
    watches = watches.filter((x) => x.id !== id);
    render();
  }

  /** Due watches, at most once a day each; a drop of 3% or more under the target is kept to show (PriceWatchService.checkDue). */
  async function checkWatches() {
    const now = Date.now();
    for (const w of watches.filter((x) => now - new Date(x.createdAt) >= WATCH_DAYS * DAY)) await unwatch(w.id);
    const due = watches.filter((w) => !w.lastChecked || now - new Date(w.lastChecked) >= 20 * 3600000).slice(0, WATCH_CHECKS_PER_VISIT);
    for (const w of due) {
      try {
        const d = await copilot.ai.perplexity('fast', offersPrompt(w.name, countryName(w.country), w.store, null, w.currency));
        const best = goodOffers(d).filter((o) => !o.currency || o.currency === w.currency).sort((a, b) => a.price - b.price)[0];
        const changes = { lastChecked: new Date().toISOString(), lastPrice: best?.price ?? null, lastStore: best?.store ?? null, lastUrl: best?.url ?? null };
        if (best && best.price <= w.target * 0.97) {
          changes.drop = { from: w.target, price: best.price, store: best.store, url: best.url, at: new Date().toISOString() };
          changes.target = best.price;
        }
        await updateDoc(doc(db, 'users', uid(), 'priceWatches', w.id), changes);
        Object.assign(w, changes);
        render();
      } catch { /* tried again next visit */ }
    }
  }

  // ---------------------------------------------------------------- recalls on purchases
  const itemKey = (item) => String(item).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60);
  /** The brand to search for: from the warranty lookup, the receipt, or the item name (RecallService._brandFor). */
  function brandFor(r, item) {
    const w = (r.itemWarranties || []).find((x) => x.itemName === item && String(x.manufacturer || '').trim().length >= 2);
    if (w) return w.manufacturer.trim();
    if ((r.items || []).length === 1 && String(r.manufacturer || '').trim().length >= 2) return r.manufacturer.trim();
    const first = String(item).trim().split(/\s+/)[0].replace(/[^A-Za-z0-9&-]/g, '');
    return first.length >= 3 && /[A-Za-z]/.test(first) ? first : null;
  }

  async function checkRecalls() {
    const id = uid();
    const stamp = `rgRecallCheck_${id}`;
    if (Date.now() - Number(localStorage.getItem(stamp) || 0) < 20 * 3600000) return;
    const cutoff = Date.now() - 3 * 365 * DAY;
    const list = ctx.receipts().filter((r) => !['food', 'service'].includes(r.receiptType) && new Date(r.purchaseDate) > cutoff);
    let judges = 0;
    let complete = true;
    for (const r of list) {
      for (const item of (r.items || []).filter(Boolean)) {
        if (uid() !== id) return;
        const brand = brandFor(r, item);
        if (!brand) continue;
        try {
          const since = new Date(new Date(r.purchaseDate).getTime() - 3 * 365 * DAY).toISOString();
          const candidates = (await cpscSearch(brand)).filter((c) => !c.date || c.date > since).slice(0, 10);
          const done = new Set((judged[r.id] || {})[itemKey(item)] || []);
          const fresh = candidates.filter((c) => !done.has(c.id));
          if (!fresh.length) continue;
          if (judges >= RECALL_JUDGES_PER_VISIT) { complete = false; continue; }
          judges++;
          const v = await judgeRecalls(copilot.ai, item, brand, r.store, String(r.purchaseDate).slice(0, 10), fresh);
          judged[r.id] = { ...(judged[r.id] || {}), [itemKey(item)]: [...done, ...fresh.map((c) => c.id)] };
          await setDoc(doc(db, 'users', id, 'recallChecks', r.id), { items: judged[r.id] });
          for (const c of fresh.filter((x) => v[x.id] === 'yes' || v[x.id] === 'possible')) {
            const key = `${r.id}_${c.id}`;
            if (recalls.some((m) => m.key === key)) continue;
            const m = { receiptId: r.id, item, recallId: c.id, title: c.title, url: c.url, verdict: v[c.id], hazard: c.hazard, remedy: c.remedy, recallDate: c.date, foundAt: new Date().toISOString(), dismissed: false };
            await setDoc(doc(db, 'users', id, 'recalls', key), m);
            recalls.push({ key, ...m });
            ctx.changed();
          }
        } catch { complete = false; }
      }
    }
    if (complete) localStorage.setItem(stamp, String(Date.now()));
  }

  const liveRecalls = () => recalls.filter((m) => !m.dismissed && ctx.receipts().some((r) => r.id === m.receiptId));

  function detailHtml(r) {
    const list = liveRecalls().filter((m) => m.receiptId === r.id);
    if (!list.length) return '';
    return list.map((m) => `<div class="assist-note bad recall-note"><strong>🛑 ${m.verdict === 'yes' ? 'Safety recall' : 'Possible safety recall'}: ${esc(m.item)}</strong>
      <span>${esc(m.title)}</span>${m.hazard ? `<span>Hazard: ${esc(m.hazard)}</span>` : ''}${m.remedy ? `<span>What to do: ${esc(m.remedy)}</span>` : ''}
      <span class="dash-row">${/^https:/.test(m.url || '') ? `<a href="${esc(m.url)}" target="_blank" rel="noopener">Read the recall</a>` : ''}<button class="linkish" type="button" data-h="recallNo" data-key="${esc(m.key)}">Not my product</button></span></div>`).join('');
  }
  async function detailAction(act, r, el) {
    if (act !== 'recallNo') return false;
    const key = el?.dataset.key;
    const m = recalls.find((x) => x.key === key);
    if (m) {
      m.dismissed = true;
      await updateDoc(doc(db, 'users', uid(), 'recalls', key), { dismissed: true }).catch(() => {});
      ctx.changed();
      ctx.openDetail(r.id);
    }
    return true;
  }

  // ---------------------------------------------------------------- rendering
  function render() {
    copilot.renderActions();
    $('[data-list="watches"]').innerHTML = watches.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map((w) => {
      const daysLeft = Math.max(0, WATCH_DAYS - Math.floor((Date.now() - new Date(w.createdAt)) / DAY));
      return `<li class="watch-row${w.drop ? ' drop' : ''}"><div><strong>${esc(w.name)}</strong>
        <span class="muted small">${[w.store && `at ${esc(w.store)}`, esc(localName(w.country)), `${daysLeft} days left`].filter(Boolean).join(' · ')}</span>
        ${w.drop ? `<span class="good small"><strong>Price dropped:</strong> ${esc(money(w.drop.price, w.currency))} at ${esc(w.drop.store)} (was ${esc(money(w.drop.from, w.currency))}), ${short(w.drop.at)}</span>`
          : `<span class="small">We tell you when it's under <strong>${esc(money(w.target, w.currency))}</strong>.${w.lastPrice != null ? ` Last check ${short(w.lastChecked)}: ${esc(money(w.lastPrice, w.currency))} at ${esc(w.lastStore || '')}.` : ''}</span>`}</div>
        <div class="watch-actions">${w.drop?.url ? `<button class="btn btn-primary btn-sm" type="button" data-cpa="out" data-url="${esc(w.drop.url)}">See it</button>` : ''}
        <button class="linkish" type="button" data-cpa="unwatch" data-id="${esc(w.id)}">Stop watching</button></div></li>`;
    }).join('') || '<li class="dash-empty">No price watches yet. After a check, click <strong>Watch the price</strong> and we keep an eye on it for 60 days.</li>';

    $('[data-list="cpHistory"]').innerHTML = history.map((r, i) => {
      const w = watching(r);
      return `<li class="hist-row"><div><strong>${esc(r.name)}</strong>
        <span class="muted small">${[r.store && `at ${esc(r.store)}`, esc(localName(r.country || 'US')), short(r.at)].filter(Boolean).join(' · ')}</span>
        ${r.cheaperStore ? `<span class="small"><strong class="good">Cheaper at ${esc(r.cheaperStore)}: ${esc(money(r.cheaperPrice, r.currency))}</strong>${r.price != null ? ` (you saw ${esc(money(r.price, r.currency))})` : ''}</span>`
          : r.offers?.length ? `<span class="small">From ${esc(money(Math.min(...r.offers.map((o) => o.price)), r.currency))} at ${esc(r.offers.slice().sort((a, b) => a.price - b.price)[0].store)}</span>` : ''}
        ${r.recallCount ? `<span class="small bad-text">🛑 Safety recall found</span>` : ''}</div>
        <div class="watch-actions"><button class="btn btn-ghost btn-sm" type="button" data-cpa="again" data-i="${i}">Check again</button>
        ${w ? '<span class="tag ok">Watching</span>' : lowest(r) != null ? `<button class="linkish" type="button" data-cpa="watchHist" data-i="${i}">Watch price</button>` : ''}
        <button class="linkish danger" type="button" data-cpa="forget" data-i="${i}">Remove</button></div></li>`;
    }).join('') || '<li class="dash-empty">Your checks show up here, from this page, copilot.html and this account.</li>';
    renderAlerts();
  }

  /** The overview's "Needs your attention": emails waiting (from account.js), recalls on purchases and price drops on watches. */
  function renderAlerts() {
    const items = [
      ...(ctx.extraAlerts?.() || []),
      ...liveRecalls().map((m) => { const r = ctx.receipts().find((x) => x.id === m.receiptId); return `<li data-open="${esc(m.receiptId)}" tabindex="0"><span class="dash-store">🛑 ${m.verdict === 'yes' ? 'Safety recall' : 'Possible recall'}</span><span class="muted">${esc(m.item)}${r ? ` · ${esc(r.store)}` : ''}</span><span class="dash-when urgent">Check it</span></li>`; }),
      ...watches.filter((w) => w.drop).map((w) => `<li data-cp-tab tabindex="0"><span class="dash-store">📉 Price dropped</span><span class="muted">${esc(w.name)}: ${esc(money(w.drop.price, w.currency))} at ${esc(w.drop.store)}</span><span class="dash-when good">was ${esc(money(w.drop.from, w.currency))}</span></li>`),
    ];
    const card = $('[data-when="alerts"]');
    card.hidden = !items.length;
    $('[data-list="alerts"]').innerHTML = items.join('');
  }

  panel.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-cpa]');
    if (!el) return;
    const act = el.dataset.cpa;
    const r = el.dataset.i != null ? history[Number(el.dataset.i)] : copilot.current();
    try {
      if (act === 'watch' && r) await watch(r);
      if (act === 'watchHist' && r) await watch(r);
      if (act === 'unwatch') await unwatch(el.dataset.id);
      if (act === 'out') copilot.openOut(el.dataset.url);
      if (act === 'again' && r) { copilot.run({ text: r.name, store: r.store, country: r.country }); panel.scrollIntoView({ behavior: 'smooth' }); }
      if (act === 'forget' && r) {
        history = history.filter((x) => x.id !== r.id);
        await deleteDoc(doc(db, 'users', uid(), 'copilotHistory', r.id)).catch(() => {});
        render();
      }
    } catch { say('Couldn\'t save that. Try again.', true); }
  });
  $('[data-list="alerts"]').addEventListener('click', (ev) => { if (ev.target.closest('[data-cp-tab]')) ctx.openTab('copilot'); });

  /** After the dashboard loaded: due price watches and the daily recall check run in the background. */
  async function after() {
    render();
    await checkWatches().catch(() => {});
    await checkRecalls().catch(() => {});
  }

  return { load, after, render, history: () => history, detailHtml, detailAction, refreshAllowance: () => copilot.refreshAllowance() };
}
