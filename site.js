// Fill these in once the accounts exist; until then signup falls back to email.
const CONFIG = {
  // Early-access signups are stored by the waitlist Cloud Function (functions/index.js).
  waitlistUrl: 'https://us-central1-return-guard-fixed.cloudfunctions.net/waitlist',
  buttondownUser: '',      // e.g. 'returnguards' -> posts to Buttondown's embed form
  plausibleDomain: '',     // e.g. 'returnguards.com' -> loads Plausible analytics
  // Umami Cloud website ID (cookieless visitor statistics and events). Empty = no analytics.
  umamiWebsiteId: 'ffbf2999-e051-4e19-8b00-eed4651413df',
  // Set to true the day Google approves the app: every "Get early access" button and the
  // Google Play badge then link to the store listing.
  playLive: true,
  playUrl: 'https://play.google.com/store/apps/details?id=com.returnguards.app',
};

if (CONFIG.plausibleDomain) {
  const s = document.createElement('script');
  s.defer = true; s.dataset.domain = CONFIG.plausibleDomain; s.src = 'https://plausible.io/js/script.js';
  document.head.appendChild(s);
}
if (CONFIG.umamiWebsiteId) {
  const s = document.createElement('script');
  s.defer = true; s.src = 'https://cloud.umami.is/script.js'; s.dataset.websiteId = CONFIG.umamiWebsiteId;
  s.dataset.domains = 'returnguards.com';
  document.head.appendChild(s);
}
const track = (event, data) => {
  if (window.plausible) window.plausible(event, data ? { props: data } : undefined);
  if (window.umami) window.umami.track(event, data);
};

// What visitors do: CTA clicks, the plans they look at, FAQ questions they open.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a, button');
  if (!a) return;
  if (a.matches('[data-cta]')) track('CTA click', { where: a.closest('nav') ? 'nav' : 'hero' });
  else if (a.matches('[data-play-film]')) track('Film button', { where: a.closest('nav') ? 'nav' : 'hero' });
  else if (a.closest('.plan')) track('Plan click', { plan: a.closest('.plan').querySelector('h3')?.firstChild?.textContent.trim() });
  else if (a.matches('.half')) track('Chapter card', { which: a.classList.contains('half-before') ? 'before' : 'after' });
  else if (a.matches('[data-share]')) track('Share');
});
document.querySelectorAll('.faq details').forEach((d) => d.addEventListener('toggle', () => {
  if (d.open) track('FAQ open', { q: d.querySelector('summary').textContent.trim().slice(0, 60) });
}));

// The app is live on Google Play: buttons and the badge go to the store listing.
if (CONFIG.playLive) {
  document.documentElement.classList.add('play-live');
  const PLAY_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M3.6 1.8c-.3.3-.4.7-.4 1.2v18c0 .5.1.9.4 1.2l9.9-10.2L3.6 1.8Zm11.2 11.5 2.9 3-11.6 6.6c-.3.2-.6.2-.9.2l9.6-9.8Zm0-2.6L5.2.9c.3 0 .6 0 .9.2l11.6 6.6-2.9 3Zm4.1 4.2-3.1-3 3.1-3.1 3.2 1.8c.9.5.9 1.9 0 2.4l-3.2 1.9Z"/></svg>';
  document.querySelectorAll('[data-cta]').forEach((a) => {
    a.href = CONFIG.playUrl; a.rel = 'noopener';
    // Big buttons say where the app is, with the Play logo people recognise; small ones stay short.
    if (a.classList.contains('btn-lg')) {
      a.classList.add('btn-play');
      a.innerHTML = `${PLAY_ICON}<span><small>Get it free on</small><strong>Google Play</strong></span>`;
    } else {
      a.textContent = a.closest('.nav') ? 'Get the app' : 'Get the app, free';
    }
    a.addEventListener('click', () => track('Store click'));
  });

  // Phones: a bar at the bottom of every page, so getting the app is always one tap away. On the
  // home page it appears once the hero's own button has scrolled away. The app is Android only, so
  // iPhones get Copilot on the web instead.
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!sessionStorage.getItem('appbarClosed') && !document.querySelector('section.account')) {
    const bar = document.createElement('div');
    bar.className = 'app-bar';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Get the app');
    bar.innerHTML = `<img src="assets/logo.svg" alt="" width="40" height="40">
      <div class="app-bar-text"><strong>ReturnGuards</strong><span>${ios ? 'Copilot on the web, free' : 'Free on Google Play'}</span></div>
      <a class="btn btn-primary" href="${ios ? 'copilot.html' : CONFIG.playUrl}" rel="noopener">${ios ? 'Try Copilot' : 'Get the app'}</a>
      <button class="app-bar-close" type="button" aria-label="Close">×</button>`;
    bar.querySelector('a').addEventListener('click', () => track(ios ? 'Web Copilot click' : 'Store click', { where: 'app bar' }));
    bar.querySelector('button').addEventListener('click', () => {
      sessionStorage.setItem('appbarClosed', '1');
      bar.remove();
      document.body.classList.remove('has-app-bar');
    });
    document.body.appendChild(bar);
    document.body.classList.add('has-app-bar');
    const heroCta = document.querySelector('.hero [data-cta]');
    if (heroCta && 'IntersectionObserver' in window) {
      new IntersectionObserver(([e]) => bar.classList.toggle('shown', !e.isIntersecting)).observe(heroCta);
    } else {
      bar.classList.add('shown');
    }
  }
  document.querySelectorAll('[data-store="play"]').forEach((badge) => {
    const link = document.createElement('a');
    link.className = 'store-badge'; link.href = CONFIG.playUrl; link.rel = 'noopener';
    link.setAttribute('aria-label', 'Get ReturnGuards on Google Play');
    link.innerHTML = badge.innerHTML;
    link.addEventListener('click', () => track('Store click'));
    badge.replaceWith(link);
  });
  document.querySelectorAll('[data-live-text]').forEach((el) => { el.textContent = el.dataset.liveText; });
  document.querySelectorAll('[data-signup]').forEach((form) => {
    form.parentElement.querySelector('[data-signup-note]')?.remove();
    form.remove();
  });
}

