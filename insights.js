// Insights on the website: what the app's Statistics screen and "Your year with ReturnGuards" show
// (lib/screens/statistics_screen.dart, lib/services/year_review.dart), from the synced receipts and savings.
// Money is counted in the period's main currency; purchases in other currencies are counted but not added up.

const BAR = '#059669'; // brand green, validated on white (dataviz validate_palette.js)
const CATS = {
  food: 'Food & groceries', travel: 'Travel', electronics: 'Electronics', fuel: 'Fuel', clothing: 'Clothing',
  home: 'Home', health: 'Health', entertainment: 'Entertainment', other: 'Other',
};
const DAY = 86400000;

export function initInsights(ctx) {
  const { $, esc, money, short } = ctx.h;
  const panel = $('[data-panel="insights"]');
  let period = 'year';

  // ---------------------------------------------------------------- the period's numbers
  const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const monthName = (key, long = false) => new Date(`${key}-15T12:00:00`).toLocaleDateString(undefined, long ? { month: 'long', year: 'numeric' } : { month: 'short' });

  function range(p) {
    const now = new Date();
    const y = now.getFullYear();
    if (p === 'year') return { from: new Date(y, 0, 1), to: now, label: String(y) };
    if (p === 'last') return { from: new Date(y - 1, 0, 1), to: new Date(y, 0, 1), label: String(y - 1) };
    if (p === '12m') return { from: new Date(y, now.getMonth() - 11, 1), to: now, label: 'the last 12 months' };
    return { from: null, to: now, label: 'all time' };
  }
  const inRange = (iso, { from, to }) => {
    const d = new Date(iso);
    return !Number.isNaN(d.getTime()) && (!from || d >= from) && d < new Date(to.getTime() + DAY);
  };
  /** The currency most purchases were in. */
  function mainCurrency(list) {
    const n = {};
    list.forEach((r) => { const c = r.currency || 'USD'; n[c] = (n[c] || 0) + 1; });
    return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || ctx.receipts()[0]?.currency || 'USD';
  }

  function stats(p) {
    const rg = range(p);
    const list = ctx.receipts().filter((r) => inRange(r.purchaseDate, rg));
    const cur = mainCurrency(list);
    const same = list.filter((r) => (r.currency || 'USD') === cur);
    const amount = (r) => Number(r.total) || 0;
    const spent = same.reduce((s, r) => s + amount(r), 0);
    const by = (key) => {
      const m = new Map();
      list.forEach((r) => {
        const k = key(r);
        if (!k) return;
        const e = m.get(k) || { name: k, count: 0, total: 0 };
        e.count++;
        if ((r.currency || 'USD') === cur) e.total += amount(r);
        m.set(k, e);
      });
      return [...m.values()].sort((a, b) => b.total - a.total || b.count - a.count);
    };
    const stores = by((r) => String(r.store || '').trim());
    const cats = by((r) => CATS[r.category] || CATS.other);
    const returned = list.filter((r) => r.status === 'returned' || r.status === 'resolved');
    const pending = list.filter((r) => r.status === 'return_pending');
    const open = list.filter((r) => !['returned', 'resolved'].includes(r.status) && r.returnDeadline && new Date(r.returnDeadline) >= new Date());
    const saved = ctx.savings().filter((s) => inRange(s.at, rg) && (s.currency || 'USD') === cur).reduce((t, s) => t + (Number(s.amount) || 0), 0);
    const warranties = list.filter((r) => ctx.h.warrantyEnd(r));
    return {
      rg, list, cur, spent, others: list.length - same.length, avg: same.length ? spent / same.length : 0,
      stores, cats, returned, pending, open, saved, warranties,
      returnedValue: returned.filter((r) => (r.currency || 'USD') === cur).reduce((t, r) => t + amount(r), 0),
      buckets: buckets(p, rg, same),
    };
  }

  /** Spending per month (per year for "all time" when the purchases span more than two years). */
  function buckets(p, rg, same) {
    const now = new Date();
    let keys = [];
    let yearly = false;
    if (p === 'all') {
      const first = same.map((r) => new Date(r.purchaseDate)).filter((d) => !Number.isNaN(d.getTime())).sort((a, b) => a - b)[0] || now;
      const months = (now.getFullYear() - first.getFullYear()) * 12 + now.getMonth() - first.getMonth() + 1;
      yearly = months > 24;
      if (yearly) for (let y = first.getFullYear(); y <= now.getFullYear(); y++) keys.push(String(y));
      else for (let i = 0; i < Math.max(months, 6); i++) keys.unshift(monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
    } else {
      const start = rg.from;
      const end = p === 'last' ? new Date(rg.to.getFullYear() - 1, 11, 1) : new Date(now.getFullYear(), now.getMonth(), 1);
      for (let d = new Date(start); d <= end; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) keys.push(monthKey(d));
    }
    const map = new Map(keys.map((k) => [k, { key: k, total: 0, count: 0 }]));
    same.forEach((r) => {
      const d = new Date(r.purchaseDate);
      const b = map.get(yearly ? String(d.getFullYear()) : monthKey(d));
      if (b) { b.total += Number(r.total) || 0; b.count++; }
    });
    return { yearly, list: [...map.values()] };
  }

  // ---------------------------------------------------------------- chart
  /** A rounded number at or above v for the axis: 1, 2, 2.5, 5 x 10^n. */
  function nice(v) {
    if (v <= 0) return 1;
    const e = 10 ** Math.floor(Math.log10(v));
    return [1, 2, 2.5, 5, 10].map((m) => m * e).find((x) => x >= v);
  }
  const compact = (n, cur) => {
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, notation: 'compact', maximumFractionDigits: 1 }).format(n); } catch { return String(Math.round(n)); }
  };

  function chart(s) {
    const { list, yearly } = s.buckets;
    // Drawn at the card's real width, so the 11px labels stay 11px on a phone.
    const W = Math.max(300, Math.min(760, (panel.querySelector('[data-ins-body]').clientWidth || 680) - 40));
    const H = W < 480 ? 200 : 220; const L = 48; const R = 6; const T = 22; const B = 26;
    const pw = W - L - R; const ph = H - T - B;
    const top = nice(Math.max(...list.map((b) => b.total), 0));
    const slot = pw / list.length;
    const bw = Math.max(4, Math.min(24, slot - 2));
    const y = (v) => T + ph - (v / top) * ph;
    const maxI = list.reduce((m, b, i) => (b.total > list[m].total ? i : m), 0);
    const every = Math.max(1, Math.ceil(list.length / Math.floor(pw / 34)));
    const label = (b) => (yearly ? b.key : monthName(b.key));
    const grid = [0, 0.5, 1].map((f) => {
      const v = top * f;
      return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="ins-grid"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" class="ins-axis">${esc(compact(v, s.cur))}</text>`;
    }).join('');
    const bars = list.map((b, i) => {
      const x = L + i * slot + (slot - bw) / 2;
      const h = Math.max(0, y(0) - y(b.total));
      const r = Math.min(4, h, bw / 2);
      // Rounded at the data end (the top), square on the baseline.
      const bar = h > 0 ? `<path d="M${x},${y(0)} V${y(0) - h + r} Q${x},${y(0) - h} ${x + r},${y(0) - h} H${x + bw - r} Q${x + bw},${y(0) - h} ${x + bw},${y(0) - h + r} V${y(0)} Z" fill="${BAR}"/>` : '';
      const tip = `${yearly ? b.key : monthName(b.key, true)}: ${money(b.total, s.cur)} · ${b.count} purchase${b.count === 1 ? '' : 's'}`;
      return `${bar}
        ${i === maxI && b.total > 0 ? `<text x="${x + bw / 2}" y="${y(b.total) - 6}" text-anchor="middle" class="ins-val">${esc(compact(b.total, s.cur))}</text>` : ''}
        ${i % every === 0 ? `<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle" class="ins-axis">${esc(label(b))}</text>` : ''}
        <rect x="${L + i * slot}" y="${T}" width="${slot}" height="${ph}" fill="transparent" class="ins-hit" tabindex="0" role="img" aria-label="${esc(tip)}" data-tip="${esc(tip)}"/>`;
    }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="ins-chart" role="group" aria-label="Spending per ${yearly ? 'year' : 'month'} in ${esc(s.cur)}">${grid}
      <line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" class="ins-base"/>${bars}</svg>`;
  }

  const table = (s) => `<details class="ins-table"><summary>Show as a table</summary><table class="ins-tbl">
    <thead><tr><th>${s.buckets.yearly ? 'Year' : 'Month'}</th><th class="num">Spent</th><th class="num">Purchases</th></tr></thead>
    <tbody>${s.buckets.list.map((b) => `<tr><td>${esc(s.buckets.yearly ? b.key : monthName(b.key, true))}</td><td class="num">${money(b.total, s.cur)}</td><td class="num">${b.count}</td></tr>`).join('')}</tbody></table></details>`;

  /** Ranked rows with a thin bar each (one hue; the number is in text, the bar only shows the share). */
  function ranked(rows, cur, key) {
    const max = Math.max(...rows.map((r) => r[key]), 0) || 1;
    return rows.slice(0, 6).map((r) => `<li class="ins-row"><span class="ins-name">${esc(r.name)}</span>
      <span class="ins-num">${key === 'total' && r.total ? money(r.total, cur) : ''}<small>${r.count} receipt${r.count === 1 ? '' : 's'}</small></span>
      <span class="ins-track"><span style="width:${Math.max(2, (r[key] / max) * 100).toFixed(1)}%"></span></span></li>`).join('')
      || '<li class="dash-empty">Nothing in this period yet.</li>';
  }

  /** The store with the most receipts (more than one), like the app. */
  const mostVisited = (stores) => [...stores].sort((x, y) => y.count - x.count || y.total - x.total).find((x) => x.count > 1) || null;

  function tips(s) {
    const t = [];
    const fav = mostVisited(s.stores);
    if (fav) t.push(`You shop most at ${fav.name} (${fav.count} receipts).`);
    if (s.avg) t.push(`Your average purchase is ${money(s.avg, s.cur)}.`);
    const soon = ctx.receipts().filter((r) => !['returned', 'resolved'].includes(r.status) && ctx.h.daysLeft(r.returnDeadline) !== null
      && ctx.h.daysLeft(r.returnDeadline) >= 0 && ctx.h.daysLeft(r.returnDeadline) <= 14).length;
    if (soon) t.push(`${soon} return deadline${soon === 1 ? ' is' : 's are'} in the next 14 days.`);
    const prot = s.list.filter((r) => (r.currency || 'USD') === s.cur && (s.open.includes(r) || (ctx.h.warrantyEnd(r) && new Date(ctx.h.warrantyEnd(r)) > new Date())))
      .reduce((n, r) => n + (Number(r.total) || 0), 0);
    if (prot) t.push(`You have ${money(prot, s.cur)} in protected purchases.`);
    return t;
  }

  // ---------------------------------------------------------------- year in review
  const reviewYear = () => { const n = new Date(); return n.getMonth() === 0 ? n.getFullYear() - 1 : n.getFullYear(); };
  function yearValues() {
    const y = reviewYear();
    const s = stats(y === new Date().getFullYear() ? 'year' : 'last');
    const fav = mostVisited(s.stores);
    const checks = (ctx.copilotHistory?.() || []).filter((c) => String(c.at || '').startsWith(String(y))).length;
    return {
      year: y,
      lines: [
        [String(s.list.length), 'receipts saved'],
        s.spent ? [money(s.spent, s.cur), 'in purchases protected'] : null,
        s.saved ? [money(s.saved, s.cur), 'saved and refunded'] : null,
        s.returned.length ? [String(s.returned.length), `returns (${money(s.returnedValue, s.cur)} back)`] : null,
        s.warranties.length ? [String(s.warranties.length), 'warranties tracked'] : null,
        checks ? [String(checks), 'products checked before buying'] : null,
      ].filter(Boolean),
      fav: fav ? `Favorite store: ${fav.name} (${fav.count} receipts)` : '',
      count: s.list.length,
    };
  }

  /** The shareable picture: 1080 x 1350 (a portrait post). */
  async function yearImage(v) {
    await document.fonts?.ready;
    const c = document.createElement('canvas');
    c.width = 1080; c.height = 1350;
    const g = c.getContext('2d');
    const bg = g.createLinearGradient(0, 0, 1080, 1350);
    bg.addColorStop(0, '#0b1220'); bg.addColorStop(1, '#064e3b');
    g.fillStyle = bg; g.fillRect(0, 0, 1080, 1350);
    const font = (w, s) => `${w} ${s}px Inter, system-ui, sans-serif`;
    g.fillStyle = '#34d399'; g.font = font(700, 34); g.fillText('ReturnGuards', 90, 130);
    g.fillStyle = '#ffffff'; g.font = font(800, 72); g.fillText('My year', 90, 250);
    g.fillText(`with ReturnGuards ${v.year}`, 90, 335);
    let yy = 470;
    v.lines.slice(0, 6).forEach(([big, small]) => {
      g.fillStyle = '#ffffff'; g.font = font(800, 64); g.fillText(big, 90, yy);
      const w = g.measureText(big).width;
      g.fillStyle = '#cbd5e1'; g.font = font(500, 34);
      const rest = small.length > 34 && w > 300 ? `${small.slice(0, 32)}…` : small;
      g.fillText(rest, 90 + w + 22, yy);
      yy += 112;
    });
    if (v.fav) { g.fillStyle = '#a7f3d0'; g.font = font(600, 36); g.fillText(v.fav.slice(0, 48), 90, Math.min(yy + 10, 1180)); }
    g.fillStyle = '#94a3b8'; g.font = font(500, 30); g.fillText('returnguards.com', 90, 1270);
    return new Promise((res) => c.toBlob(res, 'image/png'));
  }

  // ---------------------------------------------------------------- render
  function render() {
    if (!panel) return;
    const s = stats(period);
    const t = tips(s);
    const v = yearValues();
    const hasAny = ctx.receipts().length > 0;
    panel.querySelector('[data-ins-body]').innerHTML = `
      <div class="dash-stats">
        <div class="dash-stat"><small>Spent</small><strong>${money(s.spent, s.cur)}</strong><span>${s.list.length} purchase${s.list.length === 1 ? '' : 's'}${s.others ? ` (+${s.others} in other currencies)` : ''}</span></div>
        <div class="dash-stat"><small>Average purchase</small><strong>${s.avg ? money(s.avg, s.cur) : '–'}</strong><span>in ${esc(s.rg.label)}</span></div>
        <div class="dash-stat"><small>Returned</small><strong>${s.returned.length}</strong><span>${s.returned.length ? `${money(s.returnedValue, s.cur)} back` : 'nothing returned'}</span></div>
        <div class="dash-stat good"><small>Saved and refunded</small><strong>${money(s.saved, s.cur)}</strong><span>refunds and price drops</span></div>
      </div>
      <div class="dash-card">
        <div class="dash-card-head"><h3>Spending per ${s.buckets.yearly ? 'year' : 'month'}</h3><span class="muted small">${esc(s.cur)}${s.others ? ', other currencies not included' : ''}</span></div>
        <div class="ins-chart-wrap">${chart(s)}<div class="ins-tip" hidden></div></div>
        ${table(s)}
      </div>
      <div class="ins-two">
        <div class="dash-card"><div class="dash-card-head"><h3>Top stores</h3></div><ul class="ins-list">${ranked(s.stores, s.cur, 'total')}</ul></div>
        <div class="dash-card"><div class="dash-card-head"><h3>Categories</h3></div><ul class="ins-list">${ranked(s.cats, s.cur, 'total')}</ul></div>
      </div>
      <div class="dash-card">
        <div class="dash-card-head"><h3>Returns</h3></div>
        <dl class="ins-facts">
          <div><dt>Returned</dt><dd>${s.returned.length}</dd></div>
          <div><dt>Waiting for a refund</dt><dd>${s.pending.length}</dd></div>
          <div><dt>Still returnable</dt><dd>${s.open.length}</dd></div>
          <div><dt>Success rate</dt><dd>${s.returned.length + s.pending.length ? `${Math.round((s.returned.length / (s.returned.length + s.pending.length)) * 100)}%` : '–'}</dd></div>
        </dl>
      </div>
      ${t.length ? `<div class="dash-card"><div class="dash-card-head"><h3>Good to know</h3></div><ul class="ins-tips">${t.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      ${v.count ? `<div class="dash-card ins-year no-print">
        <div><small>Your year with ReturnGuards</small><h3>${v.year}</h3>
          <ul>${v.lines.map(([b, sm]) => `<li><strong>${esc(b)}</strong> ${esc(sm)}</li>`).join('')}</ul>
          ${v.fav ? `<p>${esc(v.fav)}</p>` : ''}</div>
        <button class="btn btn-primary btn-sm" type="button" data-ins="share">Share my year</button>
      </div>` : ''}
      ${hasAny ? '' : '<p class="muted">Add receipts and your spending, stores and returns show up here.</p>'}`;
    panel.querySelector('[data-ins-printed]').textContent = `ReturnGuards report · ${s.rg.label} · printed ${short(new Date().toISOString())}`;
  }

  // Tooltip: on hover and keyboard focus, for every bar.
  const showTip = (el) => {
    const tip = panel.querySelector('.ins-tip');
    const wrap = panel.querySelector('.ins-chart-wrap');
    if (!el || !tip || !wrap) return;
    tip.textContent = el.dataset.tip;
    tip.hidden = false;
    const a = el.getBoundingClientRect(); const w = wrap.getBoundingClientRect();
    const half = tip.offsetWidth / 2;
    const left = Math.min(Math.max(a.left - w.left + a.width / 2, half), w.width - half);
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(0, a.top - w.top - 6)}px`;
  };
  const hideTip = () => { const tip = panel.querySelector('.ins-tip'); if (tip) tip.hidden = true; };
  panel.addEventListener('mouseover', (ev) => { const el = ev.target.closest('.ins-hit'); if (el) showTip(el); });
  panel.addEventListener('focusin', (ev) => { const el = ev.target.closest('.ins-hit'); if (el) showTip(el); });
  panel.addEventListener('mouseout', (ev) => { if (ev.target.closest('.ins-hit')) hideTip(); });
  panel.addEventListener('focusout', hideTip);

  panel.querySelector('[data-input="period"]').addEventListener('change', (ev) => { period = ev.target.value; render(); });
  panel.addEventListener('click', async (ev) => {
    const act = ev.target.closest('[data-ins]')?.dataset.ins;
    if (act === 'print') {
      document.body.classList.add('print-insights');
      panel.querySelectorAll('details').forEach((d) => (d.open = true));
      window.print();
      setTimeout(() => document.body.classList.remove('print-insights'), 500);
    }
    if (act === 'share') {
      const v = yearValues();
      const blob = await yearImage(v);
      const file = new File([blob], `returnguards-${v.year}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        navigator.share({ files: [file], title: `My year with ReturnGuards ${v.year}` }).catch(() => {});
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        ctx.h.say('Picture downloaded. Share it wherever you like.');
      }
    }
  });
  let resizeTimer = null;
  let lastW = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const w = panel.querySelector('[data-ins-body]').clientWidth;
      if (!panel.hidden && Math.abs(w - lastW) > 40) { lastW = w; render(); }
    }, 250);
  });
  window.addEventListener('afterprint', () => document.body.classList.remove('print-insights'));

  return { render };
}
