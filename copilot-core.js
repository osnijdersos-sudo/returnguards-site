// Copilot's engine on the website, shared by copilot.html and the Copilot tab of account.html: the same checks as the
// app's Copilot (prompts from lib/services/gemini_service.dart, perplexity_service.dart and recall_service.dart),
// through the same Cloud Functions. The monthly allowance is counted by the webCopilot function.
// Keep the prompts in step with the app when they change there.
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = (n, c) => {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: c || 'USD' }).format(n);
  } catch {
    return `${Number(n).toFixed(2)} ${c || ''}`;
  }
};
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const today = () => new Date().toISOString().slice(0, 10);

// ------------------------------------------------------------------ countries
// Every country, named in the browser's language (Intl.DisplayNames), sorted by name.
export const CODES = 'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(' ');
const shown = new Intl.DisplayNames([navigator.language || 'en'], { type: 'region' });
const english = new Intl.DisplayNames(['en'], { type: 'region' });
export const countryName = (cc) => english.of(cc) || cc; // English, for the prompts and the server
export const localName = (cc) => shown.of(cc) || cc;
// Default: the last choice, else the time zone's country (a Dutch user with an English browser is still in NL), else the browser language.
const TZ = { Amsterdam: 'NL', Brussels: 'BE', Berlin: 'DE', Paris: 'FR', Madrid: 'ES', Rome: 'IT', Lisbon: 'PT', London: 'GB', Dublin: 'IE',
  Vienna: 'AT', Zurich: 'CH', Stockholm: 'SE', Copenhagen: 'DK', Oslo: 'NO', Helsinki: 'FI', Warsaw: 'PL', Prague: 'CZ', Budapest: 'HU',
  Bucharest: 'RO', Sofia: 'BG', Athens: 'GR', Belgrade: 'RS', Podgorica: 'ME', Zagreb: 'HR', Ljubljana: 'SI', Bratislava: 'SK',
  Luxembourg: 'LU', Istanbul: 'TR', Kiev: 'UA', Kyiv: 'UA', Riga: 'LV', Vilnius: 'LT', Tallinn: 'EE', Sarajevo: 'BA', Skopje: 'MK', Tirane: 'AL',
  Mexico_City: 'MX', Sao_Paulo: 'BR', Buenos_Aires: 'AR', Bogota: 'CO', Santiago: 'CL', Lima: 'PE', Toronto: 'CA', Vancouver: 'CA',
  Tokyo: 'JP', Seoul: 'KR', Shanghai: 'CN', Hong_Kong: 'HK', Singapore: 'SG', Kolkata: 'IN', Calcutta: 'IN', Dubai: 'AE', Johannesburg: 'ZA',
  Sydney: 'AU', Melbourne: 'AU', Brisbane: 'AU', Perth: 'AU', Auckland: 'NZ', Manila: 'PH', Jakarta: 'ID', Bangkok: 'TH', Kuala_Lumpur: 'MY' };
const tzCountry = () => {
  try {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    return TZ[z.split('/').pop()] || (z.startsWith('America/') ? 'US' : null);
  } catch { return null; }
};
/** The remembered country (rgCountry) belongs to one account: another account signing in on this browser starts
 * from its own saved country or the time zone, not from the previous account's choice. */
export function bindCountryToUser(uid) {
  try {
    if (localStorage.getItem('rgCountryUid') === uid) return;
    localStorage.removeItem('rgCountry');
    localStorage.setItem('rgCountryUid', uid);
  } catch { /* storage blocked */ }
  // Country menus filled in before sign-in (Copilot) follow the new guess.
  const cc = guessCountry();
  document.querySelectorAll('select[data-countries]').forEach((s) => { if ([...s.options].some((o) => o.value === cc)) s.value = cc; });
}
export const guessCountry = () => [localStorage.getItem('rgCountry'), tzCountry(), ...(navigator.languages || [navigator.language]).map((l) => (l.split('-')[1] || '').toUpperCase())]
  .find((c) => c && CODES.includes(c)) || 'US';

