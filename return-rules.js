// Return rules of big US stores, checked against the stores' own pages. Used by return-calculator.js and store-policy.js.
export const CHECKED = 'December 26, 2026';
export const d = (y, m, day) => new Date(y, m - 1, day, 12);

// dayOne: the store counts the day you get the product as day 1 (Best Buy says so; Target's 30 days from Dec 26 end on Jan 24).
// days: usual window per kind of item. holiday: { from, to, by } per kind; the later of the two dates counts.
export const SHOPS = {
  amazon: { name: 'Amazon', re: /\bamazon\b/, days: { any: 30, apple: 15 },
    holiday: { any: [d(2026, 11, 1), d(2026, 12, 31), d(2027, 1, 31)], apple: [d(2026, 11, 1), d(2026, 12, 31), d(2027, 1, 15)] },
    note: 'Outside the holiday period, the return window starts on delivery. Some products and marketplace sellers have different terms, so check the date shown in Your Orders.', url: 'https://www.aboutamazon.com/news/retail/amazon-holiday-return-policy' },
  walmart: { name: 'Walmart', re: /\bwal-?mart\b/, days: { any: 90, electronics: 30, apple: 30, phone: 14 },
    holiday: { any: [d(2026, 10, 1), d(2026, 12, 31), d(2027, 1, 31)], phone: null },
    note: 'The holiday extension doesn’t cover phones, major appliances, protection plans, Dyson products and some seasonal and luxury goods. Marketplace sellers may have different terms.', url: 'https://corporate.walmart.com/askwalmart/what-is-walmarts-holiday-return-policy' },
  target: { name: 'Target', re: /\btarget\b/, dayOne: true, days: { any: 90, electronics: 30, apple: 14, phone: 14 },
    holiday: { any: null, electronics: [d(2026, 11, 1), d(2026, 12, 24), d(2027, 1, 24)], apple: [d(2026, 11, 1), d(2026, 12, 24), d(2027, 1, 8)], phone: [d(2026, 11, 1), d(2026, 12, 24), d(2027, 1, 8)] },
    note: 'Target’s own brands usually get a year with a receipt. Target Plus partner items usually get 30 days.', url: 'https://corporate.target.com/press/fact-sheet/2026/11/holiday-shopping-information' },
  bestbuy: { name: 'Best Buy', re: /\bbest ?buy\b/, dayOne: true, days: { any: 15, phone: 14 }, member: { label: 'I’m a My Best Buy Plus or Total member', days: { any: 60, phone: 14 } },
    holiday: { any: [d(2026, 10, 30), d(2026, 12, 31), d(2027, 1, 15)], phone: null },
    memberHoliday: { any: [d(2026, 10, 30), d(2026, 12, 3), d(2027, 1, 31)], phone: null },
    note: 'Phones and other devices that need activation get 14 days (30 for Verizon) and can carry a $45 fee. Marketplace items and holiday decorations have different terms.', url: 'https://www.bestbuy.com/site/help-topics/return-exchange-policy/pcmcat260800050014.c?id=pcmcat260800050014' },
  apple: { name: 'Apple', re: /\bapple(?: store)?\b/, days: { any: 14 }, start: 'delivery',
    holiday: { any: [d(2026, 11, 6), d(2026, 12, 25), d(2027, 1, 8)] },
    note: 'These dates are for the Apple Store Online. iPhones financed with T-Mobile or Verizon, and iPads financed with Verizon, keep the usual 14 days.', url: 'https://www.apple.com/shop/help/returns_refund' },
  costco: { name: 'Costco', re: /\bcostco\b/, days: { any: null, electronics: 90, apple: 90, phone: 90 }, holiday: {},
    note: 'TVs, computers, tablets, phones, cameras, smart watches and major appliances have a 90-day limit. Gift cards, tickets and precious metals can’t be returned.', url: 'https://customerservice.costco.com/app/answers/detail/a_id/1191/~/what-is-costcos-return-policy%3F' },
  kohls: { name: 'Kohl’s', re: /\bkohl'?s?\b/, days: { any: 90, electronics: 30, apple: 30, phone: 30 }, member: { label: 'I paid with a Kohl’s Card', days: { any: 120, electronics: 30, apple: 30, phone: 30 } },
    holiday: { any: [d(2026, 10, 4), d(2026, 12, 30), d(2027, 1, 31)] },
    note: 'Sephora at Kohl’s has its own dates.', url: 'https://www.kohls.com/faq/article/893' },
  macys: { name: 'Macy’s', re: /\bmacy'?s?\b/, days: { any: 30 }, holiday: { any: [d(2026, 10, 5), d(2026, 12, 31), d(2027, 1, 31)] },
    note: 'Dyson and Mac Duggal items keep 30 days, and Last Act items are final sale. Returns by mail can carry a fee.', url: 'https://www.macys.com' },
  sephora: { name: 'Sephora', re: /\bsephora\b/, days: { any: 30 }, holiday: { any: [d(2026, 10, 30), d(2026, 12, 31), d(2027, 1, 31)] },
    note: 'After 30 days you get store credit or an exchange instead of a refund.', url: 'https://www.sephora.com' },
};

export const DAY = 86400000;
export const noon = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate(), 12);
export const plus = (x, n) => new Date(x.getFullYear(), x.getMonth(), x.getDate() + n, 12);
export const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
export const fromIso = (s) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || '');
  if (!m) return null;
  const x = d(+m[1], +m[2], +m[3]);
  return iso(x) === s ? x : null;
};
export const pretty = (x) => x.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
export const longDate = (x) => x.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
export const shortDate = (x) => x.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const pick = (table, kind) => (table && kind in table ? table[kind] : table?.any);

/** The last day to return, from the checked rules. { by: Date|null (no limit), days, holiday } */
export function deadline(id, kind, bought, member = false) {
  const s = SHOPS[id];
  const days = pick(member && s.member ? s.member.days : s.days, kind);
  if (days == null) return { by: null, days: null, holiday: false };
  const normal = plus(bought, s.dayOne ? days - 1 : days);
  const h = pick(member && s.memberHoliday ? s.memberHoliday : s.holiday, kind);
  if (h && bought >= h[0] && bought <= h[1]) {
    if (h[2] > normal) return { by: h[2], days, holiday: true, from: h[0], to: h[1] };
  }
  return { by: normal, days, holiday: false };
}