// Mobile menu
const toggle = document.querySelector('.menu-toggle');
const links = document.querySelector('.nav-links');
if (toggle && links) {
  toggle.addEventListener('click', () => {
    const open = links.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
  });
  links.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => {
    links.classList.remove('open');
    toggle.setAttribute('aria-expanded', 'false');
  }));
}

// Nav border once the page scrolls
const nav = document.querySelector('.nav');
if (nav) {
  const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 8);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });
}

// Yearly / monthly pricing toggle
document.querySelectorAll('[data-billing]').forEach((button) => {
  button.addEventListener('click', () => {
    const key = button.dataset.billing === 'yearly' ? 'Yearly' : 'Monthly';
    document.querySelectorAll('[data-billing]').forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
    document.querySelectorAll('[data-price-yearly]').forEach((el) => {
      el.querySelector('.amount').textContent = el.dataset[`price${key}`];
      const small = el.querySelector('small');
      small.textContent = small.dataset[`period${key}`];
    });
    document.querySelectorAll('[data-per-yearly]').forEach((el) => { el.textContent = el.dataset[`per${key}`]; });
    document.querySelectorAll('[data-buy-link]').forEach((a) => {
      a.href = `account.html?buy=${a.dataset.buyLink}&billing=${key.toLowerCase()}`;
    });
  });
});

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Reveal sections as they scroll into view
const revealables = document.querySelectorAll('.reveal, .has-notif');
if ('IntersectionObserver' in window && !reduceMotion) {
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      e.target.classList.add('in');
      io.unobserve(e.target);
    });
  }, { rootMargin: '0px 0px -10% 0px', threshold: 0.12 });
  revealables.forEach((el) => io.observe(el));
} else {
  revealables.forEach((el) => el.classList.add('in'));
}