// ------------------------------------------------------------------ AI helpers (same as the app)
export function makeAi(functions) {
  const call = (name, data = {}, timeout = 70000) => httpsCallable(functions, name, { timeout })(data).then((r) => r.data);

  async function gemini(models, body) {
    let last;
    for (const model of models) {
      try {
        const r = await call('aiGemini', { model, body: JSON.stringify(body) }, 60000);
        if (r.status !== 200) { last = new Error(`gemini ${r.status}`); continue; }
        const text = JSON.parse(r.body).candidates?.[0]?.content?.parts?.find((p) => p.text)?.text;
        if (text) return JSON.parse(text);
      } catch (e) {
        if (e.code === 'functions/resource-exhausted') throw e;
        last = e;
      }
    }
    throw last || new Error('no answer');
  }

  async function perplexity(preset, input) {
    const r = await call('aiPerplexity', { body: JSON.stringify({ preset, input }) }, 65000);
    if (r.status !== 200) throw new Error(`perplexity ${r.status}`);
    const data = JSON.parse(r.body);
    let text = '';
    const cites = [];
    for (const item of data.output || []) {
      if (item.type === 'search_results') (item.results || []).forEach((x) => x.url && cites.push(x.url));
      if (item.type === 'message') (item.content || []).forEach((c) => { if (c.type === 'output_text') text = c.text || ''; });
    }
    for (const cand of [firstJsonObject(text), firstJsonObject(repairJson(text))]) {
      if (!cand) continue;
      try {
        const obj = clean(JSON.parse(cand));
        if (!obj.source && cites.length) obj.source = cites[0];
        return obj;
      } catch { /* next */ }
    }
    throw new Error('unreadable answer');
  }
  return { call, gemini, perplexity };
}

function firstJsonObject(s) {
  let depth = 0, inString = false, start = -1;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') { if (depth++ === 0) start = i; }
    else if (c === '}' && --depth === 0) return s.slice(start, i + 1);
  }
  return null;
}
// Citation marks inside answer texts ("… fakery. [web:31]"), like the app's _stripCitations.
const stripCitations = (t) => t.replace(/\s*\[(web|source|cite)?:?\s*\d+(,\s*\d+)*\]/gi, '').replace(/\s{2,}/g, ' ').trim();
const clean = (v) => (typeof v === 'string' ? stripCitations(v) : Array.isArray(v) ? v.map(clean)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'url' || k === 'source' ? x : clean(x)])) : v);
const repairJson = (s) => s.replace(/\s*\[(?:web:)?\d+(?:,\s*(?:web:)?\d+)*\]/g, '').replace(/,(\s*[}\]])/g, '$1');

export function identifyBody({ image, text }) {
  const prompt = 'Identify the product someone is about to buy, from this '
    + `${image ? 'photo (the product, its box, a shelf or price label, or a barcode)' : 'shared product link or text'}. `
    + 'Give the brand and the specific model as precisely as you can read or infer it. '
    + 'price: the price shown on a label or page, as a number, if visible. '
    + 'store: the retailer, only if a label, receipt or link domain shows it (amazon.com → Amazon). '
    + 'shop_page: true if this is a screenshot of an online shop or marketplace page (not a photo taken in a store). '
    + 'listing_red_flags: only for a shop page: one short sentence naming warning signs visible on it that the reviews '
    + 'or the deal may not be genuine (a near-perfect rating from thousands of reviews for an unknown brand, short generic '
    + 'reviews all posted within days, a huge discount, countdown timers or "only 3 left"); null if none. '
    + 'Use every clue: logos, bottle or packaging shape, colours, text fragments, labels, model numbers, the setting. '
    + 'If you cannot read the exact model, still give your best specific guess, or else the product type with its visible '
    + 'traits (e.g. "mens eau de parfum, 100 ml, dark blue bottle" or "cordless stick vacuum, grey"); never answer "unknown". '
    + 'confidence: "exact" if brand and model are certain, "likely" for a confident guess, "type" if only the kind of product is clear. '
    + 'Set is_product to false only if the picture shows nothing that could be bought (a landscape, a person, a blank wall).'
    + (text ? `\n\n--- SHARED TEXT ---\n${text.slice(0, 4000)}` : '');
  return {
    contents: [{ parts: [{ text: prompt }, ...(image ? [{ inline_data: { mime_type: 'image/jpeg', data: image } }] : [])] }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          is_product: { type: 'BOOLEAN' },
          name: { type: 'STRING' }, brand: { type: 'STRING', nullable: true }, model: { type: 'STRING', nullable: true },
          category: { type: 'STRING', enum: ['electronics', 'home', 'clothing', 'health', 'entertainment', 'food', 'travel', 'other'] },
          price: { type: 'NUMBER', nullable: true }, currency: { type: 'STRING', nullable: true },
          store: { type: 'STRING', nullable: true }, shop_page: { type: 'BOOLEAN' },
          confidence: { type: 'STRING', enum: ['exact', 'likely', 'type'] },
          listing_red_flags: { type: 'STRING', nullable: true },
          country: { type: 'STRING', nullable: true },
        },
        required: ['is_product', 'name', 'brand', 'category', 'price', 'store', 'country', 'confidence'],
      },
    },
  };
}

