'use strict';
// ---- Page loader: hides once the page is ready, then page animations start ----
const pageReady = (() => {
  const root = document.documentElement;
  const loader = document.querySelector('.page-loader');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const MIN_MS = reduce ? 0 : 900, MAX_MS = 3500, FADE_MS = reduce ? 0 : 550;
  const block = e => e.preventDefault();
  if (loader) ['wheel', 'touchmove'].forEach(t => loader.addEventListener(t, block, { passive: false }));
  const loaded = document.readyState === 'complete' ? Promise.resolve() : new Promise(done => addEventListener('load', done, { once: true }));
  const minimum = wait(Math.max(0, MIN_MS - performance.now()));
  return Promise.race([Promise.all([loaded, document.fonts?.ready, minimum]), wait(MAX_MS)])
    .then(() => { root.classList.add('is-loaded'); return wait(FADE_MS); })
    .then(() => { loader?.remove(); root.classList.add('motion-on'); });
})();

// ---- Smooth scrolling (Lenis). Touch screens and reduced motion keep native scrolling ----
const lenis = (() => {
  if (typeof window.Lenis !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  const l = new window.Lenis({ autoRaf: true, lerp: 0.1 });
  l.stop();
  pageReady.then(() => l.start());
  document.querySelectorAll('a[href^="#"]:not([data-open-project-form])').forEach(link => link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const hash = link.getAttribute('href');
    const target = document.getElementById(hash.slice(1));
    if (!target) return;
    event.preventDefault();
    if (location.hash !== hash) history.pushState(null, '', hash);
    if (target.hasAttribute('tabindex')) target.focus({ preventScroll: true });
    l.scrollTo(hash === '#top' ? 0 : target, { duration: 1.2 });
  }));
  return l;
})();

// ---- Motion: reveals, hero parallax, off-screen pausing (no animation library) ----
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const revealEls = [...document.querySelectorAll('[data-reveal]')];
  const heroCopy = [...document.querySelectorAll('.hero-copy [data-reveal]')];
  const heroArt = document.querySelector('.hero-art');
  const show = el => el.classList.add('is-in');
  const canAnimate = !reduce && typeof Element.prototype.animate === 'function';
  const play = (el, from, duration, easing, delay = 0) => {
    show(el);
    if (canAnimate) el.animate([from, { opacity: 1, transform: 'none' }], { duration, easing, delay, fill: 'backwards' });
  };
  const POWER2 = 'cubic-bezier(.215,.61,.355,1)', POWER3 = 'cubic-bezier(.165,.84,.44,1)';

  if (!canAnimate) {
    revealEls.forEach(show);
    if (heroArt) show(heroArt);
  } else {
    pageReady.then(() => {
      heroCopy.forEach((el, i) => play(el, { opacity: 0, transform: 'translateY(25px)' }, 900, POWER3, 120 + i * 140));
      if (heroArt) play(heroArt, { opacity: 0, transform: 'translateY(35px) rotate(1deg)' }, 1150, POWER3, 200);

      const rest = revealEls.filter(el => !heroCopy.includes(el));
      const fire = el => play(el, { opacity: 0, transform: 'translateY(26px)' }, 800, POWER2);
      if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver(entries => entries.forEach(e => {
          // reveal when entering view, or if it was scrolled past (e.g. anchor jump)
          if (e.isIntersecting || e.boundingClientRect.top < 0) { io.unobserve(e.target); fire(e.target); }
        }), { rootMargin: '0px 0px -12% 0px' });
        rest.forEach(el => io.observe(el));
      } else rest.forEach(show);
    });
  }

  // Hero parallax: cheap rAF-throttled scroll, only while the hero is on screen.
  const hero = document.querySelector('.hero');
  if (hero && heroArt && !reduce) {
    let ticking = false, active = true;
    const update = () => {
      ticking = false;
      const p = Math.min(1, Math.max(0, scrollY / hero.offsetHeight));
      heroArt.style.translate = `0 ${(p * 0.06 * heroArt.offsetHeight).toFixed(1)}px`;
    };
    addEventListener('scroll', () => { if (active && !ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
    if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => { active = e.isIntersecting; }).observe(hero);
  }

  // Pause infinite animations while their section is off-screen.
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => entries.forEach(e => e.target.classList.toggle('is-offscreen', !e.isIntersecting)), { rootMargin: '120px' });
    document.querySelectorAll('.hero, .ticker, .gallery-viewport').forEach(el => io.observe(el));
  }
})();

