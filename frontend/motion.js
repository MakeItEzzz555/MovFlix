/*
 * Motion helpers (see motion.css).
 * - Gives every batch of newly inserted cards a stagger index (--i) so they arrive
 *   one after another instead of all at once. Cards already on the page keep theirs.
 * - replay(el, cls): restarts a CSS entrance animation (used for hero slide changes).
 * - crossfadeHero(hero, previousImage): fades the previous hero image out over the new one.
 * Everything here only sets classes and custom properties; motion.css does the animating
 * and turns it off under prefers-reduced-motion.
 */
(() => {
  const CARD_SELECTOR = '.movie-card, .ranked-item, .search-card, .provider-tile, .view-all-card';
  const MAX_STAGGER = 12;

  const indexBatch = (nodes) => {
    let i = 0;
    nodes.forEach((node) => {
      if (node.nodeType !== 1) return;
      const cards = node.matches(CARD_SELECTOR) ? [node] : node.querySelectorAll(CARD_SELECTOR);
      cards.forEach((card) => {
        card.style.setProperty('--i', String(Math.min(i, MAX_STAGGER)));
        i += 1;
      });
    });
  };

  const observer = new MutationObserver((mutations) => {
    const added = [];
    mutations.forEach((m) => m.addedNodes.forEach((n) => added.push(n)));
    if (added.length) indexBatch(added);
  });

  const start = () => {
    indexBatch([document.body]);
    observer.observe(document.body, { childList: true, subtree: true });
  };

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });

  const replay = (el, cls = 'is-entering') => {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth; // restart the animation
    el.classList.add(cls);
  };

  const crossfadeHero = (hero, previousImage) => {
    if (!hero || !previousImage || previousImage === 'none') return;
    let layer = hero.querySelector('.hero-prev');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'hero-prev';
      layer.setAttribute('aria-hidden', 'true');
      hero.prepend(layer);
    }
    layer.style.setProperty('--hero-prev-image', previousImage);
    replay(layer, 'is-fading');
  };

  window.MovflixMotion = { replay, crossfadeHero };
})();