export const offersPrompt = (product, cn, store, price, currency) => `Today is ${today()}. Find where the product "${product}" can be bought NEW right now in ${cn}, at reputable retailers (online shops and store chains), with the current price.
${price != null ? `The shopper sees it at ${store || 'the store'} for ${price} ${currency || ''}.` : `The shopper is at ${store || 'the store'} and can't see the price: include ${store || 'the store'}'s own current price for it if ${store || 'the store'} sells it.`}

Where to look: the main retailers that sell this kind of product in ${cn}: national chains, department stores, the brand's own online store, and the marketplaces that operate there (for example Amazon, Mercado Libre, Flipkart, Shopee, Lazada, Rakuten, Coupang, Takealot, Jumia, Noon, Allegro, bol.com, eMAG, Trendyol, wherever they exist in ${cn}). Price comparison sites popular in ${cn} (for example Google Shopping, idealo, PriceRunner, Kelkoo, Tweakers, Ceneo, Heureka, Árukereső, Skroutz, Prisjakt, Kakaku, PriceSpy, Buscapé, Zoom, Kimovil, PriceHipster) help to find them, but always give the retailer's own page.

Rules:
- Only shops that sell to customers in ${cn} (local site or delivery there).
- store is the shop's own name only (e.g. "Joshin", "Amazon.co.jp"), never a description like "retailer listed on ...".
- Only the exact same product and model (not used, refurbished, bundles or other sizes).
- Only offers you found on a page today. The URL must be that product's own page at the retailer, never a search, category or listing page. Never estimate prices.
- Prices in the local currency of ${cn}.
- 3 to 6 offers when they exist, cheapest first, from different retailers. Include whether it's an online price or in-store.

Also, only from price-history sites or the retailers' own pages (never guess; null when unknown):
- usualPrice: what it has typically cost in ${cn} over the last 3 months.
- lowestRecent: the lowest price in the last 3 months, and lowestRecentWhen (e.g. "Black Friday" or a month).
- tip: one short sentence in English on timing, only if well supported (e.g. a sale event in the next weeks where this product usually drops, or a newer model coming soon), else null.

Return ONLY valid JSON:
{"offers": [{"store": "<retailer>", "price": <number>, "currency": "<ISO code>", "url": "<product page URL>", "channel": "online" | "store" | "both"}], "usualPrice": <number or null>, "lowestRecent": <number or null>, "lowestRecentWhen": "<text or null>", "tip": "<sentence or null>"}`;

