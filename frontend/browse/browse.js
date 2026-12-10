(() => {
  const PAGE_SIZE = 24;

  // Content types the page can show. 'all' mixes movies and series (backend merges both feeds).
  const KINDS = {
    all: { label: 'Movies & shows', noun: 'titles', nav: 'browse', title: 'Everything to watch', subtitle: 'Movies and shows in one place. Pick a provider, a mood, or just search.' },
    movie: { label: 'Movies', noun: 'movies', nav: 'movies', title: 'Movies', subtitle: 'Cinematic picks by popularity, rating, provider and genre.' },
    tv: { label: 'Shows', noun: 'shows', nav: 'series', title: 'Shows', subtitle: 'Stream-worthy series by popularity, rating, provider and mood.' },
  };

  const providerApi = window.MOVFLIX_PROVIDERS || { list: [], find: () => null, tileHtml: () => '' };
  const providers = providerApi.list;
  const bases = detectBases();

  // Bundled fallback posters for cards without artwork.
  const FALLBACK_POSTERS = {
    netflix: 'assets/images/Netflix.png',
    prime: 'assets/images/Prime.png',
    max: 'assets/icons/logos/HBO-Max-Logo.jpg',
    hulu: 'assets/images/hulu.png',
    appletv: 'assets/images/apple-tv.png',
    paramount: 'assets/images/Paramount-Logo.png',
  };

  const state = {
    kind: detectInitialKind(),
    titles: [],
    activeFilter: 'popular',
    activePlatform: 'all',
    query: '',
    hasLoaded: false,
    isLoading: false,
    isAppending: false,
    queryKey: '',
    requestToken: 0,
    cursor: null,
    hasMore: true,
  };

  const filters = [
    { key: 'popular', label: 'Most popular' },
    { key: 'rating', label: 'Top rated' },
    { key: 'recent', label: 'Most recent' },
    { key: 'action', label: 'Action' },
    { key: 'adventure', label: 'Adventure' },
    { key: 'animation', label: 'Animation' },
    { key: 'comedy', label: 'Comedy' },
    { key: 'crime', label: 'Crime' },
    { key: 'documentary', label: 'Documentary' },
    { key: 'drama', label: 'Drama' },
    { key: 'family', label: 'Family' },
    { key: 'fantasy', label: 'Fantasy' },
    { key: 'history', label: 'History' },
    { key: 'horror', label: 'Horror' },
  ];

  const els = {
    pageTitle: document.querySelector('[data-page-title]'),
    pageSubtitle: document.querySelector('[data-page-subtitle]'),
    typeToggle: document.getElementById('typeToggle'),
    filterRail: document.getElementById('filterRail'),
    platformTabs: document.getElementById('platformTabs'),
    posterGrid: document.getElementById('posterGrid'),
    resultCount: document.getElementById('resultCount'),
    platformHeading: document.getElementById('platformHeading'),
    statusText: document.getElementById('statusText'),
    searchInput: document.getElementById('browseSearch'),
    loadIndicator: document.getElementById('loadMoreIndicator'),
    scrollTopBtn: document.getElementById('scrollTopBtn'),
    scrollSentinel: document.getElementById('scrollSentinel'),
    background: document.getElementById('browseBg'),
  };

  let gradient = null;

  init();

  function init() {
    console.assert(typeof window.openOverlay === 'function', 'Browse overlay: window.openOverlay missing (app.js not loaded?)');
    applyParamsFromUrl();
    buildTypeToggle();
    buildPlatformTabs();
    buildFilters();
    renderHeader();
    setupBackground();
    updatePlatformAccent();
    updatePlatformHeading();
    attachSearch();
    attachScroll();
    bindOverlayDelegation();
    restoreOverlayFromUrl();
    fetchTitles();
  }

  /* ---------------- URL state ---------------- */

  function detectInitialKind() {
    const fromUrl = new URLSearchParams(window.location.search).get('type');
    const mode = (fromUrl || window.BROWSE_MODE || 'all').toLowerCase();
    if (mode.includes('tv') || mode.includes('series') || mode.includes('show')) return 'tv';
    if (mode.includes('movie')) return 'movie';
    return 'all';
  }

  function applyParamsFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const platform = (params.get('platform') || '').toLowerCase();
    const filter = (params.get('filter') || '').toLowerCase();
    const genre = (params.get('genre') || '').toLowerCase();
    const q = params.get('q');

    if (platform && providerApi.find(platform)) {
      state.activePlatform = platform;
    }
    if (genre) {
      state.activeFilter = genre;
    } else if (filter) {
      state.activeFilter = filter === 'genre' ? 'popular' : filter === 'top' ? 'rating' : filter;
    }
    if (q) {
      state.query = q.trim();
      if (els.searchInput) els.searchInput.value = q;
    }
  }

  // Keep the address bar in sync so a filtered view can be shared or reloaded.
  function writeUrl() {
    const url = new URL(window.location.href);
    const set = (key, value, fallback) => {
      if (value && value !== fallback) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    };
    set('type', state.kind, window.BROWSE_MODE || 'all');
    set('platform', state.activePlatform, 'all');
    set('filter', state.activeFilter, 'popular');
    set('q', state.query, '');
    url.searchParams.delete('genre');
    const next = url.pathname + url.search + url.hash;
    if (next !== window.location.pathname + window.location.search + window.location.hash) {
      history.replaceState(history.state, '', next);
    }
  }

  /* ---------------- Header / type toggle ---------------- */

  function renderHeader() {
    const kind = KINDS[state.kind];
    if (els.pageTitle) els.pageTitle.textContent = kind.title;
    if (els.pageSubtitle) els.pageSubtitle.textContent = kind.subtitle;
    window.MovflixNav?.setActive(kind.nav);
    document.title = `${state.kind === 'all' ? 'Browse' : `Browse ${kind.label}`} | Sequel Movies`;
  }

  function buildTypeToggle() {
    if (!els.typeToggle) return;
    els.typeToggle.querySelectorAll('[data-type]').forEach((btn) => {
      btn.addEventListener('click', () => setKind(btn.dataset.type));
    });
    // Arrow keys move between options, as in a native radio group.
    els.typeToggle.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const keys = Object.keys(KINDS);
      const next = keys[(keys.indexOf(state.kind) + (e.key === 'ArrowRight' ? 1 : keys.length - 1)) % keys.length];
      setKind(next);
      els.typeToggle.querySelector(`[data-type="${next}"]`)?.focus();
    });
    updateTypeToggle();
    window.addEventListener('resize', updateTypeToggle, { passive: true });
    document.fonts?.ready?.then(updateTypeToggle);
    requestAnimationFrame(() => els.typeToggle.classList.add('is-ready'));
  }

  function updateTypeToggle() {
    if (!els.typeToggle) return;
    let activeBtn = null;
    els.typeToggle.querySelectorAll('[data-type]').forEach((btn) => {
      const on = btn.dataset.type === state.kind;
      btn.setAttribute('aria-checked', String(on));
      btn.tabIndex = on ? 0 : -1;
      btn.classList.toggle('active', on);
      if (on) activeBtn = btn;
    });
    const indicator = els.typeToggle.querySelector('.type-toggle-indicator');
    if (indicator && activeBtn) {
      indicator.style.width = `${activeBtn.offsetWidth}px`;
      indicator.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
    }
  }

  function setKind(kind) {
    if (!KINDS[kind] || kind === state.kind) return;
    state.kind = kind;
    updateTypeToggle();
    renderHeader();
    updatePlatformHeading();
    syncAndRefresh();
  }

  /* ---------------- Provider tiles ---------------- */

  function buildPlatformTabs() {
    if (!els.platformTabs) return;
    const allTile = `
      <button type="button" class="provider-tile provider-tile--all" data-platform="all" style="--brand:${getBaseAccent()}">
        <span class="provider-tile-logo">
          <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
        </span>
        <span class="provider-tile-name">All</span>
      </button>`;
    els.platformTabs.innerHTML =
      allTile + providers.map((p) => providerApi.tileHtml(p, { frontendBase: bases.frontendBase })).join('');
    els.platformTabs.addEventListener('click', (e) => {
      const tile = e.target.closest('[data-platform]');
      if (tile) setPlatform(tile.dataset.platform);
    });
    markActivePlatform();
    // Opened from a provider link: bring that tile into view.
    els.platformTabs.querySelector('.provider-tile.active')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  function markActivePlatform() {
    els.platformTabs?.querySelectorAll('.provider-tile').forEach((tile) => {
      const on = tile.dataset.platform === state.activePlatform;
      tile.classList.toggle('active', on);
      tile.setAttribute('aria-pressed', String(on));
    });
  }

  function setPlatform(platformKey) {
    const key = platformKey && providerApi.find(platformKey) ? platformKey : 'all';
    if (key === state.activePlatform) return;
    state.activePlatform = key;
    markActivePlatform();
    updatePlatformAccent();
    updatePlatformHeading();
    syncAndRefresh();
  }

  /* ---------------- Background + accent ---------------- */

  // The browse page's own accent (browse.css --accent); used for "All".
  function getBaseAccent() {
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    return accent || '#e63946';
  }

  function currentAccent() {
    return providerApi.find(state.activePlatform)?.color || getBaseAccent();
  }

  function setupBackground() {
    if (!els.background || typeof window.AnimatedGradient !== 'function') return;
    // A darker take on the component's "Mist" preset: near-black edges, accent glow in the middle.
    gradient = new window.AnimatedGradient(els.background, {
      config: {
        preset: 'custom',
        color1: '#050507',
        color2: currentAccent(),
        color3: '#050507',
        rotation: 0,
        proportion: 33,
        scale: 0.48,
        speed: 22,
        distortion: 4,
        swirl: 65,
        swirlIterations: 5,
        softness: 100,
        offset: -235,
        shape: 'Edge',
        shapeSize: 48,
      },
      noise: { opacity: 0.35, scale: 1 },
    });
    els.background.classList.toggle('has-gradient', Boolean(gradient.ok));

    // The title overlay covers the whole viewport: no point animating underneath it.
    const overlay = document.getElementById('detailOverlay');
    if (overlay && gradient.ok) {
      const sync = () => gradient.setPaused(!overlay.classList.contains('hidden'));
      new MutationObserver(sync).observe(overlay, { attributes: true, attributeFilter: ['class'] });
      sync();
    }
  }

  function updatePlatformAccent() {
    const accent = currentAccent();
    document.documentElement.style.setProperty('--platform-accent', accent);
    gradient?.setColors({ color2: accent });
  }

  function updatePlatformHeading() {
    if (!els.platformHeading) return;
    const kind = KINDS[state.kind];
    if (state.query) {
      // TMDB search can't be combined with a provider filter, so say what the results cover.
      const scope = state.activePlatform !== 'all' ? ' (search covers every provider)' : '';
      els.platformHeading.textContent = `${kind.label} matching “${state.query}”${scope}`;
      return;
    }
    const provider = providerApi.find(state.activePlatform);
    els.platformHeading.textContent = `${kind.label} on ${provider ? provider.name : 'all providers'}`;
  }

  /* ---------------- Filters / search / scroll ---------------- */

  function buildFilters() {
    if (!els.filterRail) return;
    els.filterRail.innerHTML = filters
      .map((f) => `<button type="button" class="filter-chip" data-filter="${f.key}">${f.label}</button>`)
      .join('');
    els.filterRail.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-filter]');
      if (!chip) return;
      state.activeFilter = chip.dataset.filter;
      setFilterActiveClasses();
      syncAndRefresh();
    });
    setFilterActiveClasses();
  }

  function setFilterActiveClasses() {
    els.filterRail?.querySelectorAll('.filter-chip').forEach((chip) => {
      const on = chip.dataset.filter === state.activeFilter;
      chip.classList.toggle('active', on);
      chip.setAttribute('aria-pressed', String(on));
    });
  }

  function attachSearch() {
    if (!els.searchInput) return;
    let searchTimer = null;
    const run = () => {
      state.query = (els.searchInput.value || '').trim();
      updatePlatformHeading();
      syncAndRefresh();
    };
    els.searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(run, 300);
    });
    els.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        clearTimeout(searchTimer);
        run();
      }
    });
  }

  function attachScroll() {
    if (els.scrollSentinel && 'IntersectionObserver' in window) {
      const observer = new IntersectionObserver(
        (entries) => entries.forEach((entry) => entry.isIntersecting && maybeLoadMore()),
        { rootMargin: '320px 0px 320px 0px' }
      );
      observer.observe(els.scrollSentinel);
    } else {
      window.addEventListener('scroll', () => {
        if (window.innerHeight + window.scrollY >= document.body.offsetHeight - 420) maybeLoadMore();
      }, { passive: true });
    }

    window.addEventListener('scroll', toggleScrollTop, { passive: true });
    els.scrollTopBtn?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  }

  function toggleScrollTop() {
    els.scrollTopBtn?.classList.toggle('hidden', window.scrollY <= 320);
  }

  function maybeLoadMore() {
    if (state.isAppending || state.isLoading || !state.hasMore) return;
    fetchTitles({ expand: true });
  }

  /* ---------------- Data ---------------- */

  function currentQueryKey() {
    return [state.kind, state.activePlatform, state.activeFilter, state.query.toLowerCase()].join('|');
  }

  function syncAndRefresh() {
    writeUrl();
    const key = currentQueryKey();
    if (key === state.queryKey) return;
    resetPagination(key);
    fetchTitles({ replace: true });
  }

  function resetPagination(key) {
    state.queryKey = key;
    state.isLoading = false;
    state.isAppending = false;
    state.hasLoaded = false;
    state.titles = [];
    state.cursor = null;
    state.hasMore = true;
    setLoadIndicator(false);
    renderGrid([]);
  }

  async function fetchTitles({ expand = false, replace = false } = {}) {
    const fresh = replace || !expand;
    const currentKey = currentQueryKey();

    if (fresh) {
      state.queryKey = currentKey;
      state.cursor = null;
      state.hasMore = true;
    } else if (currentKey !== state.queryKey) {
      return;
    }

    if ((expand && !state.hasMore) || (!fresh && (state.isLoading || state.isAppending))) return;

    const token = ++state.requestToken;

    if (expand) {
      state.isAppending = true;
      setLoadIndicator(true);
      setStatus('Loading more titles...');
    } else {
      state.isLoading = true;
      state.hasLoaded = false;
      setStatus('Loading titles...');
    }

    const anchor = expand ? captureAnchor() : null;

    try {
      const url = new URL(`${bases.backendBase}/api/movies.php`, window.location.origin);
      url.searchParams.set('type', state.kind);
      url.searchParams.set('platform', state.activePlatform);
      url.searchParams.set('filter', state.activeFilter);
      if (state.query) url.searchParams.set('q', state.query);
      url.searchParams.set('pageSize', String(PAGE_SIZE));
      if (state.cursor !== null) url.searchParams.set('cursor', String(state.cursor));

      const response = await fetch(url.toString());
      if (!response.ok) throw new Error(`movies.php responded ${response.status}`);
      const payload = await response.json();
      if (token !== state.requestToken) return;

      const incoming = Array.isArray(payload.data) ? payload.data : [];
      state.titles = fresh ? incoming : mergeResults(state.titles, incoming);
      state.hasLoaded = true;
      state.cursor = payload.meta?.nextCursor ?? null;
      state.hasMore =
        typeof payload.meta?.hasMore === 'boolean'
          ? payload.meta.hasMore
          : Boolean(state.cursor) && incoming.length > 0;

      renderGrid(state.titles);
      if (anchor) {
        restoreAnchor(anchor);
      } else if (fresh && window.scrollY > gridTop()) {
        // Keep the filters in view instead of jumping to the very top of the page.
        window.scrollTo({ top: gridTop(), behavior: 'auto' });
      }
      setStatus('');
    } catch (err) {
      if (token !== state.requestToken) return;
      console.error(err);
      if (fresh) {
        state.titles = [];
        state.hasLoaded = true;
        renderGrid([], { error: true });
      }
      setStatus('Unable to load titles right now.');
    } finally {
      if (token === state.requestToken) {
        state.isLoading = false;
        state.isAppending = false;
        setLoadIndicator(false);
      }
    }
  }

  function gridTop() {
    const header = document.querySelector('.provider-filter');
    return header ? Math.max(0, header.getBoundingClientRect().top + window.scrollY - 96) : 0;
  }

  function mergeResults(primary, secondary) {
    const seen = new Set();
    const merged = [];
    [...primary, ...secondary].forEach((item) => {
      const key = item.id || (item.tmdbId ? `tmdb-${item.tmdbId}` : item.title || '');
      if (!key || seen.has(key)) return;
      seen.add(key);
      merged.push(item);
    });
    return merged;
  }

  /* ---------------- Rendering ---------------- */

  function renderGrid(items, { error = false } = {}) {
    if (!els.posterGrid) return;

    if (!items.length) {
      let message = '<p class="loading-state">Loading titles...</p>';
      if (error) message = '<p class="error-state">Something went wrong loading titles. Try again in a moment.</p>';
      else if (state.hasLoaded) {
        message = state.query
          ? `<p class="empty-state">Nothing matches “${escapeHtml(state.query)}”. Try another title or clear the search.</p>`
          : '<p class="empty-state">No titles here yet. Try another provider or filter.</p>';
      }
      els.posterGrid.innerHTML = message;
    } else {
      els.posterGrid.innerHTML = items.map(createCardHtml).join('');
    }

    if (els.resultCount) {
      els.resultCount.textContent = items.length ? `${items.length} ${KINDS[state.kind].noun}` : '';
    }
  }

  function createCardHtml(item) {
    const rating = typeof item.rating === 'number' ? item.rating.toFixed(1) : '–';
    const typeLabel = (item.mediaType || state.kind).toLowerCase() === 'tv' ? 'Series' : 'Movie';
    const providerKey = state.activePlatform === 'all' ? item.platform : state.activePlatform;
    const providerLabel = providerApi.find(providerKey)?.short || '';
    const fallbackPoster = getFallbackPoster(providerKey);
    const posterSrc = item.poster || fallbackPoster;
    const title = escapeHtml(item.title || 'Untitled');

    return `
      <article class="movie-card" data-id="${item.id || ''}">
        <div class="thumb">
          <img ${cardPosterAttrs(posterSrc)} alt="${title}" loading="lazy" decoding="async" onerror="this.onerror=null;this.removeAttribute('srcset');this.src='${fallbackPoster}';">
          <div class="card-overlay">
            <div class="overlay-title">${title}</div>
            <div class="overlay-meta-row">
              <span class="type-pill">${typeLabel}${providerLabel ? ' • ' + providerLabel : ''}</span>
              <span class="score-pill"><span class="star">★</span>${rating}</span>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  // Same srcset as the home page cards (posterAttrs in app.js), so the browser can pick w342.
  // posterAttrs is a top-level function in app.js (shared global scope of classic scripts).
  function cardPosterAttrs(url) {
    if (typeof posterAttrs === 'function') return posterAttrs(url);
    return `src="${url || ''}"`;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function getFallbackPoster(platformKey) {
    const file = FALLBACK_POSTERS[(platformKey || '').toLowerCase()] || FALLBACK_POSTERS.prime;
    return `${bases.frontendBase}/${file}`;
  }

  function setLoadIndicator(show) {
    els.loadIndicator?.classList.toggle('hidden', !show);
  }

  function setStatus(text) {
    if (els.statusText) els.statusText.textContent = text;
  }

  function detectBases() {
    const parts = window.location.pathname.split('/').filter(Boolean);
    const frontendIndex = parts.indexOf('frontend');
    if (frontendIndex === -1) {
      return { frontendBase: '.', backendBase: '../backend' };
    }
    const baseParts = parts.slice(0, frontendIndex);
    const basePath = baseParts.length ? `/${baseParts.join('/')}` : '';
    return {
      frontendBase: `${basePath}/frontend`,
      backendBase: `${basePath}/backend`,
    };
  }

  /* ---------------- Overlay ---------------- */

  function bindOverlayDelegation() {
    if (!els.posterGrid) return;
    const findItem = (id) => (state.titles || []).find((m) => String(m.id) === id);

    els.posterGrid.addEventListener('click', (e) => {
      const card = e.target.closest('[data-id]');
      if (!card) return;
      if (typeof window.openOverlay !== 'function') {
        console.error('openOverlay not available. Ensure app.js is loaded before browse.js');
        return;
      }
      const item = findItem(String(card.dataset.id));
      if (item) window.openOverlay(item);
    });

    // Prefetch title details on hover/focus so the overlay opens instantly on click.
    let prefetchTimer = null;
    const prefetchFor = (target) => {
      const card = target.closest && target.closest('[data-id]');
      if (!card || typeof window.prefetchTitle !== 'function') return;
      const item = findItem(String(card.dataset.id));
      if (item) window.prefetchTitle(item.tmdbId, item.mediaType || (state.kind === 'tv' ? 'tv' : 'movie'));
    };
    els.posterGrid.addEventListener('pointerover', (e) => {
      clearTimeout(prefetchTimer);
      prefetchTimer = setTimeout(() => prefetchFor(e.target), 120);
    });
    els.posterGrid.addEventListener('focusin', (e) => prefetchFor(e.target));
  }

  function restoreOverlayFromUrl() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('overlay') !== '1') return;
    const tmdbId = params.get('tmdbId');
    const mediaType = params.get('mediaType') || 'movie';
    if (!tmdbId) return;
    if (typeof window.openOverlay === 'function') {
      window.openOverlay({ tmdbId: Number(tmdbId), mediaType });
    }
  }

  function captureAnchor() {
    if (!els.posterGrid) return null;
    let best = null;
    for (const card of els.posterGrid.querySelectorAll('.movie-card')) {
      const rect = card.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
      if (!best || rect.top > best.top) best = { id: card.dataset.id, top: rect.top };
    }
    return best;
  }

  function restoreAnchor(anchor) {
    if (!anchor || !els.posterGrid) return;
    const selector = `.movie-card[data-id="${CSS.escape(anchor.id)}"]`;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const card = els.posterGrid.querySelector(selector);
        if (!card) return;
        const delta = card.getBoundingClientRect().top - anchor.top;
        if (delta) window.scrollBy(0, delta);
      })
    );
  }
})();
