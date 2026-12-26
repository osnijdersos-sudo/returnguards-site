// Receipts on the website: add one (photo, PDF, the phone's camera through a QR code, or typed in),
// see one (photo, items, return policy, warranty), the returns-desk view, delete. Returns, refunds,
// price drops and card benefits inside a purchase come from help.js (ctx.extras / ctx.onExtra).
// Receipts are written in the app's own format to users/{uid}/receipts/{id} (photo in Storage at
// receipts/{uid}/{id}.jpg|pdf), so the app picks them up at its next start like any synced receipt.
// Emailed receipts (users/{uid}/inbox, from the postmarkInbound function) open in the same review: openFromEmail.
// Reading a receipt uses the app's prompt and schema (lib/services/gemini_service.dart); the return
// window follows lib/services/policy_engine.dart (printed on the receipt > the store's published
// policy > estimate, with the EU/UK 14-day minimum for online orders).
import { doc, setDoc, updateDoc, deleteDoc, arrayUnion, serverTimestamp, onSnapshot, getDocFromServer, runTransaction, deleteField } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { getStorage, ref, uploadBytes, getDownloadURL, deleteObject } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js';
import { guessCountry as sharedGuessCountry } from './copilot-core.js?v=20261223b';

const FREE_RECEIPTS = 10;
const DAY = 86400000;
const EU_UK = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU',
  'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'GB']);
const CODES = ('AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ '
  + 'DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT '
  + 'JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ '
  + 'NA NC NE NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SK SL SM SN SO SR SS ST SV SX SY SZ '
  + 'TC TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW').split(' ');

// ------------------------------------------------------------------ the app's receipt reader
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    is_receipt: { type: 'BOOLEAN', description: 'False if the image is not a purchase receipt or invoice' },
    store: { type: 'STRING', description: 'Trading name customers know' },
    country: { type: 'STRING', nullable: true, description: 'ISO 3166-1 alpha-2 country of the store, from address, phone prefix, VAT number, language or currency' },
    is_online_order: { type: 'BOOLEAN', description: 'True for web-shop order confirmations/invoices' },
    receipt_number: { type: 'STRING', nullable: true },
    purchase_date: { type: 'STRING', nullable: true, description: 'YYYY-MM-DD' },
    date_text: { type: 'STRING', nullable: true, description: 'The purchase date exactly as printed, e.g. "11/22/2026 02:41 PM"' },
    delivery_date: { type: 'STRING', description: 'YYYY-MM-DD; online orders only: the delivery or expected arrival date if stated' },
    items: { type: 'ARRAY', items: { type: 'STRING' } },
    item_prices: { type: 'ARRAY', items: { type: 'NUMBER' }, nullable: true },
    total: { type: 'NUMBER' },
    currency: { type: 'STRING', description: 'ISO currency code, e.g. EUR, USD, GBP' },
    receipt_type: { type: 'STRING', enum: ['food', 'product', 'service'] },
    category: { type: 'STRING', enum: ['food', 'travel', 'electronics', 'fuel', 'clothing', 'home', 'health', 'entertainment', 'other'] },
    printed_return_days: { type: 'INTEGER', nullable: true, description: 'Return period printed on the receipt, usually in the footer, e.g. 90 for "Returns within 90 days"' },
    printed_return_policy: { type: 'STRING', nullable: true, description: 'That printed return line, verbatim' },
    footer_text: { type: 'STRING', nullable: true, description: 'Every line printed below the total and payment lines, verbatim' },
    return_window_days: { type: 'INTEGER', nullable: true },
    warranty_months: { type: 'INTEGER', nullable: true },
    store_phone: { type: 'STRING', nullable: true },
    store_email: { type: 'STRING', nullable: true },
    store_address: { type: 'STRING', nullable: true },
    manufacturer: { type: 'STRING', nullable: true },
    card_network: { type: 'STRING', nullable: true, enum: ['Visa', 'Mastercard', 'American Express', 'Discover'], description: 'Network of the payment card, if paid by card' },
    card_last4: { type: 'STRING', nullable: true, description: 'Last 4 digits of the payment card, e.g. 8812 for ****8812' },
  },
  required: ['is_receipt', 'store', 'items', 'total', 'currency', 'receipt_type', 'category', 'is_online_order', 'purchase_date', 'date_text', 'footer_text'],
};

const today = () => new Date().toISOString().slice(0, 10);
const PROMPT = () => `You read purchase receipts (any language) and extract exactly what is printed. Today is ${today()}.

- store: the trading name customers know (e.g. "MediaMarkt", not "Media Markt Saturn Holding B.V.").
- country: ISO-2 code of the store, from the address, phone prefix (+31 = NL), VAT/BTW/USt-IdNr number, language and currency. Null if truly unknown.
- is_online_order: true for web-shop order confirmations/invoices, false for till receipts.
- delivery_date: for online orders, the delivered / arriving / expected delivery date (latest date of a range) as YYYY-MM-DD, if the message states one; otherwise leave it out.
- date_text: copy the purchase or transaction date exactly as printed, including the time if it's on the same line (e.g. "11/22/2026   02:41 PM"). For order emails, the order date. Null only if no date is printed anywhere.
- purchase_date: YYYY-MM-DD. European receipts use day-month order (03-04 = 3 April); US receipts use month/day. If the year is missing, use the most recent date that is not in the future.
- items: product names as readable text, expanding obvious till abbreviations. item_prices in the same order, positive numbers. Skip deposit, bag and discount lines.
- total: the final amount paid (TOTAAL, TOTAL, SUMME, AMOUNT DUE).
- printed_return_days / printed_return_policy: read the whole receipt, especially the footer below the total. If it states a return period, e.g. "Returns within 90 days with receipt", "Return policy: 30 days", "Retourneren binnen 14 dagen", "Umtausch innerhalb 30 Tagen", set printed_return_days to that number of days (90, 30, 14...; "1 year" = 365) and printed_return_policy to the line as printed. Null only if no return period is printed.
- footer_text: copy every line printed below the total and payment lines exactly as printed (return notes, thank-you lines, survey codes).
- store_phone / store_email / store_address: only if printed.
- receipt_type: "food" for restaurants/groceries, "service" for medical/haircuts/repairs, "product" for retail goods.
- manufacturer: the brand of the main product, if an item name contains one.
- card_network / card_last4: only if the receipt shows a card payment (e.g. "MASTERCARD ****8812" → Mastercard, 8812; "AMEX" → American Express). Never a full card number. Null for cash.
- is_receipt: false if this is not a receipt or invoice.
- return_window_days / warranty_months: your best estimate only if confident, else null. Never invent.
`;