const trustPrompt = (product, cn, store, pageWarnings) => {
  const noStore = !store;
  return `Today is ${today()}. A shopper in ${cn} is about to buy "${product}"${noStore ? ' and has not chosen a shop yet' : ` at ${store}`}. Check whether it can be trusted.

1. Reviews: the average star rating (out of 5) and total number of reviews for this exact product, across the big retailers and review sites in ${cn} (and the US/UK if there are few local reviews). Name the sources.
2. Fake reviews: look for signs the reviews are manipulated: many 5-star reviews from unverified buyers, bursts of reviews in a short time, reviews for free or discounted products, reviews merged from a different product or older version, a much higher retailer rating than independent tests give, or press/consumer-organisation reports about fake reviews for this brand.${pageWarnings ? ` The shop page the shopper is looking at shows these warning signs: "${pageWarnings}". These count as concrete signs; if you find little or nothing about this product from independent sources and the page shows several of them, the risk is "high".` : ''} Rate the risk "low", "medium" or "high", or "unknown" if there's too little to judge. Be fair: most products from known brands have genuine reviews. Use "medium" only for concrete signs about THIS product (not a single unproven claim, and not reviews openly collected through a brand's review program), and "high" only when several signs or a credible report point to manipulation.
3. ${noStore ? 'No shop chosen yet: set returns to "unknown" and returnsNote to null.' : `Returns at ${store} in practice:`} from consumer reviews (Trustpilot, Reddit, consumer organisations), ${noStore ? '' : `does ${store} accept returns of this kind of product without trouble? Every large store has some complaints; judge against similar stores. "easy" (generally smooth, the usual case for big established retailers), "mixed" (complaints about returns are clearly more common than at similar stores), "hard" (many reports of refused returns, fees or long delays), or "unknown". If ${store} is a marketplace where third-party sellers handle returns, say so.`}
4. In one short sentence each, in English: what buyers like most and complain about most.

Rules: only what you found in sources; never guess numbers (use null). Keep every sentence short and plain.

Return ONLY valid JSON:
{"rating": <number or null>, "reviewCount": <integer or null>, "sources": "<short list of names only, e.g. Amazon, Best Buy, RTINGS, or null>", "fakeReviewRisk": "low" | "medium" | "high" | "unknown", "fakeReviewSignals": "<one sentence in English, or null>", "returns": "easy" | "mixed" | "hard" | "unknown", "returnsNote": "<one sentence in English, or null>", "praise": "<sentence or null>", "complaints": "<sentence or null>"}`;
};

/** Offers worth showing: with a product page and a price. */
export const goodOffers = (d) => (d?.offers || []).filter((o) => o && o.url && /^https?:/.test(o.url) && typeof o.price === 'number').slice(0, 6);

// ------------------------------------------------------------------ recalls (lib/services/recall_service.dart)
const CPSC = 'https://www.saferproducts.gov/RestWebServices/Recall';
const searches = new Map();

/** US CPSC recalls whose product names or titles mention the brand, newest first (cached for this visit). */
export function cpscSearch(brand) {
  const key = brand.toLowerCase();
  if (!searches.has(key)) {
    searches.set(key, (async () => {
      const byId = new Map();
      for (const f of ['ProductName', 'RecallTitle']) {
        const res = await fetch(`${CPSC}?format=json&${f}=${encodeURIComponent(brand)}`);
        if (!res.ok) throw new Error(`CPSC ${res.status}`);
        for (const m of await res.json()) {
          const names = (m.Products || []).map((p) => [p.Name, p.Model].filter(Boolean).join(' ')).join('; ');
          byId.set(m.RecallID, {
            id: m.RecallID, title: m.Title || '', url: m.URL || '', products: names, description: m.Description || '',
            hazard: m.Hazards?.[0]?.Name || null, remedy: m.Remedies?.[0]?.Name || null, date: m.RecallDate || null,
          });
        }
      }
      return [...byId.values()].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 25);
    })().catch((e) => { searches.delete(key); throw e; }));
  }
  return searches.get(key);
}

/** Asks Gemini which candidate recalls really cover this item: { id: 'yes' | 'possible' | 'no' }. */
export async function judgeRecalls(ai, item, brand, store, date, candidates) {
  const list = candidates.map((c) => `- id ${c.id} (${String(c.date || '?').slice(0, 10)}): ${c.title}. Products: ${c.products}. ${c.description.slice(0, 400)}`).join('\n');
  const prompt = `You check whether a product someone bought is covered by a US product safety recall.

Product: "${item}" (brand: ${brand}), bought (or about to be bought) on ${date} at ${store || 'a store'}.

Recalls:
${list}

For each recall answer:
- "yes" if the recall names this product line or model (e.g. the product's name appears among the recalled products),
- "possible" if it covers this brand's products of the same kind and the purchase can't be ruled out from its name,
- "no" for anything else, including different products from the same brand.

Return ONLY a JSON array: [{"id": <id>, "verdict": "yes" | "possible" | "no"}]`;
  const answer = await ai.gemini(['gemini-3.6-flash', 'gemini-3.8-flash'], { contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } });
  const out = {};
  (Array.isArray(answer) ? answer : []).forEach((v) => { if (typeof v?.id === 'number') out[v.id] = String(v.verdict || 'no'); });
  return out;
}

