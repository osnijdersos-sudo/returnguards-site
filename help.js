// Getting money back on the website, like the app: the return and complaint assistant (letters in five
// languages with the buyer's legal rights, from lib/services/letter_writer.dart), price-drop refunds
// (the store's price adjustment window, the daily server check in users/{uid}/priceChecks and the
// request to the store, from lib/services/price_protection.dart), card benefits (users/{uid}/cards,
// from lib/services/card_benefits.dart) and the savings ledger (users/{uid}/savings, shared with the app).
import { doc, setDoc, updateDoc, deleteDoc, collection, getDocs, arrayUnion, arrayRemove, Timestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js';

const DAY = 86400000;
const EU_UK = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU',
  'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'GB']);
const POLICY_DAYS = 30;
const LOOKUPS_PER_VISIT = 6; // price-policy web searches per page load, a cost guard

// ------------------------------------------------------------------ letters
const FAULTS = new Set(['notAsDescribed', 'wrongItem', 'damagedOnArrival', 'stoppedWorking', 'faultyFromStart', 'missingParts']);
const REASON_LABEL = {
  changedMind: 'Changed my mind', doesNotFit: 'Doesn\'t fit', notAsDescribed: 'Not as described', wrongItem: 'Wrong item',
  damagedOnArrival: 'Damaged on arrival', stoppedWorking: 'Stopped working', faultyFromStart: 'Faulty from the start',
  missingParts: 'Missing parts', poorService: 'Poor service or quality',
};
const LANGS = { en: 'English', nl: 'Nederlands', de: 'Deutsch', fr: 'Français', es: 'Español' };
const langFor = (c) => ({ NL: 'nl', BE: 'nl', DE: 'de', AT: 'de', FR: 'fr', LU: 'fr', ES: 'es' })[c] || 'en';

const T = {
  en: {
    greeting: (s) => `Dear ${s} customer service,`, introReturn: 'I would like to return the following purchase.',
    introFault: 'I am contacting you about a problem with the following purchase.', purchaseDate: 'Purchase date', receiptNumber: 'Receipt number',
    store: 'Store', total: 'Total paid', items: 'Item(s)', reasonLabel: 'Reason',
    returnRequest: (d) => `This is within your return period (until ${d}). Please let me know how you would like me to return the item(s) and confirm the refund to my original payment method.`,
    withdrawal: 'I hereby withdraw from this purchase and request a full refund within 14 days.',
    faultRequest: 'Please repair or replace the item(s) free of charge, or otherwise refund the purchase price.',
    attached: 'A copy of my receipt is attached.', closing: 'Kind regards,', subjectReturn: 'Return request', subjectFault: 'Complaint about a faulty product',
    reasons: {
      changedMind: 'I have changed my mind; the item is unused and complete.', doesNotFit: 'The item does not fit; it is unused and complete.',
      notAsDescribed: 'The item is not as described.', wrongItem: 'I received the wrong item.', damagedOnArrival: 'The item was damaged when I received it.',
      stoppedWorking: 'The item has stopped working.', faultyFromStart: 'The item has been faulty since purchase.', missingParts: 'Parts are missing.',
      poorService: 'The service or quality was not acceptable.',
    },
  },
  nl: {
    greeting: (s) => `Beste klantenservice van ${s},`, introReturn: 'Graag wil ik de volgende aankoop retourneren.',
    introFault: 'Ik neem contact met u op over een probleem met de volgende aankoop.', purchaseDate: 'Aankoopdatum', receiptNumber: 'Bonnummer',
    store: 'Winkel', total: 'Betaald bedrag', items: 'Artikel(en)', reasonLabel: 'Reden',
    returnRequest: (d) => `Dit valt binnen uw retourtermijn (tot ${d}). Laat u mij weten hoe ik het artikel kan retourneren, en bevestigt u de terugbetaling op mijn oorspronkelijke betaalmethode?`,
    withdrawal: 'Hierbij herroep ik deze koop en verzoek ik om volledige terugbetaling binnen 14 dagen.',
    faultRequest: 'Graag verzoek ik u het artikel kosteloos te herstellen of te vervangen, of anders het aankoopbedrag terug te betalen.',
    attached: 'Een kopie van mijn kassabon is bijgevoegd.', closing: 'Met vriendelijke groet,', subjectReturn: 'Retourverzoek', subjectFault: 'Klacht over een defect product',
    reasons: {
      changedMind: 'Ik heb mij bedacht; het artikel is ongebruikt en compleet.', doesNotFit: 'Het artikel past niet; het is ongebruikt en compleet.',
      notAsDescribed: 'Het artikel komt niet overeen met de omschrijving.', wrongItem: 'Ik heb het verkeerde artikel ontvangen.',
      damagedOnArrival: 'Het artikel was beschadigd bij ontvangst.', stoppedWorking: 'Het artikel werkt niet meer.',
      faultyFromStart: 'Het artikel is al vanaf de aankoop defect.', missingParts: 'Er ontbreken onderdelen.', poorService: 'De service of kwaliteit was niet in orde.',
    },
  },
  de: {
    greeting: (s) => `Sehr geehrtes Kundenservice-Team von ${s},`, introReturn: 'ich möchte den folgenden Einkauf zurückgeben.',
    introFault: 'ich wende mich an Sie wegen eines Problems mit dem folgenden Einkauf.', purchaseDate: 'Kaufdatum', receiptNumber: 'Bonnummer',
    store: 'Filiale', total: 'Bezahlter Betrag', items: 'Artikel', reasonLabel: 'Grund',
    returnRequest: (d) => `Dies liegt innerhalb Ihrer Rückgabefrist (bis ${d}). Bitte teilen Sie mir mit, wie ich die Ware zurückgeben kann, und bestätigen Sie die Erstattung auf mein ursprüngliches Zahlungsmittel.`,
    withdrawal: 'Hiermit widerrufe ich den Kauf und bitte um vollständige Erstattung innerhalb von 14 Tagen.',
    faultRequest: 'Bitte reparieren oder ersetzen Sie den Artikel kostenlos oder erstatten Sie andernfalls den Kaufpreis.',
    attached: 'Eine Kopie meines Kassenbons liegt bei.', closing: 'Mit freundlichen Grüßen', subjectReturn: 'Rückgabe', subjectFault: 'Reklamation eines mangelhaften Produkts',
    reasons: {
      changedMind: 'Ich habe es mir anders überlegt; der Artikel ist unbenutzt und vollständig.', doesNotFit: 'Der Artikel passt nicht; er ist unbenutzt und vollständig.',
      notAsDescribed: 'Der Artikel entspricht nicht der Beschreibung.', wrongItem: 'Ich habe den falschen Artikel erhalten.',
      damagedOnArrival: 'Der Artikel war bei Erhalt beschädigt.', stoppedWorking: 'Der Artikel funktioniert nicht mehr.',
      faultyFromStart: 'Der Artikel ist seit dem Kauf defekt.', missingParts: 'Es fehlen Teile.', poorService: 'Service oder Qualität waren nicht in Ordnung.',
    },
  },
  fr: {
    greeting: (s) => `Madame, Monsieur, service client ${s},`, introReturn: 'je souhaite retourner l’achat suivant.',
    introFault: 'je vous contacte au sujet d’un problème avec l’achat suivant.', purchaseDate: 'Date d’achat', receiptNumber: 'Numéro de ticket',
    store: 'Magasin', total: 'Montant payé', items: 'Article(s)', reasonLabel: 'Motif',
    returnRequest: (d) => `Ce retour est dans votre délai de retour (jusqu’au ${d}). Merci de m’indiquer comment retourner l’article et de confirmer le remboursement sur mon moyen de paiement initial.`,
    withdrawal: 'Je vous notifie par la présente ma rétractation et demande le remboursement intégral sous 14 jours.',
    faultRequest: 'Je vous demande de réparer ou de remplacer l’article gratuitement, ou à défaut de me rembourser.',
    attached: 'Vous trouverez ci-joint une copie de mon ticket de caisse.', closing: 'Cordialement,', subjectReturn: 'Demande de retour', subjectFault: 'Réclamation pour produit défectueux',
    reasons: {
      changedMind: 'J’ai changé d’avis ; l’article est neuf et complet.', doesNotFit: 'L’article ne convient pas ; il est neuf et complet.',
      notAsDescribed: 'L’article ne correspond pas à sa description.', wrongItem: 'J’ai reçu le mauvais article.',
      damagedOnArrival: 'L’article était endommagé à la réception.', stoppedWorking: 'L’article ne fonctionne plus.',
      faultyFromStart: 'L’article est défectueux depuis l’achat.', missingParts: 'Il manque des pièces.', poorService: 'Le service ou la qualité n’étaient pas satisfaisants.',
    },
  },
  es: {
    greeting: (s) => `Estimado servicio de atención al cliente de ${s}:`, introReturn: 'Deseo devolver la siguiente compra.',
    introFault: 'Me pongo en contacto con ustedes por un problema con la siguiente compra.', purchaseDate: 'Fecha de compra', receiptNumber: 'Número de ticket',
    store: 'Tienda', total: 'Importe pagado', items: 'Artículo(s)', reasonLabel: 'Motivo',
    returnRequest: (d) => `Está dentro de su plazo de devolución (hasta el ${d}). Les ruego que me indiquen cómo devolver el artículo y confirmen el reembolso en mi método de pago original.`,
    withdrawal: 'Por la presente desisto de esta compra y solicito el reembolso íntegro en un plazo de 14 días.',
    faultRequest: 'Les ruego que reparen o sustituyan el artículo sin coste o, en su defecto, me reembolsen el importe.',
    attached: 'Adjunto una copia de mi ticket de compra.', closing: 'Atentamente,', subjectReturn: 'Solicitud de devolución', subjectFault: 'Reclamación por producto defectuoso',
    reasons: {
      changedMind: 'He cambiado de opinión; el artículo está sin usar y completo.', doesNotFit: 'El artículo no me queda bien; está sin usar y completo.',
      notAsDescribed: 'El artículo no corresponde con la descripción.', wrongItem: 'He recibido un artículo equivocado.',
      damagedOnArrival: 'El artículo llegó dañado.', stoppedWorking: 'El artículo ha dejado de funcionar.',
      faultyFromStart: 'El artículo es defectuoso desde la compra.', missingParts: 'Faltan piezas.', poorService: 'El servicio o la calidad no fueron aceptables.',
    },
  },
};

/** The statutory basis for a repair/replacement/refund claim in the letter's language; null where nothing specific applies. */
function legalBasis(country, lang) {
  const eu = EU_UK.has(country) && country !== 'GB';
  if (country === 'NL' && lang === 'nl') return 'Op grond van artikel 7:17 en 7:21 BW (conformiteit) heb ik recht op kosteloos herstel of vervanging, of, als dat niet mogelijk is, op ontbinding van de koop en terugbetaling.';
  if (country === 'DE' && lang === 'de') return 'Gemäß §§ 434, 437, 439 BGB mache ich meine gesetzlichen Gewährleistungsrechte geltend und bitte um Nacherfüllung (Reparatur oder Ersatz).';
  if (country === 'AT' && lang === 'de') return 'Ich mache hiermit meine gesetzlichen Gewährleistungsrechte nach dem österreichischen Gewährleistungsrecht (VGG) geltend und bitte um Verbesserung oder Austausch.';
  if (country === 'FR' && lang === 'fr') return 'Conformément aux articles L217-3 et suivants du Code de la consommation (garantie légale de conformité), je vous demande la réparation ou le remplacement du produit, ou à défaut son remboursement.';
  if (country === 'ES' && lang === 'es') return 'De acuerdo con la garantía legal de conformidad (Real Decreto Legislativo 1/2007, art. 114 y siguientes), solicito la reparación o sustitución del producto o, en su defecto, el reembolso.';
  if (country === 'BE' && lang === 'nl') return 'Op grond van de wettelijke garantie (artikel 1649bis e.v. Burgerlijk Wetboek) heb ik recht op kosteloos herstel of vervanging van het product.';
  if (country === 'GB') return 'Under the Consumer Rights Act 2015, goods must be of satisfactory quality and fit for purpose, and I am entitled to a repair, replacement or refund.';
  if (!eu) return null;
  return {
    nl: 'Op grond van de wettelijke garantie van conformiteit (EU-richtlijn 2019/771) heb ik recht op kosteloos herstel of vervanging.',
    de: 'Auf Grundlage der gesetzlichen Gewährleistung (EU-Richtlinie 2019/771) habe ich Anspruch auf kostenlose Reparatur oder Ersatz.',
    fr: 'Au titre de la garantie légale de conformité (directive (UE) 2019/771), j’ai droit à la réparation ou au remplacement sans frais.',
    es: 'En virtud de la garantía legal de conformidad (Directiva (UE) 2019/771), tengo derecho a la reparación o sustitución sin coste.',
    en: 'Under EU consumer law (Directive (EU) 2019/771, legal guarantee of conformity), I am entitled to a free repair or replacement, or otherwise a refund.',
  }[lang];
}

/** What the law gives the buyer, shown in the assistant (policy_engine.dart legalRightsNote). */
function legalRightsNote(country) {
  if (EU_UK.has(country) && country !== 'GB') return 'EU law gives you at least a 2-year legal guarantee on faulty goods, whatever the store\'s return policy says. Online orders can be cancelled within 14 days of delivery.';
  if (country === 'GB') return 'The Consumer Rights Act gives you 30 days to reject faulty goods for a full refund, and up to 6 years to claim for faults. Online orders can be cancelled within 14 days of delivery.';
  if (country === 'AU') return 'Australian Consumer Law gives you a refund, repair or replacement for faulty goods, regardless of the store\'s return policy.';
  return null;
}

const LOCALE = { nl: 'nl-NL', de: 'de-DE', fr: 'fr-FR', es: 'es-ES' };
function writeLetter({ r, items, reason, lang, sender }) {
  const t = T[lang];
  const locale = LOCALE[lang] || (r.country === 'US' ? 'en-US' : 'en-GB');
  const day = (iso) => new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
  const cash = (v) => { try { return new Intl.NumberFormat(locale, { style: 'currency', currency: r.currency || 'USD' }).format(v); } catch { return `${Number(v).toFixed(2)} ${r.currency || ''}`; } };
  const fault = FAULTS.has(reason);
  const online = r.isOnlineOrder && EU_UK.has(r.country);
  const prices = Array.isArray(r.itemPrices) && r.itemPrices.length === (r.items || []).length ? r.itemPrices : null;
  const lines = [t.greeting(r.store), '', fault ? t.introFault : t.introReturn, '', `${t.purchaseDate}: ${day(r.purchaseDate)}`];
  if (r.receiptNumber) lines.push(`${t.receiptNumber}: ${r.receiptNumber}`);
  if (r.storeAddress) lines.push(`${t.store}: ${r.storeAddress}`);
  lines.push(`${t.total}: ${cash(Number(r.total || 0))}`, '', `${t.items}:`);
  items.forEach((it) => {
    const i = (r.items || []).indexOf(it);
    lines.push(prices && i >= 0 ? `- ${it} (${cash(Number(prices[i]))})` : `- ${it}`);
  });
  lines.push('', `${t.reasonLabel}: ${t.reasons[reason]}`, '');
  if (fault) {
    lines.push(t.faultRequest);
    const legal = legalBasis(r.country, lang);
    if (legal) lines.push(legal);
  } else {
    lines.push(online ? t.withdrawal : t.returnRequest(day(r.returnDeadline)));
  }
  lines.push('', t.attached, '', t.closing, sender);
  const subject = `${fault ? t.subjectFault : t.subjectReturn} – ${r.store}${r.receiptNumber ? ` – ${r.receiptNumber}` : ''}`;
  return `${subject}\n\n${lines.join('\n')}`;
}

// ------------------------------------------------------------------ module
export function initHelp(ctx) {
  const { auth, db, functions, h } = ctx;
  const { $, $$, esc, money, short, daysLeft, isDone, say } = h;
  const call = (name, data, timeout = 70000) => httpsCallable(functions, name, { timeout })(data).then((x) => x.data);
  const uid = () => auth.currentUser?.uid;
  const english = new Intl.DisplayNames(['en'], { type: 'region' });
  const httpsOnly = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null);
  const storeKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60) || 'store';
  const receiptsOf = () => ctx.receipts();
  const byId = (id) => receiptsOf().find((x) => x.id === id);

  let checks = {}; // receiptId -> users/{uid}/priceChecks doc
  let policies = {}; // store|country -> price adjustment policy
  let cards = [];
  let lookups = 0;
  const inflight = new Map();

  async function load(id) {
    checks = {}; policies = {}; cards = []; lookups = 0;
    const get = (name) => getDocs(collection(db, 'users', id, name)).catch(() => ({ docs: [] }));
    const [c, p, k] = await Promise.all([get('priceChecks'), get('pricePolicies'), get('cards')]);
    if (uid() !== id) return;
    c.docs.forEach((d) => (checks[d.id] = d.data()));
    p.docs.forEach((d) => (policies[d.id] = d.data()));
    cards = k.docs.map((d) => ({ id: d.id, ...d.data() }));
  }

  // ---------------------------------------------------------------- web search through the app's proxy
  async function search(input, preset = 'low') {
    const res = await call('aiPerplexity', { body: JSON.stringify({ preset, input }) }, 70000);
    if (res.status !== 200) throw new Error(`search ${res.status}`);
    const data = JSON.parse(res.body);
    let text = '';
    for (const item of data.output || []) {
      if (item.type !== 'message') continue;
      for (const c of item.content || []) if (c.type === 'output_text') text = String(c.text || '');
    }
    const m = text.replace(/```json|```/g, '').match(/\{[\s\S]*\}/);
    if (!m) throw new Error('no json');
    return JSON.parse(m[0].replace(/\s*\[(?:web:)?\d+(?:,\s*(?:web:)?\d+)*\]/g, '').replace(/,(\s*[}\]])/g, '$1'));
  }
  const text = (v) => { const s = v == null ? '' : String(v).trim(); return s && s !== 'null' ? s : null; };
  const int = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };
  const today = () => new Date().toISOString().slice(0, 10);

  // ---------------------------------------------------------------- price adjustment
  const polKey = (r) => `${storeKey(r.store)}_${r.country || 'US'}`;
  const isProduct = (r) => (r.receiptType || 'product') === 'product';

  async function lookUpPolicy(r) {
    const key = polKey(r);
    const cached = policies[key];
    if (cached && Date.now() - new Date(cached.checkedAt).getTime() < POLICY_DAYS * DAY) return cached;
    if (inflight.has(key)) return inflight.get(key);
    if (lookups >= LOOKUPS_PER_VISIT) return null;
    lookups++;
    const where = ` in ${r.country && r.country !== 'US' ? english.of(r.country) : 'the United States'}`;
    const job = search(`Today is ${today()}. Find the CURRENT price adjustment policy of the retailer "${r.store}"${where}, from the retailer's own website first.

A price adjustment means the store refunds the difference when its OWN price for an item drops within a number of days after purchase. Competitor price matching at the time of purchase does not count.
Report only what applies to a purchase made TODAY (${today()}). Ignore promotions or seasonal price promises whose purchase dates have already ended.

Return ONLY valid JSON:
{"priceAdjustmentDays": <integer days, 0 if the store does not offer price adjustments after purchase>, "conditions": "<one short sentence: how to claim and main exclusions, or null>", "source": "<exact URL that states the policy>", "claimEmail": "<the store's customer service email address that handles such requests, only if published on its website, else null>", "claimUrl": "<URL of the page where a customer asks for it: chat, contact form or order help page, else null>", "extendedUntil": "<YYYY-MM-DD or null>"}
Use 0 if you can't verify that the store offers it. Never guess.
If the window is tied to the return period (e.g. "during the return and exchange period") and a holiday return extension applies to purchases made today, set extendedUntil to that last date (YYYY-MM-DD) and keep priceAdjustmentDays as the normal number of days; otherwise extendedUntil is null. The conditions sentence must agree with these numbers.`)
      .then(async (d) => {
        const email = text(d.claimEmail);
        const url = text(d.claimUrl);
        const ext = text(d.extendedUntil);
        const p = {
          store: r.store, country: r.country || 'US', days: Math.max(0, Math.min(90, int(d.priceAdjustmentDays) || 0)),
          conditions: text(d.conditions), source: httpsOnly(text(d.source)),
          claimEmail: email && /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email) ? email : null,
          claimUrl: url && /^https?:\/\//.test(url) ? url : null,
          extendedUntil: ext && /^\d{4}-\d{2}-\d{2}$/.test(ext) ? ext : null,
          checkedAt: new Date().toISOString(),
        };
        policies[key] = p;
        await setDoc(doc(db, 'users', uid(), 'pricePolicies', key), p).catch(() => {});
        return p;
      })
      .catch(() => null)
      .finally(() => inflight.delete(key));
    inflight.set(key, job);
    return job;
  }

  /** The last day to claim for this purchase, holiday extension included (PricePolicy.endFor). */
  function windowEnd(r) {
    const p = policies[polKey(r)];
    // Not looked up here yet: the window the app (or an earlier visit) handed to the daily check.
    if (!p) { const u = checks[r.id]?.until; return u?.toDate ? u.toDate() : null; }
    if (p.days <= 0 || !isProduct(r) || !r.purchaseDate) return null;
    const bought = new Date(r.purchaseDate);
    const normal = new Date(bought.getTime() + p.days * DAY);
    const ext = p.extendedUntil ? new Date(`${p.extendedUntil}T23:59:00`) : null;
    if (ext && ext > normal && bought < ext && (ext - bought) / DAY <= 80) return ext;
    return normal;
  }
  const isOpen = (r) => { const e = windowEnd(r); return Boolean(e && e > new Date() && !isDone(r)); };

  /** The item worth checking: the priciest one with its price, or the only item with the total. */
  function priciest(r) {
    const items = r.items || [];
    const prices = r.itemPrices;
    if (!items.length) return null;
    if (Array.isArray(prices) && prices.length === items.length) {
      let best = 0;
      prices.forEach((p, i) => { if (Number(p) > Number(prices[best])) best = i; });
      return Number(prices[best]) > 0 ? { item: items[best], paid: Number(prices[best]) } : null;
    }
    return items.length === 1 && Number(r.total) > 0 ? { item: items[0], paid: Number(r.total) } : null;
  }
  const worth = (paid, now) => now > 0 && now <= paid * 0.97 && paid - now >= 1;

  function dropFor(r) {
    const c = checks[r.id];
    if (!c || typeof c.now !== 'number' || !worth(c.paid, c.now)) return null;
    const end = windowEnd(r);
    if (end && end < new Date()) return null; // too late to ask
    return { item: c.item, paid: c.paid, now: c.now, currency: c.currency || r.currency || 'USD', url: httpsOnly(c.url), requestedAt: c.requestedAt || null };
  }

  /** Looks up the policies of recent purchases and hands open windows to the daily server check, like the app. */
  async function sync() {
    const id = uid();
    const recent = receiptsOf().filter((r) => isProduct(r) && !isDone(r) && r.purchaseDate && Date.now() - new Date(r.purchaseDate) < 60 * DAY);
    let changed = false;
    for (const r of recent) {
      if (uid() !== id) return;
      const before = policies[polKey(r)];
      const p = await lookUpPolicy(r);
      if (p && p !== before) changed = true;
      const end = windowEnd(r);
      const it = priciest(r);
      if (!end || end < new Date() || !it) continue;
      const c = checks[r.id];
      if (c && c.item === it.item && c.until?.toMillis?.() === end.getTime()) continue;
      const data = { store: r.store, item: it.item, paid: it.paid, currency: r.currency || 'USD', countryName: english.of(r.country || 'US'), until: Timestamp.fromDate(end) };
      await setDoc(doc(db, 'users', id, 'priceChecks', r.id), data, { merge: true }).catch(() => {});
      checks[r.id] = { ...c, ...data };
      changed = true;
    }
    if (changed) ctx.changed();
  }

  // ---------------------------------------------------------------- cards
  const sameNetwork = (a, b) => !a || !b || String(a).toLowerCase().replace(/\s/g, '') === String(b).toLowerCase().replace(/\s/g, '');
  const cardFor = (r) => (r.cardLast4 ? cards.find((c) => c.last4 === String(r.cardLast4) && sameNetwork(c.network, r.cardNetwork)) : null);
  const addMonths = (d, n) => { const x = new Date(d); x.setMonth(x.getMonth() + n); return x; };

  function warrantiesOf(r) {
    if ((r.itemWarranties || []).length) return r.itemWarranties;
    return r.manufacturerWarrantyExpiration ? [{ itemName: r.warrantyItemName || (r.items || [])[0], warrantyMonths: r.manufacturerWarrantyMonths, warrantyExpiration: r.manufacturerWarrantyExpiration }] : [];
  }

  /** What a card adds to one purchase (CardBenefits.forReceipt). */
  function benefits(r, card) {
    const now = new Date();
    const extended = [];
    if (card.extendedWarrantyMonths > 0) {
      warrantiesOf(r).forEach((w) => {
        const months = int(w.warrantyMonths);
        if (!months || months <= 0 || !w.warrantyExpiration) return;
        if (card.maxOriginalWarrantyMonths && months > card.maxOriginalWarrantyMonths) return;
        const end = addMonths(w.warrantyExpiration, card.extendedWarrantyMonths);
        if (end > now) extended.push({ item: w.itemName, end });
      });
    }
    const bought = new Date(r.purchaseDate);
    const ret = card.returnProtectionDays > 0 ? new Date(bought.getTime() + card.returnProtectionDays * DAY) : null;
    const pur = card.purchaseProtectionDays > 0 ? new Date(bought.getTime() + card.purchaseProtectionDays * DAY) : null;
    return {
      extended,
      returnUntil: ret && ret > now && (!r.returnDeadline || ret > new Date(r.returnDeadline)) ? ret : null,
      purchaseUntil: pur && pur > now ? pur : null,
    };
  }

  async function lookUpCard(name, last4) {
    const d = await search(`Today is ${today()}. Find the CURRENT built-in purchase benefits of the payment card "${name}", using the issuer's official benefits guide or card page first.

Rules:
- "extendedWarrantyMonths": extra months the card adds to an eligible manufacturer warranty (e.g. 12 for "extends by one additional year"). 0 if the card has no extended warranty.
- "maxOriginalWarrantyMonths": the longest original warranty that still qualifies (e.g. 36 for "warranties of 3 years or less"), or null if not limited.
- "returnProtectionDays": days from purchase during which the card refunds an item the store won't take back. 0 if none.
- "purchaseProtectionDays": days from purchase that damage or theft is covered. 0 if none.
- Benefits change: report what applies today. Use 0 or null when you can't verify a benefit. Never guess.

Return ONLY valid JSON:
{"cardName": "<official card name>", "network": "Visa" | "Mastercard" | "American Express" | "Discover" | null, "extendedWarrantyMonths": <int>, "maxOriginalWarrantyMonths": <int or null>, "returnProtectionDays": <int>, "purchaseProtectionDays": <int>, "summary": "<one plain-English sentence>", "source": "<exact URL that states these benefits>"}`);
    const clamp = (v, max) => Math.max(0, Math.min(max, int(v) || 0));
    return {
      id: crypto.randomUUID(), name: text(d.cardName) || name, network: text(d.network), last4: last4 || null,
      extendedWarrantyMonths: clamp(d.extendedWarrantyMonths, 60), maxOriginalWarrantyMonths: int(d.maxOriginalWarrantyMonths),
      returnProtectionDays: clamp(d.returnProtectionDays, 365), purchaseProtectionDays: clamp(d.purchaseProtectionDays, 365),
      summary: text(d.summary), source: httpsOnly(text(d.source)), checkedAt: new Date().toISOString(),
    };
  }

  // ---------------------------------------------------------------- savings and status
  const savingFor = (id) => ctx.savings().find((s) => s.id === id) || null;
  async function recordSaving(entry) {
    await setDoc(doc(db, 'users', uid(), 'savings', entry.id), entry);
    await setDoc(doc(db, 'users', uid()), { deletedSavings: arrayRemove(entry.id) }, { merge: true }).catch(() => {});
    ctx.setSavings([...ctx.savings().filter((s) => s.id !== entry.id), entry]);
  }
  async function removeSaving(id) {
    if (!savingFor(id)) return;
    await deleteDoc(doc(db, 'users', uid(), 'savings', id));
    // The app copies entries it still has back up; this list tells it the entry was removed on purpose.
    await setDoc(doc(db, 'users', uid()), { deletedSavings: arrayUnion(id) }, { merge: true }).catch(() => {});
    ctx.setSavings(ctx.savings().filter((s) => s.id !== id));
  }
  async function setStatus(r, status) {
    const now = new Date().toISOString();
    const changes = { status, statusUpdatedAt: now, modifiedAt: now };
    await updateDoc(doc(db, 'users', uid(), 'receipts', r.id), changes);
    Object.assign(r, changes);
    if (status == null) await removeSaving(`refund_${r.id}`).catch(() => {});
    ctx.changed();
  }

  // ---------------------------------------------------------------- the small dialog
  const box = $('[data-dialog="help"]');
  const body = $('[data-help]');
  let onBoxClick = null;
  function openBox(html, wide = false, handler = null) {
    body.innerHTML = html;
    box.classList.toggle('dash-dialog-wide', wide);
    onBoxClick = handler;
    if (!box.open) box.showModal();
    body.scrollTop = 0;
  }
  box.addEventListener('click', (ev) => {
    if (ev.target === box || ev.target.closest('[data-b="close"]')) return box.close();
    onBoxClick?.(ev);
  });
  box.addEventListener('close', () => { onBoxClick = null; });

  /** "How much did you get back?" Resolves with the amount, or null. */
  function askAmount(title, note, initial, currency) {
    return new Promise((resolve) => {
      let done = false;
      openBox(`<form class="dash-edit" data-b-form>
        <div class="dash-card-head"><h3>${esc(title)}</h3><button class="linkish" type="button" data-b="close">Close</button></div>
        ${note ? `<p class="muted">${esc(note)}</p>` : ''}
        <label>Amount (${esc(currency)})<input name="amount" inputmode="decimal" value="${initial ? Number(initial).toFixed(2) : ''}" required></label>
        <p class="account-msg bad" data-b-msg></p>
        <div class="dash-row dash-edit-actions"><button class="btn btn-primary btn-sm" type="submit">Save</button></div>
      </form>`);
      const form = $('[data-b-form]', body);
      form.amount.focus();
      form.amount.select();
      form.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const v = Number(String(form.amount.value).replace(/[^\d.,]/g, '').replace(',', '.'));
        if (!Number.isFinite(v) || v <= 0) { $('[data-b-msg]', body).textContent = 'Type the amount, like 24.99.'; return; }
        done = true;
        box.close();
        resolve(Math.round(v * 100) / 100);
      });
      box.addEventListener('close', () => { if (!done) resolve(null); }, { once: true });
    });
  }

  /** Copies text; falls back to the old way when the clipboard API is missing, refused or stuck. */
  async function copy(textToCopy) {
    try {
      await Promise.race([navigator.clipboard.writeText(textToCopy), new Promise((_, no) => setTimeout(no, 1500))]);
      return true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = textToCopy;
      ta.style.cssText = 'position:fixed;opacity:0';
      body.append(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { /* not allowed */ }
      ta.remove();
      return ok;
    }
  }
  const mailto = (to, subject, text) => `mailto:${encodeURIComponent(to || '').replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  const sender = () => auth.currentUser?.displayName?.trim() || auth.currentUser?.email || '';

  // ---------------------------------------------------------------- return and complaint assistant
  function reasonsFor(r, problem) {
    const foodOrService = ['food', 'service'].includes(r.receiptType);
    const open = !isDone(r) && daysLeft(r.returnDeadline) !== null && daysLeft(r.returnDeadline) >= 0;
    if (foodOrService) return ['poorService', 'wrongItem', 'notAsDescribed', 'damagedOnArrival'];
    if (problem || !open) return ['stoppedWorking', 'faultyFromStart', 'damagedOnArrival', 'missingParts', 'notAsDescribed', 'wrongItem'];
    return ['changedMind', 'doesNotFit', 'notAsDescribed', 'wrongItem', 'damagedOnArrival', 'stoppedWorking'];
  }

  function assistant(r, problem = false) {
    const items = (r.items || []).filter(Boolean);
    const foodOrService = ['food', 'service'].includes(r.receiptType);
    const st = { step: 'reason', reason: null, chosen: new Set(items.length === 1 ? items : []), lang: langFor(r.country), letter: '', to: r.storeEmail || '', took: false, open: false };
    const left = daysLeft(r.returnDeadline);
    const returnOpen = !isDone(r) && left !== null && left >= 0;
    const title = problem || foodOrService ? 'Report a problem' : 'Return items';
    const head = (h, sub) => `<div class="dash-card-head"><h3>${esc(title)}</h3><button class="linkish" type="button" data-b="close">Close</button></div>
      <h2 class="assist-h">${h}</h2>${sub ? `<p class="muted">${sub}</p>` : ''}`;
    const notice = (tone, t, b) => `<div class="assist-note ${tone}"><strong>${esc(t)}</strong><span>${esc(b)}</span></div>`;
    const compose = () => { st.letter = writeLetter({ r, items: [...st.chosen], reason: st.reason, lang: st.lang, sender: sender() }); };
    const split = () => { const i = st.letter.indexOf('\n\n'); return i < 0 ? [`${problem ? 'Complaint' : 'Return'} – ${r.store}`, st.letter] : [st.letter.slice(0, i), st.letter.slice(i + 2)]; };
    const prices = Array.isArray(r.itemPrices) && r.itemPrices.length === items.length ? r.itemPrices : null;

    function render() {
      if (st.step === 'reason') {
        return `${head('What happened?', `${esc(r.store)} · ${short(r.purchaseDate)}`)}
          ${!returnOpen && !foodOrService && !problem && r.returnDeadline ? notice('warn', `The return window closed on ${short(r.returnDeadline)}`, 'You can still claim for faulty items. Pick what went wrong below.') : ''}
          <div class="assist-choices">${reasonsFor(r, problem).map((k) => `<button type="button" class="add-option" data-b="reason" data-k="${k}"><span><strong>${esc(REASON_LABEL[k])}</strong></span></button>`).join('')}</div>`;
      }
      if (st.step === 'items') {
        const all = st.chosen.size === items.length;
        return `${head('Which items?')}
          <p><button class="linkish" type="button" data-b="all">${all ? 'Clear selection' : 'Select all'}</button></p>
          <ul class="assist-items">${items.map((it, i) => `<li><label><input type="checkbox" data-b="item" data-i="${i}"${st.chosen.has(it) ? ' checked' : ''}> <span>${esc(it)}</span>${prices ? `<strong>${money(Number(prices[i]), r.currency)}</strong>` : ''}</label></li>`).join('')}</ul>
          <div class="dash-row assist-foot"><button class="btn btn-ghost btn-sm" type="button" data-b="back">Back</button>
          <button class="btn btn-primary btn-sm" type="button" data-b="next"${st.chosen.size ? '' : ' disabled'}>Continue</button></div>`;
      }
      const fault = FAULTS.has(st.reason);
      const legal = fault ? legalRightsNote(r.country) : null;
      const now = new Date();
      const warranty = fault ? warrantiesOf(r).find((w) => st.chosen.has(w.itemName) && w.warrantyExpiration && new Date(w.warrantyExpiration) > now) : null;
      const wInfo = warranty && ((r.itemWarranties || []).find((x) => x.itemName === warranty.itemName) || r);
      const [subject, text] = split();
      const img = httpsOnly(r.imageUrl);
      return `${head(fault ? 'You\'re entitled to a fix' : 'Here\'s how to return it',
          fault ? 'Faulty goods must be repaired, replaced or refunded.' : returnOpen ? `You have until ${short(r.returnDeadline)} (${left === 0 ? 'last day' : left === 1 ? '1 day left' : `${left} days left`}).` : '')}
        ${!fault && !returnOpen ? notice('warn', 'Outside the return window', 'The store doesn\'t have to accept this anymore, but many do as a goodwill gesture. Asking politely in store works best.') : ''}
        ${legal ? notice('info', 'Your legal rights', legal) : ''}
        ${!foodOrService ? `<div class="assist-opt best"><h4>Take it back to the store <span class="tag ok">Best</span></h4><p class="muted small">Fastest way to get your money back.</p>
          <ul class="assist-check"><li>Your receipt (show it from your phone, or print it)</li><li>${fault ? 'The item and all its accessories' : 'The item, unused, in its original packaging'}</li><li>The card you paid with</li></ul>
          <div class="dash-row"><button class="btn btn-primary btn-sm" type="button" data-b="counter">Show at the returns desk</button>
          <a class="btn btn-ghost btn-sm" data-b="took" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([r.store, r.storeAddress].filter(Boolean).join(', '))}" target="_blank" rel="noopener">Directions</a></div></div>` : ''}
        <div class="assist-opt"><h4>Email the store</h4><p class="muted small">We've written the letter for you. Check it, then send it from your own email.</p>
          <div class="dash-row assist-langs" role="group" aria-label="Letter language">${Object.entries(LANGS).map(([k, n]) => `<button type="button" class="chip" data-b="lang" data-k="${k}" aria-pressed="${k === st.lang}">${n}</button>`).join('')}</div>
          <label class="assist-to">To<input data-b-to type="email" placeholder="Store's email address" value="${esc(st.to)}"></label>
          ${st.to ? '' : '<p class="muted small">Not found automatically. Add it, or send without.</p>'}
          <textarea data-b-letter rows="14" aria-label="Letter">${esc(st.letter)}</textarea>
          <div class="dash-row"><a class="btn btn-primary btn-sm" data-b="mail" href="${esc(mailto(st.to, subject, text))}">Open email app</a>
          <button class="btn btn-ghost btn-sm" type="button" data-b="copy">Copy text</button>
          ${img ? `<a class="linkish" href="${esc(img)}" target="_blank" rel="noopener" data-b="took">Open the receipt to attach it</a>` : ''}</div></div>
        ${r.storePhone ? `<div class="assist-opt"><h4>Call the store</h4><p><a data-b="took" href="tel:${esc(String(r.storePhone).replace(/[^\d+]/g, ''))}">${esc(r.storePhone)}</a></p></div>` : ''}
        ${httpsOnly(r.returnPolicyUrl) ? `<div class="assist-opt"><h4>Use the store's online return page</h4><p><a data-b="took" href="${esc(r.returnPolicyUrl)}" target="_blank" rel="noopener">${esc(new URL(r.returnPolicyUrl).host)}</a></p></div>` : ''}
        ${warranty ? `<div class="assist-opt"><h4>Use the ${esc(wInfo.manufacturer || 'manufacturer')} warranty</h4><p class="muted small">Covered until ${short(warranty.warrantyExpiration)}.</p>
          <p class="small">${[wInfo.manufacturerPhone && `<a data-b="took" href="tel:${esc(String(wInfo.manufacturerPhone).replace(/[^\d+]/g, ''))}">${esc(wInfo.manufacturerPhone)}</a>`, httpsOnly(wInfo.manufacturerWebsite) && `<a data-b="took" href="${esc(wInfo.manufacturerWebsite)}" target="_blank" rel="noopener">Support website</a>`].filter(Boolean).join(' · ')}</p></div>` : ''}
        <p class="fineprint">ReturnGuards gives general guidance, not legal advice.</p>
        <div class="dash-row assist-foot"><button class="btn btn-ghost btn-sm" type="button" data-b="back">Back</button>
          <button class="btn btn-primary btn-sm" type="button" data-b="sent"${st.took ? '' : ' disabled title="Send or show it first"'}>Done, I've sent it</button></div>`;
    }

    const show = () => {
      openBox(render(), st.step === 'plan', onClick);
      const ta = $('[data-b-letter]', body);
      ta?.addEventListener('input', () => { st.letter = ta.value; refreshMail(); });
      const to = $('[data-b-to]', body);
      to?.addEventListener('input', () => { st.to = to.value.trim(); refreshMail(); });
    };
    const refreshMail = () => { const [s, t] = split(); const a = $('[data-b="mail"]', body); if (a) a.href = mailto(st.to, s, t); };
    const took = () => { st.took = true; const b = $('[data-b="sent"]', body); if (b) { b.disabled = false; b.removeAttribute('title'); } };

    async function onClick(ev) {
      const el = ev.target.closest('[data-b]');
      if (!el) return;
      const act = el.dataset.b;
      if (act === 'reason') { st.reason = el.dataset.k; st.step = items.length > 1 ? 'items' : 'plan'; if (st.step === 'plan') compose(); return show(); }
      if (act === 'item') { const it = items[Number(el.dataset.i)]; el.checked ? st.chosen.add(it) : st.chosen.delete(it); $('[data-b="next"]', body).disabled = !st.chosen.size; return; }
      if (act === 'all') { st.chosen = st.chosen.size === items.length ? new Set() : new Set(items); return show(); }
      if (act === 'next') { st.step = 'plan'; compose(); return show(); }
      if (act === 'back') { st.step = st.step === 'plan' && items.length > 1 ? 'items' : 'reason'; return show(); }
      if (act === 'lang') { st.lang = el.dataset.k; compose(); return show(); }
      if (act === 'counter') { ctx.counterView(r); return took(); }
      if (act === 'copy') { took(); const ok = await copy(st.letter); el.textContent = ok ? 'Copied ✓' : 'Select the text and copy it'; return; }
      if (act === 'mail' || act === 'took') return took();
      if (act === 'sent') {
        const complaint = FAULTS.has(st.reason) || foodOrService;
        try {
          await setStatus(r, complaint ? 'complaint_pending' : 'return_pending');
          box.close();
          ctx.openDetail(r.id);
          say(complaint ? 'Complaint started. We\'ll keep it with the purchase.' : 'Return started. Mark it once your refund arrives.');
        } catch { say('Couldn\'t save that. Try again.', true); }
      }
    }
    show();
  }

  // ---------------------------------------------------------------- price-drop request to the store
  function claim(r) {
    const d = dropFor(r);
    if (!d) return;
    const p = policies[polKey(r)] || {};
    const cash = (v) => money(v, d.currency);
    const order = String(r.receiptNumber || '').trim();
    const subject = `Price adjustment request: ${d.item}`;
    const message = `Hello ${r.store},\n\nOn ${short(r.purchaseDate)} I bought ${d.item} from you for ${cash(d.paid)}. You now sell it for ${cash(d.now)}. ${d.url || ''}\n${order ? `Order/receipt number: ${order}\n` : ''}\nUnder your price adjustment policy, could you please refund the difference of ${cash(d.paid - d.now)}? My receipt is attached.\n\nThank you!`;
    const to = [r.storeEmail, p.claimEmail].map((e) => String(e || '').trim()).find((e) => e.includes('@')) || '';
    const img = httpsOnly(r.imageUrl);
    let text = message;
    const done = async () => {
      const at = new Date().toISOString();
      checks[r.id] = { ...checks[r.id], requestedAt: at };
      await setDoc(doc(db, 'users', uid(), 'priceChecks', r.id), { requestedAt: at }, { merge: true }).catch(() => {});
      ctx.openDetail(r.id);
    };
    openBox(`<div class="dash-card-head"><h3>Ask ${esc(r.store)} for ${esc(cash(d.paid - d.now))}</h3><button class="linkish" type="button" data-b="close">Close</button></div>
      <p class="muted">${to ? `Send it to <strong>${esc(to)}</strong> from your own email.` : p.claimUrl ? `${esc(r.store)} takes these requests in its chat or contact form: copy the message and paste it there.` : 'Send it to the store by email or in its chat.'}</p>
      <label class="assist-to">Subject<input value="${esc(subject)}" readonly></label>
      <textarea data-b-letter rows="11" aria-label="Message">${esc(message)}</textarea>
      <div class="dash-row">${to ? `<a class="btn btn-primary btn-sm" data-b="mail" href="${esc(mailto(to, subject, text))}">Open email app</a>` : ''}
        ${p.claimUrl ? `<a class="btn ${to ? 'btn-ghost' : 'btn-primary'} btn-sm" data-b="page" href="${esc(p.claimUrl)}" target="_blank" rel="noopener">Copy and open ${esc(r.store)}'s help page</a>` : ''}
        <button class="btn btn-ghost btn-sm" type="button" data-b="copy">Copy text</button>
        ${img ? `<a class="linkish" href="${esc(img)}" target="_blank" rel="noopener">Open the receipt to attach it</a>` : ''}</div>`, true, async (ev) => {
      const el = ev.target.closest('[data-b]');
      if (!el) return;
      if (!['copy', 'page', 'mail'].includes(el.dataset.b)) return;
      done();
      if (el.dataset.b === 'copy') { const ok = await copy(text); el.textContent = ok ? 'Copied ✓' : 'Select the text and copy it'; }
      if (el.dataset.b === 'page') await copy(text);
    });
    const ta = $('[data-b-letter]', body);
    ta.addEventListener('input', () => { text = ta.value; const a = $('[data-b="mail"]', body); if (a) a.href = mailto(to, subject, text); });
  }

  // ---------------------------------------------------------------- inside a purchase
  const ago = (iso) => { const n = Math.floor((Date.now() - new Date(iso)) / DAY); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`; };

  function detailHtml(r) {
    const parts = [];
    const foodOrService = ['food', 'service'].includes(r.receiptType);
    const left = daysLeft(r.returnDeadline);
    const canReturn = !foodOrService && !isDone(r) && left !== null && left >= 0;
    // Status: start a return, follow one up, or what came of it.
    if (['return_pending', 'complaint_pending'].includes(r.status)) {
      const complaint = r.status === 'complaint_pending';
      parts.push(`<div class="assist-status"><div><strong>${complaint ? 'Complaint in progress' : 'Return in progress'}</strong><span class="muted small">Started ${r.statusUpdatedAt ? ago(r.statusUpdatedAt) : ''}</span></div>
        <div class="dash-row"><button class="btn btn-primary btn-sm" type="button" data-h="${complaint ? 'sorted' : 'refund'}">${complaint ? 'It\'s sorted' : 'Got my refund'}</button>
        <button class="btn btn-ghost btn-sm" type="button" data-h="${complaint ? 'problem' : 'return'}">Follow up</button>
        <button class="linkish" type="button" data-h="cancel">Cancel request</button></div></div>`);
    } else if (isDone(r)) {
      const s = savingFor(`refund_${r.id}`);
      parts.push(`<div class="assist-status done"><div><strong>${r.status === 'returned' ? (s ? `Returned · ${money(s.amount, s.currency)} refunded` : 'Returned and refunded') : 'Resolved'}</strong></div>
        <button class="linkish" type="button" data-h="undo">Undo</button></div>`);
    } else {
      parts.push(`<div class="dash-row assist-start">${canReturn ? `<button class="btn btn-primary btn-sm" type="button" data-h="return">Return items · ${left === 0 ? 'last day' : `${left} day${left === 1 ? '' : 's'} left`}</button>` : ''}
        <button class="btn btn-ghost btn-sm" type="button" data-h="problem">${foodOrService ? 'Report a problem' : 'Something wrong with it?'}</button>
        <button class="linkish" type="button" data-h="refund">I already got my money back</button></div>`);
    }

    // Price drop: a found drop, or the open window.
    const d = dropFor(r);
    const end = windowEnd(r);
    const p = policies[polKey(r)];
    if (d && !isDone(r)) {
      const got = savingFor(`pricedrop_${r.id}`);
      parts.push(`<h4>Price drop</h4><div class="assist-drop">
        <p><strong>${esc(d.item)}</strong> is now <strong>${money(d.now, d.currency)}</strong> at ${esc(r.store)}. You paid ${money(d.paid, d.currency)}.</p>
        ${got ? `<p class="good">You got ${money(got.amount, got.currency)} back. <button class="linkish" type="button" data-h="undoDrop">Undo</button></p>` : `
        <p>Ask for the <strong>${money(d.paid - d.now, d.currency)}</strong> difference${end ? ` before ${short(end.toISOString())}` : ''}.</p>
        ${d.requestedAt ? `<p class="muted small">Request sent on ${short(d.requestedAt)}. Click "I got the difference" once it's refunded.</p>` : ''}
        <div class="dash-row"><button class="btn btn-primary btn-sm" type="button" data-h="claim">${d.requestedAt ? 'Send the request again' : 'Request my refund'}</button>
        ${d.url ? `<a class="btn btn-ghost btn-sm" href="${esc(d.url)}" target="_blank" rel="noopener">See new price</a>` : ''}
        <button class="linkish" type="button" data-h="gotDrop">I got the difference</button></div>`}</div>`);
    } else if (end && isOpen(r)) {
      parts.push(`<h4>Price protection <span class="tag ok">watching</span></h4>
        <p>If ${esc(r.store)} lowers its price before <strong>${short(end.toISOString())}</strong>, it refunds the difference. We check its price every day${priciest(r) ? ` for ${esc(priciest(r).item)}` : ''}.</p>
        ${p?.conditions ? `<p class="muted small">${esc(p.conditions)}</p>` : ''}${p?.source ? `<p class="small"><a href="${esc(p.source)}" target="_blank" rel="noopener">${esc(r.store)}'s price adjustment policy</a></p>` : ''}`);
    }

    // Card benefits.
    const card = cardFor(r);
    if (card) {
      const b = benefits(r, card);
      const rows = [
        ...b.extended.map((x) => `Warranty${x.item ? ` on ${esc(x.item)}` : ''} extended to <strong>${short(x.end.toISOString())}</strong>`),
        b.returnUntil && `Return protection until <strong>${short(b.returnUntil.toISOString())}</strong>, if the store won't take it back`,
        b.purchaseUntil && `Damage and theft covered until <strong>${short(b.purchaseUntil.toISOString())}</strong>`,
      ].filter(Boolean);
      parts.push(`<h4>Card benefits</h4><p class="small">Paid with your <strong>${esc(card.name)}</strong>${card.last4 ? ` ···· ${esc(card.last4)}` : ''}.</p>
        ${rows.length ? `<ul class="assist-check">${rows.map((x) => `<li>${x}</li>`).join('')}</ul>` : '<p class="muted small">Nothing extra for this purchase right now.</p>'}
        <p class="muted small">Card benefits change. Check your card's benefit guide before you claim.</p>`);
    } else if (r.cardLast4 && !isDone(r)) {
      parts.push(`<p class="muted small assist-cardhint">Paid with ${esc(r.cardNetwork || 'a card')} ···· ${esc(r.cardLast4)}. <a href="#money" data-h="cards">Add this card</a> to see the extra warranty and protection it gives.</p>`);
    }
    return parts.join('');
  }

  async function detailAction(act, r) {
    try {
      if (act === 'return' || act === 'problem') return assistant(r, act === 'problem');
      if (act === 'claim') return claim(r);
      if (act === 'cards') { $('[data-dialog="detail"]').close(); ctx.openTab('money'); setTimeout(() => $('[data-form="card"] [name="name"]')?.focus(), 50); return; }
      if (act === 'refund') {
        const amount = await askAmount('How much did you get back?', 'We\'ll add it to what ReturnGuards has saved you.', Number(r.total) || 0, r.currency || 'USD');
        if (amount == null) return;
        await recordSaving({ id: `refund_${r.id}`, kind: 'refund', amount, currency: r.currency || 'USD', store: r.store || '', title: (r.items || [])[0] || r.store || '', receiptId: r.id, at: new Date().toISOString() });
        await setStatus(r, 'returned');
        say(`${money(amount, r.currency)} back from ${r.store}. Nice!`);
      }
      if (act === 'sorted') { await setStatus(r, 'resolved'); say('Marked as sorted.'); }
      if (act === 'cancel' || act === 'undo') { await setStatus(r, null); }
      if (act === 'gotDrop') {
        const d = dropFor(r);
        const amount = await askAmount(`How much did ${r.store} refund?`, '', d ? d.paid - d.now : 0, d?.currency || r.currency || 'USD');
        if (amount == null) return;
        await recordSaving({ id: `pricedrop_${r.id}`, kind: 'priceDrop', amount, currency: d?.currency || r.currency || 'USD', store: r.store || '', title: (r.items || [])[0] || r.store || '', receiptId: r.id, at: new Date().toISOString() });
        say(`${money(amount, d?.currency || r.currency)} back from ${r.store}. Nice!`);
      }
      if (act === 'undoDrop') await removeSaving(`pricedrop_${r.id}`);
      ctx.openDetail(r.id);
    } catch {
      say('Couldn\'t save that. Try again.', true);
    }
  }

  // ---------------------------------------------------------------- the Money back tab
  const KIND = { refund: 'Refund', priceDrop: 'Price drop', copilot: 'Copilot' };
  function renderTab() {
    const list = $('[data-list="drops"]');
    if (!list) return;
    const rs = receiptsOf();
    const drops = rs.filter((r) => dropFor(r) && !isDone(r) && !savingFor(`pricedrop_${r.id}`));
    const watching = rs.filter((r) => isOpen(r) && !dropFor(r));
    h.field('dropCount', String(drops.length));
    h.field('watchCount', String(watching.length));
    list.innerHTML = [
      ...drops.map((r) => { const d = dropFor(r); return `<li data-open="${esc(r.id)}" tabindex="0" class="drop"><span class="dash-store">${esc(r.store)}</span><span>${esc(d.item)}: now ${money(d.now, d.currency)}, you paid ${money(d.paid, d.currency)}</span><span class="dash-when good">${money(d.paid - d.now, d.currency)} to claim${d.requestedAt ? ' · requested' : ''}</span></li>`; }),
      ...watching.map((r) => { const it = priciest(r); return `<li data-open="${esc(r.id)}" tabindex="0"><span class="dash-store">${esc(r.store)}</span><span class="muted">${esc(it?.item || '')}${it ? ` · paid ${money(it.paid, r.currency)}` : ''}</span><span class="dash-when">watching until ${short(windowEnd(r).toISOString())}</span></li>`; }),
    ].join('') || '<li class="dash-empty">Nothing to watch right now. When you add a receipt from a store that refunds price drops, we check its price every day while you can still claim.</li>';

    $('[data-list="cards"]').innerHTML = cards.map((c) => {
      const chips = [c.extendedWarrantyMonths > 0 && `Warranty +${c.extendedWarrantyMonths} months`, c.returnProtectionDays > 0 && `Return protection ${c.returnProtectionDays} days`, c.purchaseProtectionDays > 0 && `Purchase protection ${c.purchaseProtectionDays} days`].filter(Boolean);
      const used = rs.filter((r) => cardFor(r)?.id === c.id).length;
      return `<li class="card-row"><div><strong>${esc(c.name)}</strong>${c.last4 ? ` <span class="muted">···· ${esc(c.last4)}</span>` : ''}
        <div class="card-chips">${chips.map((x) => `<span class="tag ok">${esc(x)}</span>`).join('') || '<span class="tag">No purchase benefits found</span>'}</div>
        ${c.summary ? `<p class="muted small">${esc(c.summary)}</p>` : ''}
        <p class="small">${used ? `${used} purchase${used === 1 ? '' : 's'} paid with it` : c.last4 ? 'No purchases with these last 4 digits yet' : 'Add the last 4 digits to match it to your receipts'}${c.source ? ` · <a href="${esc(c.source)}" target="_blank" rel="noopener">Source</a>` : ''}</p></div>
        <button class="linkish danger" type="button" data-card-remove="${esc(c.id)}">Remove</button></li>`;
    }).join('') || '<li class="dash-empty">No cards yet. Many credit cards extend warranties or refund items a store won\'t take back.</li>';

    const saved = [...ctx.savings()].sort((a, b) => String(b.at).localeCompare(String(a.at)));
    $('[data-list="savings"]').innerHTML = saved.map((s) => `<li${s.receiptId && byId(s.receiptId) ? ` data-open="${esc(s.receiptId)}" tabindex="0"` : ''}><span class="dash-store">${esc(s.store || KIND[s.kind] || '')}</span>
      <span class="muted">${esc(KIND[s.kind] || '')}${s.title ? ` · ${esc(s.title)}` : ''}</span><span class="dash-when good">${money(Number(s.amount), s.currency)} · ${short(s.at)}</span></li>`).join('')
      || '<li class="dash-empty">When a refund or a price drop comes through, click "Got my refund" on the purchase and it shows up here.</li>';
  }

  // Cards: add, look up, remove.
  const cardForm = $('[data-form="card"]');
  cardForm?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = cardForm.name.value.trim();
    const last4 = cardForm.last4.value.replace(/\D/g, '');
    const msg = (t, bad = false) => { const el = $('[data-field="cardMsg"]'); el.textContent = t; el.classList.toggle('bad', bad); };
    if (name.length < 3) return msg('Type the card\'s name, like "Chase Sapphire Preferred".', true);
    if (last4 && last4.length !== 4) return msg('The last 4 digits should be 4 numbers.', true);
    const button = $('button[type="submit"]', cardForm);
    button.disabled = true;
    button.textContent = 'Looking up its benefits…';
    msg('This takes about 20 seconds.');
    try {
      const c = await lookUpCard(name, last4);
      await setDoc(doc(db, 'users', uid(), 'cards', c.id), c);
      cards.push(c);
      cardForm.reset();
      msg(c.extendedWarrantyMonths || c.returnProtectionDays || c.purchaseProtectionDays ? `Added. ${c.summary || ''}` : 'Added. We couldn\'t confirm any purchase benefits for this card.');
      ctx.changed();
    } catch {
      msg('Couldn\'t look that card up right now. Try again in a minute.', true);
    } finally {
      button.disabled = false;
      button.textContent = 'Look up benefits';
    }
  });
  $('[data-list="cards"]')?.addEventListener('click', async (ev) => {
    const id = ev.target.closest('[data-card-remove]')?.dataset.cardRemove;
    if (!id) return;
    const c = cards.find((x) => x.id === id);
    if (!c || !confirm(`Remove ${c.name}?`)) return;
    try {
      await deleteDoc(doc(db, 'users', uid(), 'cards', id));
      cards = cards.filter((x) => x.id !== id);
      ctx.changed();
    } catch { say('Couldn\'t remove it. Try again.', true); }
  });

  /** "Coming up" on the overview: drops to claim and windows about to close. */
  function events() {
    const out = [];
    receiptsOf().forEach((r) => {
      const end = windowEnd(r);
      if (!end || !isOpen(r)) return;
      const d = dropFor(r);
      if (d && !savingFor(`pricedrop_${r.id}`)) out.push({ r, when: end.toISOString(), label: `Claim ${money(d.paid - d.now, d.currency)} price drop by`, tone: 'good' });
    });
    return out;
  }

  return { load, sync, detailHtml, detailAction, renderTab, events, assistant };
}