(() => {
    // ---- Slide-in menu on phones and tablets ----
    const root = document.documentElement;
    const header = document.querySelector('.site-header');
    const menuButton = header.querySelector('.menu-toggle');
    const navigation = header.querySelector('.nav-links');
    const group = navigation.querySelector('.nav-group');
    const more = group.querySelector('.nav-more');
    const services = group.querySelector('.nav-sub');
    const narrow = matchMedia('(max-width: 900px)');
    const behind = document.querySelectorAll('main, .top-bar, .float-contact, .site-header > .brand');
    // The sticky header gets its background once the top bar has scrolled away.
    const topBar = document.querySelector('.top-bar');
    if (topBar && 'IntersectionObserver' in window) new IntersectionObserver(([e]) => header.classList.toggle('is-stuck', !e.isIntersecting)).observe(topBar);
    const isOpen = () => root.classList.contains('menu-open');
    function expand(open) {
      services.style.setProperty('--h', `${services.scrollHeight}px`);
      group.classList.toggle('is-expanded', open);
      more.setAttribute('aria-expanded', String(open));
    }
    function toggleMenu(open) {
      if (open === isOpen()) return;
      root.classList.toggle('menu-open', open);
      menuButton.setAttribute('aria-expanded', String(open));
      menuButton.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
      behind.forEach(el => { el.inert = open; });
      if (open) { navigation.scrollTop = 0; expand(!!services.querySelector('[aria-current]')); lenis?.stop(); } else lenis?.start();
    }
    menuButton.addEventListener('click', () => toggleMenu(!isOpen()));
    more.addEventListener('click', () => expand(!group.classList.contains('is-expanded')));
    // Runs before the smooth scroll and popup handlers, so the page can move again when they start.
    navigation.addEventListener('click', event => { if (event.target.closest('a')) toggleMenu(false); }, true);
    header.addEventListener('click', event => { if (event.target === header) toggleMenu(false); }); // the dimmed page
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && isOpen()) { toggleMenu(false); menuButton.focus(); } });
    narrow.addEventListener('change', () => toggleMenu(false));
    let start = null; // swipe right to close
    navigation.addEventListener('touchstart', event => { start = event.touches[0]; }, { passive: true });
    navigation.addEventListener('touchend', event => {
      const end = event.changedTouches[0];
      if (start && end.clientX - start.clientX > 70 && Math.abs(end.clientY - start.clientY) < 50) toggleMenu(false);
      start = null;
    }, { passive: true });

    (() => {
      const shots = document.querySelectorAll('.project-screenshot');
      const PX_PER_SEC = 70;
      const measure = img => {
        const win = img.parentElement;
        const dist = Math.max(0, img.offsetHeight - win.clientHeight);
        img.style.setProperty('--dist', dist + 'px');
        img.style.setProperty('--dur', Math.max(12, dist / PX_PER_SEC).toFixed(1) + 's');
      };
      shots.forEach(img => {
        if (img.complete) measure(img); else img.addEventListener('load', () => measure(img));
      });
      if ('ResizeObserver' in window) {
        const ro = new ResizeObserver(() => shots.forEach(measure));
        shots.forEach(img => ro.observe(img.parentElement));
      } else addEventListener('resize', () => shots.forEach(measure));
      if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver(entries => entries.forEach(e => e.target.classList.toggle('in-view', e.isIntersecting)), { threshold: .35 });
        document.querySelectorAll('.project').forEach(p => io.observe(p));
      } else document.querySelectorAll('.project').forEach(p => p.classList.add('in-view'));
    })();
})();

// ---- Services menu: Escape closes it, and on touch screens the first tap opens it ----
(() => {
  const group = document.querySelector('.nav-group');
  const link = group?.querySelector('a');
  if (!link) return;
  const wide = matchMedia('(min-width: 901px)');
  let touch = false;
  group.addEventListener('pointerdown', event => { touch = event.pointerType !== 'mouse'; });
  group.addEventListener('click', event => {
    if (!wide.matches) return;
    if (touch && link.contains(event.target) && !group.classList.contains('is-open')) {
      event.preventDefault(); event.stopPropagation();
      group.classList.remove('is-closed'); group.classList.add('is-open');
    } else { group.classList.remove('is-open'); group.classList.add('is-closed'); }
  }, true);
  document.addEventListener('pointerdown', event => { if (!group.contains(event.target)) group.classList.remove('is-open'); });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !group.matches(':hover, :focus-within, .is-open')) return;
    if (group.contains(document.activeElement)) link.focus();
    group.classList.remove('is-open'); group.classList.add('is-closed');
  });
  const reset = () => group.classList.remove('is-closed');
  group.addEventListener('mouseenter', reset);
  group.addEventListener('mouseleave', () => { if (!group.contains(document.activeElement)) reset(); });
  group.addEventListener('focusout', event => { if (!group.contains(event.relatedTarget)) reset(); });
})();