/** Recalls that (possibly) cover a product someone is about to buy: CPSC in the US, official sources elsewhere. */
async function productRecalls(ai, name, brand, store, cc) {
  if (cc === 'US') {
    const cutoff = new Date(Date.now() - 5 * 365 * 86400000).toISOString();
    const candidates = (await cpscSearch(brand)).filter((c) => !c.date || c.date > cutoff).slice(0, 10);
    if (!candidates.length) return [];
    const v = await judgeRecalls(ai, name, brand, store, today(), candidates);
    return candidates.filter((c) => v[c.id] === 'yes' || v[c.id] === 'possible').map((c) => ({ ...c, verdict: v[c.id] }));
  }
  const d = await ai.perplexity('low', `Today is ${today()}. Is there an official product safety recall that covers "${name}" by ${brand} sold in ${countryName(cc)}? Check government recall databases for ${countryName(cc)} and the EU Safety Gate where relevant, and the manufacturer's own recall pages.

Rules:
- Only recalls that cover this product line or model. Other products of the same brand don't count.
- Only official sources. Return an empty list if you find none.

Return ONLY valid JSON:
{"recalls": [{"title": "<recall title>", "date": "YYYY-MM-DD", "remedy": "<what owners should do>", "url": "<official URL>"}]}`);
  return (d.recalls || []).filter((r) => /^https?:/.test(r?.url || '')).map((r) => ({ ...r, verdict: 'yes' }));
}

// ------------------------------------------------------------------ the Copilot form and results
/**
 * Wires a Copilot form and its results inside `root`.
 * opts: { functions, say(text, bad), setLeft(text), beforeStart() -> bool, actions(result) -> html, onUpdate(result) }
 */
