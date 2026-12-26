// The "What's your last day?" box on the store return policy pages (best-buy-return-policy.html and so on).
import { SHOPS, deadline, fromIso, iso, noon, pretty, DAY } from './return-rules.js?v=20261226a';
const form = document.querySelector('#sp-form'), out = document.querySelector('#sp-out');
const f = form.elements, id = form.dataset.shop, shop = SHOPS[id], today = noon(new Date());
f.date.max = iso(today);
const line = (cls, text) => { const p = document.createElement('p'); if (cls) p.className = cls; p.textContent = text; return p; };
const short = (x) => x.toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
let counted = false;
function show() {
  out.className = 'sp-out';
  const bought = fromIso(f.date.value);
  if (!bought) { out.replaceChildren(line('', 'Choose the purchase date to see the last day to return it.')); return; }
  if (bought > today) { out.replaceChildren(line('', 'This date is in the future. Please check it.')); return; }
  const r = deadline(id, f.kind.value, bought, !!f.member?.checked);
  const left = Math.round((r.by - today) / DAY);
  if (left < 0) out.classList.add('late'); else if (left <= 7) out.classList.add('soon');
  const when = left < 0 ? 'The return window has closed.' : left === 0 ? 'That’s today.' : left === 1 ? 'That’s tomorrow.' : `${left} days left.`;
  const why = r.holiday ? ` ${shop.name}’s holiday deadline for purchases from ${short(r.from)} to ${short(r.to)}.`
    : id === 'amazon' ? ` ${r.days} days, counted from the purchase date. If it was delivered later, you have that much longer.` : ` ${r.days} days${shop.dayOne ? ', counting the day you got it' : ''}.`;
  out.replaceChildren(line('sp-day', pretty(r.by)), line('', when + why));
  if (!counted) { counted = true; window.umami?.track('Store policy date', { store: id }); }
}
form.addEventListener('input', show);
form.addEventListener('submit', (e) => e.preventDefault());
show();
