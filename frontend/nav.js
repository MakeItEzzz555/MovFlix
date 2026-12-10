/*
 * Site navigation: floating glass pill with a sliding "you are here" indicator.
 * Markup lives in each page (<header class="site-nav" data-active="...">); this only moves the
 * indicator and lets pages change the active tab (browse.js does when the type toggle changes).
 */
(() => {
  const header = document.querySelector('.site-nav');
  if (!header) return;
  const pill = header.querySelector('.nav-pill');
  const indicator = header.querySelector('.nav-pill-indicator');
  const links = [...header.querySelectorAll('[data-nav]')];

  const place = () => {
    const active = links.find((l) => l.dataset.nav === header.dataset.active);
    links.forEach((l) => {
      const on = l === active;
      l.classList.toggle('active', on);
      if (on) l.setAttribute('aria-current', 'page');
      else l.removeAttribute('aria-current');
    });
    if (!indicator || !pill) return;
    if (!active || !active.offsetWidth) {
      indicator.style.opacity = '0';
      return;
    }
    indicator.style.opacity = '1';
    indicator.style.width = `${active.offsetWidth}px`;
    indicator.style.transform = `translateX(${active.offsetLeft}px)`;
  };

  const setActive = (key) => {
    header.dataset.active = key;
    place();
  };

  // First placement without the slide animation, then enable it.
  place();
  requestAnimationFrame(() => header.classList.add('nav-ready'));
  window.addEventListener('resize', place, { passive: true });
  document.fonts?.ready?.then(place);

  // Slightly denser glass once the page has scrolled past the top.
  const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 24);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  window.MovflixNav = { setActive };
})();