// Count the protected amount up once
const money = document.querySelector('[data-count]');
if (money && !reduceMotion) {
  const target = parseFloat(money.dataset.count);
  const fmt = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const start = performance.now() + 500;
  const step = (now) => {
    const p = Math.min(1, Math.max(0, (now - start) / 1600));
    money.textContent = fmt(target * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(step);
  };
  money.textContent = fmt(0);
  requestAnimationFrame(step);
}

// The film: play with sound on demand
const film = document.getElementById('film-video');
if (film) {
  const frame = film.closest('.film-frame');
  let withSound = false;
  // at: a chapter's start time; without it the film starts from the beginning.
  const play = (at) => {
    withSound = true;
    frame.classList.remove('preview');
    film.loop = false;
    film.muted = false;
    film.controls = true;
    frame.classList.add('playing');
    const start = typeof at === 'number' ? at : (film.dataset.previewed ? 0 : film.currentTime);
    if (film.readyState >= 1) film.currentTime = start;
    else film.addEventListener('loadedmetadata', () => { film.currentTime = start; }, { once: true });
    film.play().catch(() => { film.muted = true; film.play(); });
    track('Film played');
  };
  frame.querySelector('.film-play').addEventListener('click', () => play());
  frame.querySelector('.film-unmute').addEventListener('click', () => play());
  film.addEventListener('ended', () => { frame.classList.remove('playing'); film.controls = false; film.currentTime = 0; withSound = false; });
  // A silent preview starts when the film scrolls into view (like a social feed).
  if ('IntersectionObserver' in window && !reduceMotion) {
    new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (withSound) { if (!e.isIntersecting) film.pause(); return; }
        if (e.isIntersecting) {
          film.muted = true; film.loop = true; film.dataset.previewed = '1';
          film.play().then(() => frame.classList.add('preview')).catch(() => {});
        } else film.pause();
      });
    }, { threshold: 0.5 }).observe(frame);
  }
  document.querySelectorAll('.film-chapters [data-t]').forEach((li) => {
    const seek = () => {
      play(parseFloat(li.dataset.t));
      track('Film chapter', { at: li.dataset.t });
      if (window.matchMedia('(max-width: 1040px)').matches) frame.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    };
    li.addEventListener('click', seek);
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); seek(); } });
  });
  document.querySelectorAll('[data-play-film]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('film').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
    setTimeout(() => play(), reduceMotion ? 0 : 650);
  }));
}

// Share with a friend
document.querySelectorAll('[data-share]').forEach((button) => {
  button.addEventListener('click', async () => {
    const data = { title: 'ReturnGuards', text: 'This app tracks every return and warranty for you. You need this.', url: 'https://returnguards.com/' };
    if (navigator.share) {
      try { await navigator.share(data); } catch (_) { /* dismissed */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(`${data.text} ${data.url}`);
      const label = button.lastChild;
      const old = label.textContent;
      label.textContent = ' Link copied. Send it!';
      setTimeout(() => { label.textContent = old; }, 2200);
    } catch (_) {
      window.location.href = `mailto:?subject=${encodeURIComponent('You need this app')}&body=${encodeURIComponent(`${data.text} ${data.url}`)}`;
    }
  });
});

// Early-access signup
document.querySelectorAll('[data-signup]').forEach((form) => {
  const note = form.parentElement.querySelector('[data-signup-note]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = form.email.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      note.textContent = 'Please enter a valid email address.'; note.className = 'signup-note err'; form.email.focus(); return;
    }
    const button = form.querySelector('button'); button.disabled = true;
    if (CONFIG.waitlistUrl) {
      try {
        const res = await fetch(CONFIG.waitlistUrl, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, source: form.dataset.signup || 'website', website: form.website ? form.website.value : '' }),
        });
        if (res.ok) {
          note.textContent = "You're on the list! We'll email you once, the day ReturnGuards is live."; note.className = 'signup-note ok';
          form.reset(); track('Signup'); button.disabled = false; return;
        }
        if (res.status === 400) {
          note.textContent = 'Please enter a valid email address.'; note.className = 'signup-note err';
          button.disabled = false; form.email.focus(); return;
        }
      } catch (_) { /* network trouble: fall through to email */ }
    }
    if (CONFIG.buttondownUser) {
      try {
        await fetch(`https://buttondown.com/api/emails/embed-subscribe/${CONFIG.buttondownUser}`, { method: 'POST', mode: 'no-cors', body: new URLSearchParams({ email }) });
        note.textContent = "You're on the list! We'll email you the moment ReturnGuards is live."; note.className = 'signup-note ok';
        form.reset(); track('Signup');
      } catch (_) {
        note.textContent = 'Something went wrong. Please try again.'; note.className = 'signup-note err';
      }
      button.disabled = false;
      return;
    }
    // No newsletter account yet: hand over to the visitor's email app.
    window.location.href = `mailto:support@returnguards.com?subject=${encodeURIComponent('ReturnGuards early access')}&body=${encodeURIComponent(`Please add ${email} to the early-access list.`)}`;
    note.textContent = 'Thanks! Just press send in your email app.'; note.className = 'signup-note ok';
    button.disabled = false; track('Signup');
  });
});