export function initReceipts(ctx) {
  const { app, auth, db, functions, h } = ctx;
  const { $, $$, esc, money, short, daysLeft, warrantyEnd, itemText, isDone, say, field } = h;
  const storage = getStorage(app, 'gs://return-guard-fixed.firebasestorage.app');
  const call = (name, data, timeout = 70000) => httpsCallable(functions, name, { timeout })(data).then((r) => r.data);
  const uid = () => auth.currentUser?.uid;
  const shown = new Intl.DisplayNames([navigator.language || 'en'], { type: 'region' });
  const english = new Intl.DisplayNames(['en'], { type: 'region' });
  const desktop = !matchMedia('(pointer: coarse)').matches;

  // ---------------------------------------------------------------- helpers
  const dayValue = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const noon = (v) => (v ? new Date(`${v}T12:00:00`) : null); // a calendar day, stored like the website's edits
  const addDays = (d, n) => new Date(d.getTime() + n * DAY);
  const addMonths = (d, n) => { const x = new Date(d); x.setMonth(x.getMonth() + n); return x; };
  const httpsOnly = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null);
  const storeKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  // Same guess as everywhere else: last choice, then the time zone, then the browser language.
  const guessCountry = sharedGuessCountry;
  const countryOptions = (selected) => CODES.map((k) => [k, shown.of(k) || k]).sort((a, b) => a[1].localeCompare(b[1]))
    .map(([k, n]) => `<option value="${k}"${k === selected ? ' selected' : ''}>${esc(n)}</option>`).join('');

  // ---------------------------------------------------------------- allowance
  const plan = () => ctx.plan();
  const addedThisMonth = () => {
    const m = new Date().toISOString().slice(0, 7);
    return ctx.receipts().filter((r) => String(r.webAddedAt || '').startsWith(m)).length;
  };
  const left = () => (plan() ? Infinity : Math.max(0, FREE_RECEIPTS - addedThisMonth()));
  const renderAllowance = () => field('allowance', plan() ? '' : `${left()} of ${FREE_RECEIPTS} free receipts left this month. Premium has no limit.`);

  // ---------------------------------------------------------------- dialog + steps
  const dialog = $('[data-dialog="add"]');
  const form = $('[data-form="add"]');
  const step = (name) => $$('[data-step]', dialog).forEach((el) => (el.hidden = el.dataset.step !== name));
  let current = null; // { blob, type, preview, scan, policy }
  const queue = [];
  let handoff = null; // { id, unsub, seen:Set }
  let fromEmail = null; // the inbox email being reviewed: { id, from, subject, date, text, files }

  $$('[data-desktop-only]').forEach((el) => (el.hidden = !desktop && !/[?&]qr=1/.test(location.search)));
  let handoffUrl = '';
  $('[data-action="copyLink"]').addEventListener('click', async (ev) => {
    if (!handoffUrl) return;
    await navigator.clipboard.writeText(handoffUrl).catch(() => {});
    ev.target.textContent = 'Copied';
    setTimeout(() => (ev.target.textContent = 'Copy the link'), 1500);
  });
  field('dropLabel', desktop ? 'Drop a photo or PDF here, or click to choose' : 'Take a photo or choose a file');
  $('[data-input="file"]').toggleAttribute('capture', false);

  function openAdd() {
    if (!uid()) return;
    fromEmail = null;
    current = null;
    queue.length = 0;
    pickSay('');
    field('addTitle', 'Add a receipt');
    renderAllowance();
    step('pick');
    dialog.showModal();
  }
  $$('[data-action="add"]').forEach((b) => b.addEventListener('click', openAdd));
  function closeAdd() {
    endHandoff();
    dialog.close();
  }
  $$('[data-action="closeAdd"]').forEach((b) => b.addEventListener('click', closeAdd));
  dialog.addEventListener('close', endHandoff);
  $('[data-action="back"]', dialog).addEventListener('click', () => { endHandoff(); step('pick'); });

  // Files: chosen, dropped or pasted
  $('[data-input="file"]').addEventListener('change', (ev) => {
    const f = ev.target.files?.[0];
    ev.target.value = '';
    if (f) take(f);
  });
  const drop = $('[data-drop]');
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) take(f); });
  dialog.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])][0]; if (f) take(f); });

  async function take(file) {
    if (left() <= 0) return pickSay('You\'ve used this month\'s free receipts. Premium has no limit (Plan & billing).');
    pickSay('');
    try {
      const prepared = await prepare(file);
      if (!current) {
        scanNext(prepared);
      } else {
        queue.push(prepared);
        renderQueue();
      }
    } catch (e) {
      pickSay(e.message === 'too-big' ? 'That file is too large (15 MB at most).'
        : e.message === 'format' ? 'That file type can\'t be read. Use a JPEG, PNG or PDF (iPhone photos: share them as JPEG).'
          : 'Couldn\'t open that file.');
    }
  }
  const pickSay = (t) => field('pickMsg', t);
  const renderQueue = () => field('queueNote', queue.length ? `${queue.length} more waiting` : '');

  /** Photos: at most 1800 px as JPEG (sharp enough for receipt text, small to store). PDFs as they are. */
  async function prepare(file) {
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')) {
      if (file.size > 15 * 1024 * 1024) throw new Error('too-big');
      return { blob: file, type: 'application/pdf' };
    }
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
    if (!bmp) throw new Error('format');
    const scale = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return { blob, type: 'image/jpeg', preview: URL.createObjectURL(blob) };
  }
  const toBase64 = (blob) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });

  // ---------------------------------------------------------------- phone camera (QR)
  $('[data-action="phone"]').addEventListener('click', async () => {
    step('qr');
    field('qrStatus', 'Getting a code…');
    $('[data-qr]').innerHTML = '';
    try {
      const { id, token } = await call('handoffStart', {}, 20000);
      const url = `https://returnguards.com/snap.html#${id}.${token}`;
      handoffUrl = url;
      const qr = window.qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      $('[data-qr]').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
      field('qrStatus', 'Waiting for your phone…');
      const seen = new Set();
      handoff = { id, seen, unsub: null, poll: null };
      const onUpdate = async (snap) => {
        if (!snap.exists()) return;
        const d = snap.data();
        if (d.opened && !(d.files || []).length) field('qrStatus', 'Phone connected. Take the photo now.');
        for (const f of d.files || []) {
          if (seen.has(f.path)) continue;
          seen.add(f.path);
          field('qrStatus', 'Photo received…');
          try {
            const r = await call('handoffFiles', { id, path: f.path }, 60000);
            const bytes = Uint8Array.from(atob(r.data), (ch) => ch.charCodeAt(0));
            await take(new File([bytes], f.path.split('/').pop(), { type: r.type }));
          } catch {
            field('qrStatus', 'That photo didn\'t come through. Try sending it again.');
          }
        }
      };
      const docRef = doc(db, 'handoffs', id);
      handoff.unsub = onSnapshot(docRef, onUpdate, () => {});
      // Live updates can stall (sleeping laptop, flaky Wi-Fi, a background tab): also look every 4 seconds.
      handoff.poll = setInterval(() => getDocFromServer(docRef).then(onUpdate).catch(() => {}), 4000);
    } catch (e) {
      field('qrStatus', e?.message === 'too-many' ? 'Too many open codes. Wait 15 minutes and try again.' : 'Couldn\'t get a code right now. Try again.');
    }
  });
  function endHandoff() {
    if (!handoff) return;
    handoff.unsub?.();
    clearInterval(handoff.poll);
    call('handoffFiles', { id: handoff.id, close: true }, 20000).catch(() => {});
    handoff = null;
  }

  // ---------------------------------------------------------------- read the receipt
  async function gemini(model, body, timeout) {
    const r = await call('aiGemini', { model, body }, timeout);
    if (r.status !== 200) throw new Error(`status ${r.status}`);
    const data = JSON.parse(r.body);
    const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    return JSON.parse(text);
  }
  /** Like the app: the fastest model first; if it hasn't answered in 7 s the next one starts too. First answer wins. */
  function readReceipt(part) {
    const body = JSON.stringify({
      contents: [{ parts: [{ text: PROMPT() }, part] }],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json', responseSchema: SCHEMA, thinkingConfig: { thinkingLevel: 'low' } },
    });
    const models = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash'];
    return new Promise((resolve, reject) => {
      let next = 0; let running = 0; let done = false; let lastErr = null; let timer = null;
      const start = () => {
        if (done || next >= models.length) return;
        const m = models[next++];
        running++;
        clearTimeout(timer);
        timer = setTimeout(start, 7000);
        gemini(m, body, 40000).then((v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } })
          .catch((e) => { lastErr = e; running--; if (!done) { if (next < models.length) start(); else if (!running) { clearTimeout(timer); reject(lastErr); } } });
      };
      start();
    });
  }

  async function scanNext(prepared) {
    current = { ...prepared };
    field('addTitle', 'Add a receipt');
    step('scan');
    const img = $('[data-scan-preview]');
    img.hidden = !prepared.preview;
    if (prepared.preview) img.src = prepared.preview;
    field('scanStatus', fromEmail ? 'Reading the email…' : 'Reading your receipt…');
    try {
      const scan = await readReceipt(prepared.part || { inline_data: { mime_type: prepared.type, data: await toBase64(prepared.blob) } });
      if (scan.is_receipt === false) throw new Error('not-receipt');
      const cc = String(scan.country || '').toUpperCase();
      scan.country = CODES.includes(cc) ? cc : null;
      current.scan = scan;
      field('scanStatus', 'Looking up the return policy…');
      current.policy = await resolvePolicy({
        store: String(scan.store || '').trim(), country: scan.country || guessCountry(), type: scan.receipt_type, category: scan.category,
        printedDays: scan.printed_return_days, printedText: scan.printed_return_policy, estimate: scan.return_window_days, online: scan.is_online_order === true,
      });
      fillReview(scan);
      if (fromEmail) emailNote();
    } catch (e) {
      if (fromEmail) {
        // An email that can't be read: type it in from the email, or close and skip it.
        current = { ...prepared, part: null, manual: true };
        fillReview(null);
        emailNote(e.message === 'not-receipt'
          ? 'This email doesn\'t look like a receipt or order confirmation. Type the purchase in, or close this and skip the email.'
          : 'We couldn\'t read this email. Type the purchase in, or close this and try again later.');
        return;
      }
      const why = e.message === 'not-receipt' ? 'That doesn\'t look like a receipt or invoice.' : 'Couldn\'t read that receipt. Try a sharper photo.';
      pickSay(`${why} You can also type it in.`);
      current = null;
      step(handoff ? 'qr' : 'pick');
      if (handoff) field('qrStatus', `${why} Send another one, or close this and type it in.`);
      nextInQueue();
    }
  }

  // ---------------------------------------------------------------- the return policy (policy_engine.dart)
  async function resolvePolicy({ store, country, type, category, printedDays, printedText, estimate, online }) {
    let p = await storePolicyFor({ store, country, type, category, printedDays, printedText, estimate });
    if (online && EU_UK.has(country) && p.days < 14) {
      p = { ...p, days: 14, source: 'law', confidence: 'high', summary: 'As an online order you can cancel within 14 days of delivery by law, even if the store\'s own policy is shorter.' };
    }
    return p;
  }
  async function storePolicyFor({ store, country, type, category, printedDays, printedText, estimate }) {
    const printed = Number.isInteger(printedDays) && printedDays >= 0 && printedDays <= 730;
    if (printed) {
      return { days: printedDays, source: 'receipt', confidence: 'high', summary: (printedText || '').trim() || `Your receipt states a ${printedDays}-day return period.` };
    }
    if (type === 'food' || type === 'service') {
      return {
        days: 0, source: 'rule', confidence: 'medium',
        summary: type === 'food'
          ? 'Food and groceries usually can\'t be returned, but you can complain about spoiled or wrong items, ideally within a day or two.'
          : 'Services can\'t be returned, but you can ask for a fix or refund if the work wasn\'t done properly.',
      };
    }
    if (store.length >= 2) {
      try {
        const { policy: w } = await call('storePolicy', { store, country, countryName: english.of(country) || country, category: category || undefined }, 90000);
        const days = Number.isInteger(Number(w?.returnDays)) ? Number(w.returnDays) : null;
        const url = httpsOnly(w?.source);
        if (days !== null && days >= 0 && days <= 730 && url) {
          const host = (() => { try { return new URL(url).host.toLowerCase().replace(/[^a-z0-9]/g, ''); } catch { return ''; } })();
          const official = (w.sourceIsOfficial === true || (storeKey(store).length >= 3 && host.includes(storeKey(store)))) && w.variesByLocation !== true;
          return {
            days, url, source: 'web', confidence: official ? 'high' : 'medium',
            summary: String(w.policy || '').trim() || `${store} accepts returns within ${days} days.`,
            conditions: w.conditions ? String(w.conditions) : null,
            extension: w.extension && w.extension.returnBy ? w.extension : null,
            phone: w.phone || null, email: w.email || null,
          };
        }
      } catch { /* falls back to an estimate below */ }
    }
    if (Number.isInteger(estimate) && estimate > 0 && estimate <= 365) {
      return { days: estimate, source: 'estimate', confidence: 'low', summary: `Estimated ${estimate} days. We couldn't verify ${store}'s policy online, so please check before relying on it.` };
    }
    return {
      days: EU_UK.has(country) ? 14 : 30, source: 'estimate', confidence: 'low',
      summary: EU_UK.has(country)
        ? `We couldn't find ${store || 'this shop'}'s return policy online. Shops here don't have to take back items bought in store unless they're faulty, so ask the shop.`
        : `We couldn't find ${store || 'this shop'}'s return policy online. Ask the store; until then this is a cautious estimate.`,
    };
  }
  /** Best Buy and Target in the US count the day you get the product as day 1 (same rule as the app: lib/utils/return_days.dart). */
  const countsFirstDay = (store, country) => (!country || country === 'US')
    && (/\bbest ?buy\b/i.test(store || '') || /^\s*(super ?)?target(\.com)?($|[\s#,-])(?!optical)/i.test(store || ''));
  /** The last day to return: the standard window from delivery (online) or purchase, or a later holiday extension. */
  function deadlineFor(p, purchase, start, store, country) {
    const standard = addDays(start, p.days > 0 && countsFirstDay(store, country) ? p.days - 1 : p.days);
    const ext = p.extension;
    if (p.days > 0 && ext?.from && ext?.to && ext?.returnBy) {
      const from = new Date(ext.from); const to = new Date(ext.to); const by = new Date(ext.returnBy);
      const d = new Date(purchase.getFullYear(), purchase.getMonth(), purchase.getDate());
      if (d >= from && d <= to && by > standard && (by - from) / DAY <= 200) return noon(dayValue(by.toISOString()));
    }
    return standard;
  }

  // ---------------------------------------------------------------- review + save
  let deadlineEdited = false;
  function fillReview(scan) {
    const f = form.elements;
    const items = (scan?.items || []).map((x) => String(x).trim()).filter(Boolean);
    const prices = Array.isArray(scan?.item_prices) && scan.item_prices.length === items.length ? scan.item_prices : null;
    f.store.value = scan?.store || '';
    $('[data-countries]', form).innerHTML = countryOptions(scan?.country || guessCountry());
    f.items.value = items.map((it, i) => (prices && Number(prices[i]) ? `${it} ${Number(prices[i]).toFixed(2)}` : it)).join('\n');
    f.total.value = scan?.total ?? '';
    f.currency.value = String(scan?.currency || localCurrency()).toUpperCase().slice(0, 3);
    const pd = /^\d{4}-\d{2}-\d{2}$/.test(scan?.purchase_date || '') && scan.purchase_date <= today() ? scan.purchase_date : today();
    f.purchaseDate.value = pd;
    const dd = scan?.is_online_order && /^\d{4}-\d{2}-\d{2}$/.test(scan?.delivery_date || '') && scan.delivery_date >= pd
      && (noon(scan.delivery_date) - noon(pd)) / DAY <= 60 ? scan.delivery_date : '';
    f.deliveryDate.value = dd;
    f.online.checked = scan?.is_online_order === true;
    showDelivery();
    const wm = Number.isInteger(scan?.warranty_months) && scan.warranty_months > 0 ? scan.warranty_months : null;
    f.warranty.value = wm ? dayValue(addMonths(noon(pd), wm).toISOString()) : '';
    deadlineEdited = false;
    recomputeDeadline();
    const note = scan
      ? (/^\d{4}-\d{2}-\d{2}$/.test(scan.purchase_date || '') ? '' : 'We couldn\'t read the date on this receipt: check "Bought on".')
      : '';
    field('reviewNote', note);
    $('[data-field="reviewNote"]').hidden = !note;
    const box = $('[data-review-img]');
    box.innerHTML = current?.preview ? `<img src="${current.preview}" alt="Your receipt">` : current?.type === 'application/pdf' ? '<div class="add-pdf">PDF</div>' : '';
    box.hidden = !current?.blob;
    field('addMsg', '');
    renderQueue();
    field('addTitle', scan ? 'Check and save' : 'Type in your purchase');
    step('review');
  }
  const localCurrency = () => ({ US: 'USD', GB: 'GBP', CA: 'CAD', AU: 'AUD', CH: 'CHF', SE: 'SEK', DK: 'DKK', NO: 'NOK', PL: 'PLN', JP: 'JPY', IN: 'INR', MX: 'MXN', BR: 'BRL', ME: 'EUR' })[guessCountry()]
    || (EU_UK.has(guessCountry()) ? 'EUR' : 'USD');

  function recomputeDeadline() {
    const f = form.elements;
    const p = current?.policy;
    if (!p) {
      field('policyNote', 'Leave "Return by" empty and we look up the store\'s return policy when you save.');
      if (!deadlineEdited) f.returnDeadline.value = '';
      return;
    }
    const purchase = noon(f.purchaseDate.value) || new Date();
    const start = noon(f.deliveryDate.value) || purchase;
    if (!deadlineEdited) f.returnDeadline.value = dayValue(deadlineFor(p, purchase, start, f.store.value, f.country.value).toISOString());
    const src = { receipt: 'printed on your receipt', web: 'from the store\'s website', law: 'by law', rule: '', estimate: 'estimate' }[p.source];
    field('policyNote', `${p.days === 0 ? 'Usually not returnable. ' : ''}${p.summary}${src ? ` (${src})` : ''}`);
  }
  ['purchaseDate', 'deliveryDate'].forEach((n) => form.elements[n].addEventListener('change', recomputeDeadline));
  // "Delivered on" only matters for online orders (their return window starts at delivery).
  function showDelivery() {
    const on = form.elements.online.checked;
    form.elements.deliveryDate.closest('label').hidden = !on;
    if (!on) form.elements.deliveryDate.value = '';
  }
  form.elements.online.addEventListener('change', () => { showDelivery(); recomputeDeadline(); });
  form.elements.returnDeadline.addEventListener('input', () => { deadlineEdited = true; });
  // Another store, country or online/in-store: look the policy up again (cached on the server, so usually instant).
  let relook = 0;
  ['store', 'country', 'online'].forEach((n) => form.elements[n].addEventListener('change', async () => {
    const f = form.elements;
    if (f.country.value) localStorage.setItem('rgCountry', f.country.value);
    if (!current || f.store.value.trim().length < 2) return;
    const mine = ++relook;
    field('policyNote', 'Looking up the return policy…');
    const s = current.scan;
    const sameStore = s && storeKey(s.store) === storeKey(f.store.value);
    const p = await resolvePolicy({
      store: f.store.value.trim(), country: f.country.value, type: s?.receipt_type || 'product', category: s?.category,
      printedDays: sameStore ? s.printed_return_days : null, printedText: sameStore ? s.printed_return_policy : null,
      estimate: sameStore ? s.return_window_days : null, online: f.online.checked,
    });
    if (mine !== relook) return;
    current.policy = p;
    recomputeDeadline();
  }));

  $('[data-action="manual"]').addEventListener('click', () => {
    if (left() <= 0) return pickSay('You\'ve used this month\'s free receipts. Premium has no limit (Plan & billing).');
    current = { manual: true };
    fillReview(null);
  });

  /** "Headphones 249.99" -> ["Headphones", 249.99]; lines without a price keep it null. */
  function parseItems(text) {
    return text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 60).map((l) => {
      // A price needs its cents ("249.99"), so a model number at the end ("AirPods Pro 3") isn't taken for one.
      const m = l.match(/^(.*?)[\s:]+(?:[€$£]\s?)?(\d{1,7}[.,]\d{2})$/);
      return m && m[1].trim() ? [m[1].trim(), Number(m[2].replace(',', '.'))] : [l, null];
    });
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = form.elements;
    const store = f.store.value.trim();
    const total = Number(String(f.total.value).replace(/[^\d.,-]/g, '').replace(',', '.'));
    const currency = f.currency.value.trim().toUpperCase();
    if (!store) return field('addMsg', 'Add the store name.');
    if (!Number.isFinite(total) || total < 0) return field('addMsg', 'The total should be a number, e.g. 49.99.');
    if (!/^[A-Z]{3}$/.test(currency)) return field('addMsg', 'Use a 3-letter currency code, e.g. EUR or USD.');
    if (!f.purchaseDate.value) return field('addMsg', 'Add the purchase date.');
    if (left() <= 0) return field('addMsg', 'You\'ve used this month\'s free receipts. Premium has no limit (Plan & billing).');
    const purchase = noon(f.purchaseDate.value);
    const dup = ctx.receipts().find((r) => storeKey(r.store) === storeKey(store) && Math.abs(Number(r.total) - total) < 0.005
      && dayValue(r.purchaseDate) === f.purchaseDate.value);
    if (dup && !confirm(`You already have a ${store} receipt of ${money(total, currency)} from that day. Add this one anyway?`)) return;

    const button = $('button[type="submit"]', form);
    button.disabled = true;
    field('addMsg', '');
    try {
      const s = current?.scan || {};
      const country = f.country.value || null;
      const online = f.online.checked;
      let p = current?.policy;
      if (!p) {
        button.textContent = 'Looking up the return policy…';
        p = await resolvePolicy({ store, country, type: s.receipt_type || 'product', category: s.category, online });
      }
      const mail = fromEmail;
      if (mail && !(await claimEmail(mail)) && !confirm('This email was already saved, probably by the app on your phone. Save it here too?')) {
        fromEmail = null;
        ctx.emailDone?.(mail.id);
        closeAdd();
        return;
      }
      const delivery = online ? noon(f.deliveryDate.value) : null;
      const start = delivery || purchase;
      const returnBy = f.returnDeadline.value ? noon(f.returnDeadline.value) : deadlineFor(p, purchase, start, store, country);
      const parsed = parseItems(f.items.value);
      const items = parsed.map(([n]) => n);
      const prices = parsed.every(([, pr]) => pr !== null) && parsed.length ? parsed.map(([, pr]) => pr) : null;
      const warrantyTo = noon(f.warranty.value);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      button.textContent = 'Saving…';
      let imageUrl = null;
      if (current?.blob) {
        const pdf = current.type === 'application/pdf';
        const r = ref(storage, `receipts/${uid()}/${id}.${pdf ? 'pdf' : 'jpg'}`);
        await uploadBytes(r, current.blob, { contentType: pdf ? 'application/pdf' : 'image/jpeg', customMetadata: { receiptId: id, uploadedAt: now } });
        imageUrl = await getDownloadURL(r);
      }
      const data = {
        id, store, purchaseDate: purchase.toISOString(), items: items.length ? items : [store], total,
        returnDeadline: returnBy.toISOString(), imagePath: '', imageUrl,
        storePhone: s.store_phone || p.phone || null, storeEmail: s.store_email || p.email || null, storeAddress: s.store_address || null,
        currency,
        warrantyMonths: warrantyTo ? Math.max(0, Math.round((warrantyTo - purchase) / (30.44 * DAY))) : null,
        warrantyExpiration: warrantyTo ? warrantyTo.toISOString() : null,
        itemPrices: prices && prices.length === items.length ? prices : null,
        receiptType: s.receipt_type || 'product', category: s.category || 'other',
        receiptNumber: s.receipt_number || null, status: 'active',
        manufacturer: null, manufacturerWarrantyMonths: null, manufacturerWarrantyExpiration: null,
        manufacturerPhone: null, manufacturerEmail: null, manufacturerWebsite: null,
        warrantyItemName: null, warrantyExplanation: null, itemWarranties: null,
        country,
        returnWindowDays: Math.round((returnBy - start) / DAY),
        returnPolicySummary: p.summary, returnPolicySource: f.returnDeadline.value && deadlineEdited ? 'user' : p.source,
        returnPolicyUrl: p.url || null, returnPolicyConfidence: p.confidence, returnPolicyCheckedAt: now,
        returnConditions: p.conditions || null, reviewNote: null, statusUpdatedAt: null,
        deliveryDate: delivery ? delivery.toISOString() : null, modifiedAt: now,
        cardNetwork: s.card_network || null, cardLast4: /^\d{4}$/.test(String(s.card_last4 || '')) ? String(s.card_last4) : null,
        webAddedAt: now, updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'users', uid(), 'receipts', id), data);
      if (mail) {
        fromEmail = null;
        await finishEmail(mail, 'done');
      }
      const saved = { ...data, updatedAt: null };
      ctx.add(saved);
      say(`Saved: ${store}, return by ${short(saved.returnDeadline)}. It's on your phone too, next time you open the app.`);
      if (data.receiptType === 'product') lookUpWarranty(saved, s.manufacturer);
      if (current?.preview) setTimeout(() => URL.revokeObjectURL(current.preview), 60000);
      current = null;
      if (!nextInQueue()) {
        if (handoff) {
          field('addTitle', 'Add a receipt');
          step('qr');
          field('qrStatus', 'Saved ✓ Send another photo from your phone, or close this window.');
        } else closeAdd();
      }
    } catch (e) {
      console.warn('save failed', e);
      // Not saved: the email waits again (unless the save itself went through).
      if (fromEmail) updateDoc(doc(db, 'users', uid(), 'inbox', fromEmail.id), { status: 'new' }).catch(() => {});
      field('addMsg', 'Couldn\'t save. Check your connection and try again.');
    } finally {
      button.disabled = false;
      button.textContent = 'Save receipt';
    }
  });
  function nextInQueue() {
    const n = queue.shift();
    renderQueue();
    if (!n) return false;
    scanNext(n);
    return true;
  }

  // ---------------------------------------------------------------- emailed receipts
  /** One email is one purchase (inbox_service.dart bestFile): the receipt, else the invoice, else the first file. */
  function bestFile(files) {
    const rank = (f) => {
      const n = String(f.name || f.path || '').toLowerCase();
      if (/receipt|recibo|bon|kassa|quittung|ticket|reçu|recu|ricevuta/.test(n)) return 0;
      if (/invoice|factura|factuur|rechnung|facture|fattura/.test(n)) return 1;
      return 2;
    };
    return [...files].sort((a, b) => rank(a) - rank(b))[0] || null;
  }
  const emailNote = (extra) => {
    const note = [extra || $('[data-field="reviewNote"]').textContent, `From your email “${fromEmail.subject || fromEmail.from || 'receipt'}”.`].filter(Boolean).join(' ');
    field('reviewNote', note);
    $('[data-field="reviewNote"]').hidden = false;
  };

  /** Reads an email in the review dialog: its attached receipt or invoice, else the email text. */
  async function openFromEmail(mail) {
    if (!uid()) return;
    openAdd();
    if (left() <= 0) return pickSay('You\'ve used this month\'s free receipts. Premium has no limit (Plan & billing).');
    fromEmail = mail;
    step('scan');
    $('[data-scan-preview]').hidden = true;
    field('scanStatus', 'Opening the email…');
    const text = `From: ${mail.from || ''}\nSubject: ${mail.subject || ''}\nDate: ${mail.date || ''}\n\n${mail.text || ''}`;
    const textPart = { part: { text: `This is an order or receipt email.\n\n${text}` } };
    let prepared = null;
    const file = bestFile((mail.files || []).filter((f) => f?.path));
    if (file) {
      try {
        // Through the server: browsers can't download from the bucket directly (no CORS for downloads).
        const r = await call('inboxFile', { id: mail.id, path: file.path }, 60000);
        const bytes = Uint8Array.from(atob(r.data), (ch) => ch.charCodeAt(0));
        prepared = await prepare(new File([bytes], file.name || 'attachment', { type: r.type || file.type || '' }));
      } catch (e) {
        console.warn('email attachment', e?.code || e?.message);
      }
    }
    if (fromEmail !== mail) return; // closed meanwhile
    if (!prepared && String(mail.text || '').trim().length < 40) {
      current = { manual: true };
      fillReview(null);
      return emailNote('This email has no receipt we can read. Type the purchase in, or close this and skip the email.');
    }
    scanNext(prepared || textPart);
  }

  /** Like the app: take the email only if nobody (the app on a phone) has taken it yet. */
  async function claimEmail(mail) {
    const r = doc(db, 'users', uid(), 'inbox', mail.id);
    try {
      return await runTransaction(db, async (tx) => {
        const snap = await tx.get(r);
        if (!snap.exists() || snap.data().status !== 'new') return false;
        tx.update(r, { status: 'processing', claimedAt: serverTimestamp() });
        return true;
      });
    } catch {
      return false;
    }
  }

  /** Saved or skipped: mark it, and remove the email text and attachments (like the app does). */
  async function finishEmail(mail, status) {
    await updateDoc(doc(db, 'users', uid(), 'inbox', mail.id), { status, text: deleteField(), doneAt: serverTimestamp() }).catch(() => {});
    (mail.files || []).forEach((f) => f?.path && deleteObject(ref(storage, f.path)).catch(() => {}));
    ctx.emailDone?.(mail.id);
  }

  /** The manufacturer warranty of the main item, like the app does after a scan. Shown when it arrives. */
  async function lookUpWarranty(r, manufacturer) {
    const prices = r.itemPrices || [];
    const main = r.items[prices.length ? prices.indexOf(Math.max(...prices)) : 0] || r.items[0];
    if (!main || main.length < 3) return;
    const brand = manufacturer && main.toLowerCase().includes(String(manufacturer).toLowerCase()) ? manufacturer : (manufacturer || undefined);
    try {
      const { warranty: w } = await call('productWarranty', { brand, product: main, country: r.country || undefined, countryName: r.country ? english.of(r.country) : undefined }, 90000);
      const months = Number.isInteger(Number(w?.warrantyMonths)) && Number(w.warrantyMonths) > 0 ? Number(w.warrantyMonths) : null;
      const explanation = String(w?.explanation || '').trim();
      if (!months && !explanation) return;
      const until = months ? addMonths(new Date(r.purchaseDate), months).toISOString() : null;
      const maker = brand || main.split(/\s+/)[0];
      const changes = {
        manufacturer: maker, manufacturerWarrantyMonths: months ? String(months) : null, manufacturerWarrantyExpiration: until,
        manufacturerPhone: w.phone || null, manufacturerEmail: w.email || null, manufacturerWebsite: httpsOnly(w.website) || null,
        warrantyItemName: main, warrantyExplanation: explanation || null,
        itemWarranties: [{
          itemName: main, manufacturer: maker, warrantyMonths: months ? String(months) : null, warrantyExpiration: until,
          manufacturerPhone: w.phone || null, manufacturerEmail: w.email || null, manufacturerWebsite: httpsOnly(w.website) || null,
          warrantyExplanation: explanation || null, warrantySource: 'perplexity',
        }],
        modifiedAt: new Date().toISOString(),
      };
      await updateDoc(doc(db, 'users', uid(), 'receipts', r.id), changes);
      Object.assign(r, changes);
      ctx.changed();
      if (openId === r.id) openDetail(r.id);
    } catch { /* the app fills it in later */ }
  }

  // ---------------------------------------------------------------- one purchase
  const detail = $('[data-dialog="detail"]');
  let openId = null;
  function openDetail(id) {
    const r = ctx.receipts().find((x) => x.id === id);
    if (!r) return;
    openId = id;
    const d = daysLeft(r.returnDeadline);
    const w = warrantyEnd(r);
    const prices = Array.isArray(r.itemPrices) && r.itemPrices.length === (r.items || []).length ? r.itemPrices : null;
    const img = httpsOnly(r.imageUrl);
    const isPdf = img && /\.pdf(\?|$)/i.test(decodeURIComponent(img.split('?')[0]));
    const warranties = (r.itemWarranties || []).length ? r.itemWarranties
      : r.manufacturerWarrantyExpiration || r.warrantyExplanation ? [{ itemName: r.warrantyItemName, manufacturer: r.manufacturer, warrantyExpiration: r.manufacturerWarrantyExpiration, warrantyExplanation: r.warrantyExplanation, manufacturerPhone: r.manufacturerPhone, manufacturerEmail: r.manufacturerEmail, manufacturerWebsite: r.manufacturerWebsite }] : [];
    const retTag = isDone(r) ? '<span class="tag">Returned</span>'
      : d === null ? '' : d < 0 ? '<span class="tag">Closed</span>' : `<span class="tag ${d <= 3 ? 'urgent' : d <= 7 ? 'soon' : 'ok'}">${d === 0 ? 'last day today' : `${d} day${d === 1 ? '' : 's'} left`}</span>`;
    $('[data-detail]').innerHTML = `
      <div class="dash-card-head"><h3>${esc(r.store || 'Purchase')}</h3><button class="linkish" type="button" data-d="close">Close</button></div>
      <div class="detail-grid">
        <div class="detail-img">${img ? (isPdf ? `<a class="add-pdf" href="${esc(img)}" target="_blank" rel="noopener">Open the PDF</a>` : `<a href="${esc(img)}" target="_blank" rel="noopener"><img src="${esc(img)}" alt="Receipt photo"></a>`)
          : '<div class="add-pdf muted">No photo</div>'}</div>
        <div class="detail-body">
          <dl class="dash-facts">
            <dt>Bought</dt><dd>${short(r.purchaseDate)}${r.deliveryDate ? ` · delivered ${short(r.deliveryDate)}` : ''}</dd>
            <dt>Total</dt><dd><strong>${r.total ? money(Number(r.total), r.currency) : '–'}</strong></dd>
            ${r.receiptNumber ? `<dt>Receipt no.</dt><dd>${esc(r.receiptNumber)}</dd>` : ''}
            ${r.cardLast4 ? `<dt>Paid with</dt><dd>${esc(r.cardNetwork || 'Card')} ···· ${esc(r.cardLast4)}</dd>` : ''}
          </dl>
          <ul class="detail-items">${(r.items || []).map((it, i) => `<li><span>${esc(it)}</span>${prices ? `<span>${money(Number(prices[i]), r.currency)}</span>` : ''}</li>`).join('')}</ul>
          <div class="detail-help">${ctx.extras ? ctx.extras(r) : ''}</div>
          <h4>Return ${retTag}</h4>
          <p>${r.returnDeadline ? `Return by <strong>${short(r.returnDeadline)}</strong>.` : ''} ${esc(r.returnPolicySummary || '')}</p>
          ${r.returnConditions ? `<p class="muted small">${esc(r.returnConditions)}</p>` : ''}
          ${httpsOnly(r.returnPolicyUrl) ? `<p class="small"><a href="${esc(r.returnPolicyUrl)}" target="_blank" rel="noopener">The store's return policy</a></p>` : ''}
          <h4>Warranty</h4>
          ${warranties.length ? warranties.map((x) => `<div class="detail-warranty">
              <p>${x.itemName ? `<strong>${esc(x.itemName)}</strong>: ` : ''}${x.warrantyExpiration ? `covered until <strong>${short(x.warrantyExpiration)}</strong>${x.manufacturer ? ` by ${esc(x.manufacturer)}` : ''}.` : 'no end date found.'}</p>
              ${x.warrantyExplanation ? `<p class="muted small">${esc(String(x.warrantyExplanation).slice(0, 400))}${String(x.warrantyExplanation).length > 400 ? '…' : ''}</p>` : ''}
              <p class="small">${[x.manufacturerPhone && `<a href="tel:${esc(String(x.manufacturerPhone).replace(/[^\d+]/g, ''))}">${esc(x.manufacturerPhone)}</a>`, x.manufacturerEmail && `<a href="mailto:${esc(x.manufacturerEmail)}">${esc(x.manufacturerEmail)}</a>`, httpsOnly(x.manufacturerWebsite) && `<a href="${esc(x.manufacturerWebsite)}" target="_blank" rel="noopener">Support website</a>`].filter(Boolean).join(' · ')}</p>
            </div>`).join('')
            : w ? `<p>Covered until <strong>${short(w)}</strong>.</p>` : '<p class="muted">No warranty found yet. If one turns up we add it here.</p>'}
          ${r.storePhone || r.storeEmail || r.storeAddress ? `<h4>Store</h4><p class="small">${[r.storeAddress && esc(r.storeAddress), r.storePhone && `<a href="tel:${esc(String(r.storePhone).replace(/[^\d+]/g, ''))}">${esc(r.storePhone)}</a>`, r.storeEmail && `<a href="mailto:${esc(r.storeEmail)}">${esc(r.storeEmail)}</a>`].filter(Boolean).join('<br>')}</p>` : ''}
        </div>
      </div>
      <div class="dash-row detail-actions">
        <button class="btn btn-ghost btn-sm" type="button" data-d="counter">Show at the returns desk</button>
        <button class="btn btn-ghost btn-sm" type="button" data-d="edit">Edit</button>
        <button class="linkish danger" type="button" data-d="delete">Delete</button>
      </div>`;
    if (!detail.open) detail.showModal();
  }
  detail.addEventListener('close', () => { openId = null; });
  detail.addEventListener('click', async (ev) => {
    const extra = ev.target.closest('[data-h]')?.dataset.h;
    if (extra) {
      ev.preventDefault();
      const r = ctx.receipts().find((x) => x.id === openId);
      if (r) ctx.onExtra?.(extra, r, ev.target.closest('[data-h]'));
      return;
    }
    const act = ev.target.closest('[data-d]')?.dataset.d;
    if (!act) { if (ev.target === detail) detail.close(); return; }
    const r = ctx.receipts().find((x) => x.id === openId);
    if (!r) return;
    if (act === 'close') detail.close();
    if (act === 'edit') { detail.close(); ctx.openEdit(r.id); }
    if (act === 'counter') counterView(r);
    if (act === 'status') {
      const now = new Date().toISOString();
      const changes = { status: isDone(r) ? 'active' : 'returned', statusUpdatedAt: now, modifiedAt: now };
      try {
        await updateDoc(doc(db, 'users', uid(), 'receipts', r.id), changes);
        Object.assign(r, changes);
        ctx.changed();
        openDetail(r.id);
        say(changes.status === 'returned' ? 'Marked as returned. Nice!' : 'Marked as not returned.');
      } catch { say('Couldn\'t save that. Try again.', true); }
    }
    if (act === 'delete') {
      if (!confirm(`Delete the ${r.store} receipt? This removes it here and from the app on your phone.`)) return;
      try {
        await deleteDoc(doc(db, 'users', uid(), 'receipts', r.id));
        // The app re-uploads receipts it still has; this list tells it the receipt was deleted on purpose.
        await setDoc(doc(db, 'users', uid()), { deletedReceipts: arrayUnion(r.id) }, { merge: true });
        await Promise.all(['jpg', 'pdf'].map((x) => deleteObject(ref(storage, `receipts/${uid()}/${r.id}.${x}`)).catch(() => {})));
        ctx.remove(r.id);
        detail.close();
        say(`Deleted the ${r.store} receipt.`);
      } catch { say('Couldn\'t delete it. Try again.', true); }
    }
  });

  /** A clean, high-contrast page to show (or print) at the returns desk, like the app's counter view. */
  function counterView(r) {
    const prices = Array.isArray(r.itemPrices) && r.itemPrices.length === (r.items || []).length ? r.itemPrices : null;
    const img = httpsOnly(r.imageUrl);
    const isPdf = img && /\.pdf(\?|$)/i.test(decodeURIComponent(img.split('?')[0]));
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(r.store)} receipt</title><style>
body{font:18px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#000;background:#fff;margin:0;padding:28px;max-width:720px;margin:auto}
h1{font-size:34px;margin:0 0 4px}.big{font-size:30px;font-weight:800}.row{display:flex;justify-content:space-between;gap:16px;border-top:2px solid #000;padding:10px 0}
ul{list-style:none;padding:0;margin:16px 0}li{display:flex;justify-content:space-between;gap:16px;padding:6px 0;border-bottom:1px solid #ccc}
.k{color:#444}img{max-width:100%;border:1px solid #ccc;margin-top:18px}.btn{font:inherit;padding:10px 18px;border:2px solid #000;background:#fff;border-radius:10px;cursor:pointer}
@media print{.btn{display:none}body{padding:0}}</style></head><body>
<button class="btn" onclick="print()">Print</button>
<h1>${esc(r.store)}</h1><p class="k">Purchase receipt${r.receiptNumber ? ` · no. ${esc(r.receiptNumber)}` : ''}</p>
<div class="row"><span>Date of purchase</span><strong>${short(r.purchaseDate)}</strong></div>
<ul>${(r.items || []).map((it, i) => `<li><span>${esc(it)}</span><span>${prices ? money(Number(prices[i]), r.currency) : ''}</span></li>`).join('')}</ul>
<div class="row big"><span>Total</span><span>${money(Number(r.total || 0), r.currency)}</span></div>
${r.cardLast4 ? `<div class="row"><span>Paid with</span><strong>${esc(r.cardNetwork || 'Card')} ···· ${esc(r.cardLast4)}</strong></div>` : ''}
${r.returnDeadline ? `<div class="row"><span>Return by</span><strong>${short(r.returnDeadline)}</strong></div>` : ''}
${img && !isPdf ? `<img src="${esc(img)}" alt="Original receipt">` : ''}
</body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    if (!window.open(url, '_blank')) location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  return { openAdd, openDetail, renderAllowance, counterView, openFromEmail, skipEmail: (mail) => finishEmail(mail, 'skipped') };
}