export function createCopilot(root, opts) {
  const ai = makeAi(opts.functions);
  const { call, gemini, perplexity } = ai;
  const $ = (sel) => root.querySelector(sel);
  const $$ = (sel) => [...root.querySelectorAll(sel)];
  const say = opts.say;

  const select = $('[data-countries]');
  const guess = guessCountry();
  select.innerHTML = CODES.map((k) => [k, localName(k)]).sort((x, y) => x[1].localeCompare(y[1]))
    .map(([k, n]) => `<option value="${k}"${k === guess ? ' selected' : ''}>${esc(n)}</option>`).join('');
  select.addEventListener('change', (e) => localStorage.setItem('rgCountry', e.target.value));

  let left = null;
  const allowanceText = (s) => {
    if (s.left == null) return 'Unlimited checks';
    const month = Math.max(0, s.allowance - s.used);
    const bonus = s.bonusLeft || 0;
    return bonus ? `${month} of ${s.allowance} checks left this month, plus ${bonus} from invites` : `${s.left} of ${s.allowance} checks left this month`;
  };
  async function refreshAllowance() {
    try {
      const s = await call('webCopilot', { action: 'status' }, 15000);
      left = s.left;
      opts.setLeft(allowanceText(s));
    } catch {
      opts.setLeft('');
    }
  }

  // Photo
  let photo = null; // base64 JPEG
  const fileInput = $('[name="photo"]');
  const resetPhoto = () => { photo = null; fileInput.value = ''; $('[data-preview]').hidden = true; $('.cp-photo-empty').hidden = false; };
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      photo = await shrink(file);
      const img = $('[data-preview]');
      img.src = `data:image/jpeg;base64,${photo}`;
      img.hidden = false;
      $('.cp-photo-empty').hidden = true;
    } catch {
      say('That photo could not be opened. Try another one.', true);
    }
  });

  // Rendering
  const spin = '<p class="cp-wait"><span class="cp-spin"></span>Checking…</p>';
  const sec = (name) => $(`[data-sec="${name}"] .cp-body`);
  const fail = (name, text = 'Couldn\'t check this right now.') => { sec(name).innerHTML = `<p class="muted">${esc(text)}</p>`; };
  const src = (url) => (url && /^https?:/.test(url) ? `<a class="cp-src" href="${esc(url)}" target="_blank" rel="noopener">Source: ${esc(host(url))}</a>` : '');
  let result = null;
  const renderActions = () => { const el = $('[data-cp-actions]'); if (el && result) el.innerHTML = opts.actions ? opts.actions(result) : ''; };

  function renderProduct(p, store, cc) {
    $('[data-product]').innerHTML = `<span class="eyebrow">${p.confidence === 'exact' ? 'Product' : 'Best match'}</span>
      <h2 class="cp-h">${esc(p.name)}</h2>
      <p class="muted">${[p.brand, store && `at ${store}`, p.price != null && money(p.price, p.currency), localName(cc)].filter(Boolean).map(esc).join(' · ')}</p>
      ${p.listing_red_flags ? `<p class="cp-flag">⚠️ ${esc(p.listing_red_flags)}</p>` : ''}
      <div class="cp-recalls" data-recalls>${p.brand ? '<p class="cp-wait small"><span class="cp-spin"></span>Checking safety recalls…</p>' : ''}</div>
      <div class="cp-actions" data-cp-actions></div>`;
  }

  function renderRecalls(list) {
    const el = $('[data-recalls]');
    if (!el) return;
    el.innerHTML = list.length
      ? list.slice(0, 3).map((r) => `<p class="cp-flag recall">🛑 <strong>${r.verdict === 'yes' ? 'Safety recall' : 'Possible safety recall'}:</strong> ${esc(r.title)}${r.remedy ? ` ${esc(r.remedy)}` : ''} ${/^https?:/.test(r.url || '') ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">Details</a>` : ''}</p>`).join('')
      : '<p class="small muted">✓ No safety recalls found for it.</p>';
  }

  function renderOffers(d, p, store) {
    const offers = goodOffers(d);
    if (!offers.length) return fail('offers', 'No other offers found right now.');
    // The shop the shopper is at ("bol.com", "Bol", "bol.com NL"...) is shown as "your shop", never as a better offer.
    const key = (x) => String(x || '').toLowerCase().replace(/^www\./, '').replace(/\.(com|co\.[a-z]+|[a-z]{2})\b.*$/, '').replace(/[^a-z0-9]/g, '');
    const mine = store ? offers.find((o) => { const a = key(o.store), b = key(store); return a.length > 2 && b.length > 2 && (a === b || a.startsWith(b) || b.startsWith(a)); }) : null;
    const cur = p.price != null ? p.price : mine ? mine.price : null;
    const cheaper = offers.filter((o) => o !== mine && cur != null && o.price < cur * 0.98);
    const head = cur == null ? ''
      : cheaper.length ? `<p class="cp-pill warn">Cheaper elsewhere: save up to ${esc(money(cur - Math.min(...cheaper.map((o) => o.price)), offers[0].currency))}</p>`
      : `<p class="cp-pill ok">${esc(store || 'Your shop')} has a good price: we found nothing cheaper.</p>`;
    sec('offers').innerHTML = `${head}<ul class="cp-offers">${offers.map((o, i) => `<li${o === mine ? ' class="mine"' : ''}><a href="${esc(o.url)}" data-out="${i}" target="_blank" rel="noopener sponsored">
        <span>${esc(o.store)}<small>${o === mine ? 'your shop · ' : ''}${o.channel === 'store' ? 'in store' : o.channel === 'both' ? 'online & in store' : 'online'}</small></span>
        ${o !== mine && cur != null && o.price < cur * 0.98 ? `<em>save ${esc(money(cur - o.price, o.currency))}</em>` : ''}
        <strong>${esc(money(o.price, o.currency))}</strong></a></li>`).join('')}</ul>
      ${d.lowestRecent ? `<p class="muted small">Lowest recently: ${esc(money(d.lowestRecent, offers[0].currency))}${d.lowestRecentWhen ? ` (${esc(d.lowestRecentWhen)})` : ''}</p>` : ''}
      ${d.tip ? `<p class="cp-tip">💡 ${esc(d.tip)}</p>` : ''}`;
    $$('[data-out]').forEach((a) => a.addEventListener('click', (ev) => {
      ev.preventDefault();
      openOut(offers[Number(a.dataset.out)].url);
    }));
    const best = cheaper.sort((x, y) => x.price - y.price)[0];
    return { offers, cheaper: best || null };
  }

  /** Opens a shop link through outLink (affiliate wrapping when it's on). */
  function openOut(url) {
    const w = window.open('', '_blank');
    call('outLink', { url, kind: 'offer' }, 4000).then((r) => r.url).catch(() => url).then((u) => {
      if (w) w.location.href = u; else location.href = u;
    });
  }

  function renderTrust(t) {
    const risk = { low: ['ok', 'Reviews look genuine'], medium: ['warn', 'Some signs of fake reviews'], high: ['bad', 'Reviews look fake'] }[t.fakeReviewRisk];
    const ret = { easy: 'Returns are usually easy here', mixed: 'Returns here get more complaints than usual', hard: 'Returns here are often difficult' }[t.returns];
    if (t.rating == null && !risk && !t.praise) return fail('trust', 'Too few reviews found to judge.');
    sec('trust').innerHTML = `${t.rating != null ? `<p class="cp-big">${Number(t.rating).toFixed(1)} ★ <small>${t.reviewCount ? `${Number(t.reviewCount).toLocaleString()} reviews` : ''}${t.sources ? ` · ${esc(t.sources)}` : ''}</small></p>` : ''}
      ${risk ? `<p class="cp-pill ${risk[0]}">${risk[1]}</p>${t.fakeReviewSignals ? `<p class="small">${esc(t.fakeReviewSignals)}</p>` : ''}` : ''}
      ${t.praise ? `<p class="small">👍 ${esc(t.praise)}</p>` : ''}${t.complaints ? `<p class="small">👎 ${esc(t.complaints)}</p>` : ''}
      ${ret ? `<p class="small"><strong>${ret}.</strong> ${esc(t.returnsNote || '')}</p>` : ''}`;
  }

  function renderPolicy(pol, store) {
    if (!pol || (pol.returnDays == null && !pol.policy)) return fail('policy', `No return policy found for ${store}.`);
    const ext = pol.extension?.returnBy && new Date(pol.extension.returnBy) > new Date() ? pol.extension.returnBy : null;
    sec('policy').innerHTML = `${pol.returnDays != null ? `<p class="cp-big">${pol.returnDays} days <small>at ${esc(store)}</small></p>` : ''}
      ${ext ? `<p class="cp-pill ok">Holiday extension: return by ${esc(new Date(ext).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }))}</p>` : ''}
      ${pol.policy ? `<p class="small">${esc(pol.policy)}</p>` : ''}${pol.conditions ? `<p class="small muted">${esc(pol.conditions)}</p>` : ''}${src(pol.source)}`;
  }

  function renderWarranty(w) {
    if (!w || (w.warrantyMonths == null && !w.explanation)) return fail('warranty', 'No warranty details found.');
    const ex = String(w.explanation || '');
    sec('warranty').innerHTML = `${w.warrantyMonths != null ? `<p class="cp-big">${w.warrantyMonths} months <small>from the manufacturer</small></p>` : ''}
      ${ex ? `<p class="small">${esc(ex.length > 320 ? `${ex.slice(0, 317)}…` : ex)}</p>` : ''}${src(w.source || w.website)}
      ${opts.warrantyNote ? `<p class="small muted">${opts.warrantyNote}</p>` : ''}`;
  }

  // The check
  let busy = false;
  const limitText = 'You\'ve used this month\'s free checks. Premium gives 15 a month, Premium+ unlimited: see Pricing.';
  $('[data-form="check"]').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (busy) return;
    const f = new FormData(ev.target);
    const text = String(f.get('text') || '').trim();
    const cc = String(f.get('country'));
    const cn = countryName(cc);
    if (!photo && !text) return say('Take a photo, or type a product link or name.', true);
    if (left === 0) return say(limitText, true);
    busy = true;
    $('.cp-go').disabled = true;
    say('Looking at it…');
    try {
      const p = await gemini(photo ? ['gemini-3.8-flash', 'gemini-3.6-flash'] : ['gemini-3.5-flash-lite', 'gemini-3.8-flash'], identifyBody({ image: photo, text: text || null }));
      if (!p.is_product) { say('That doesn\'t look like something you can buy. Try a clearer photo or the product name.', true); return; }
      try {
        const s = await call('webCopilot', { action: 'start' }, 15000);
        left = s.left;
        opts.setLeft(allowanceText(s));
      } catch (e) {
        if (e.code === 'functions/resource-exhausted') { left = 0; say(limitText, true); return; }
        if (e.code === 'functions/failed-precondition') { say('Confirm your email address first: click the link we emailed you, then sign in again.', true); return; }
        throw e;
      }
      say('');
      const store = String(f.get('store') || '').trim() || p.store || '';
      const name = p.model && !p.name.toLowerCase().includes(String(p.model).toLowerCase()) ? `${p.name} ${p.model}` : p.name;
      result = {
        id: `${Date.now()}`, at: new Date().toISOString(), name, brand: p.brand || null, category: p.category || 'other', store,
        country: cc, price: p.price ?? null, currency: p.currency || null, offers: [], cheaperStore: null, cheaperPrice: null, cheaperUrl: null,
        recalls: [], fromPhoto: Boolean(photo),
      };
      renderProduct(p, store, cc);
      renderActions();
      $('[data-results]').hidden = false;
      ['offers', 'trust', 'policy', 'warranty'].forEach((s) => { sec(s).innerHTML = spin; });
      $('[data-product]').scrollIntoView({ behavior: 'smooth', block: 'start' });
      opts.onUpdate?.(result);

      const mine = result;
      const update = () => { if (result === mine) { renderActions(); opts.onUpdate?.(mine); } };
      const jobs = [
        perplexity('fast', offersPrompt(name, cn, store, p.price, p.currency))
          .then((d) => (goodOffers(d).length ? d : perplexity('low', offersPrompt(name, cn, store, p.price, p.currency))))
          .then((d) => {
            if (result !== mine) return;
            const r = renderOffers(d, p, store);
            if (!r) return;
            mine.offers = r.offers.slice(0, 5).map(({ store: s, price, currency, url, channel }) => ({ store: s, price, currency: currency || p.currency || null, url, channel: channel || 'online' }));
            if (!mine.currency) mine.currency = r.offers[0].currency || null;
            if (r.cheaper) Object.assign(mine, { cheaperStore: r.cheaper.store, cheaperPrice: r.cheaper.price, cheaperUrl: r.cheaper.url });
            update();
          }).catch(() => result === mine && fail('offers')),
        perplexity('low', trustPrompt(name, cn, store, p.listing_red_flags)).then((t) => result === mine && renderTrust(t)).catch(() => result === mine && fail('trust')),
        store
          ? call('storePolicy', { store, country: cc, countryName: cn, category: p.category }, 50000).then((r) => result === mine && renderPolicy(r.policy, store)).catch(() => result === mine && fail('policy'))
          : Promise.resolve(fail('policy', 'Fill in where you\'re buying it to see that store\'s return policy.')),
        p.brand
          ? call('productWarranty', { brand: p.brand, product: name, country: cc, countryName: cn }, 55000).then((r) => result === mine && renderWarranty(r.warranty)).catch(() => result === mine && fail('warranty'))
          : Promise.resolve(fail('warranty', 'The brand isn\'t clear enough to look up the warranty.')),
        p.brand
          ? productRecalls(ai, name, p.brand, store, cc).then((list) => { if (result !== mine) return; mine.recalls = list.map((r) => ({ title: r.title, url: r.url || null, remedy: r.remedy || null, verdict: r.verdict })); renderRecalls(list); update(); })
            .catch(() => { if (result === mine) $('[data-recalls]').innerHTML = ''; })
          : Promise.resolve(),
      ];
      await Promise.allSettled(jobs);
    } catch (e) {
      say(e.code === 'functions/resource-exhausted' ? 'Too many checks today. Please try again tomorrow.' : 'Copilot couldn\'t check that right now. Please try again.', true);
    } finally {
      busy = false;
      $('.cp-go').disabled = false;
    }
  });

  /** Fills the form (from the history) and runs the check. */
  function run({ text, store, country }) {
    const form = $('[data-form="check"]');
    resetPhoto();
    form.text.value = text || '';
    form.store.value = store || '';
    if (country && CODES.includes(country)) form.country.value = country;
    form.requestSubmit();
  }

  return { refreshAllowance, run, renderActions, openOut, current: () => result, ai };
}

async function shrink(file, max = 1280) {
  const bmp = await createImageBitmap(file).catch(async () => {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    await img.decode();
    return img;
  });
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85).split(',')[1];
}
