(() => {
  const PAGE_SIZE = 24;

  const browseKind = detectBrowseKind();
  const browseLabel = browseKind === 'tv' ? 'TV Series' : 'Movies';
  const bases = detectBases();

  const platforms = [
    { key: 'netflix', label: 'Netflix', color: '#e50914', fallback: 'Netflix.png', logo: 'netflix-logo.png' },
    { key: 'prime', label: 'Prime', color: '#00a8e1', fallback: 'Prime.png', logo: 'prime-logo.png' },
    { key: 'max', label: 'Max', color: '#5a31f4', fallback: 'HBO-Max-Logo.jpg', fallbackDir: 'assets/icons/logos', logo: 'hbo-max-logo.png' },
    { key: 'disney', label: 'Disney+', color: '#1f80ff', fallback: 'Prime.png', logo: 'disney.png' },
    { key: 'hulu', label: 'Hulu', color: '#1ce783', fallback: 'hulu.png', logo: 'hulu.png' },
    { key: 'appletv', label: 'AppleTV', color: '#b3b8c2', fallback: 'apple-tv.png', logo: 'Apple-TV.jpg' },
    { key: 'paramount', label: 'Paramount', color: '#0063ce', fallback: 'Paramount-Logo.png', logo: 'Paramount-Plus-Logo.webp' },
  ];

  const state = {
    titles: [],
    filtered: [],
    activeFilter: 'popular',
    activePlatform: 'all',
    query: '',
    hasLoaded: false,
    isLoading: false,
    isAppending: false,
    scrollBound: false,
    queryKey: '',
    requestToken: 0,
    cursor: null,
    hasMore: true,
    overlayBound: false,
  };

  const filters = [
    { key: 'popular', label: 'Most popular' },
    { key: 'rating', label: 'Most rating' },
    { key: 'recent', label: 'Most recent' },
    { key: 'action', label: 'Action', genre: 'Action' },
    { key: 'adventure', label: 'Adventure', genre: 'Adventure' },
    { key: 'animation', label: 'Animation', genre: 'Animation' },
    { key: 'comedy', label: 'Comedy', genre: 'Comedy' },
    { key: 'crime', label: 'Crime', genre: 'Crime' },
    { key: 'documentary', label: 'Documentary', genre: 'Documentary' },
    { key: 'drama', label: 'Drama', genre: 'Drama' },
    { key: 'family', label: 'Family', genre: 'Family' },
    { key: 'fantasy', label: 'Fantasy', genre: 'Fantasy' },
    { key: 'history', label: 'History', genre: 'History' },
    { key: 'horror', label: 'Horror', genre: 'Horror' },
  ];

  const els = {
    pageTitle: document.querySelector('[data-page-title]'),
    pageSubtitle: document.querySelector('[data-page-subtitle]'),
    filterRail: document.getElementById('filterRail'),
    platformTabs: document.getElementById('platformTabs'),
    posterGrid: document.getElementById('posterGrid'),
    resultCount: document.getElementById('resultCount'),
    platformHeading: document.getElementById('platformHeading'),
    statusText: document.getElementById('statusText'),
    searchInput: document.getElementById('browseSearch'),
    navHome: document.querySelector('[data-nav-home]'),
    navMovies: document.querySelector('[data-nav-movies]'),
    navSeries: document.querySelector('[data-nav-series]'),
    loadIndicator: document.getElementById('loadMoreIndicator'),
    scrollTopBtn: document.getElementById('scrollTopBtn'),
    scrollSentinel: document.getElementById('scrollSentinel'),
  };

  init();

  function init() {
    console.assert(typeof window.openOverlay === 'function', 'Browse overlay: window.openOverlay missing (app.js not loaded?)');
    applyParamsFromUrl();
    hydrateHeader();
    buildPlatformTabs();
    buildFilters();
    state.queryKey = currentQueryKey();
    updatePlatformAccent();
    updatePlatformHeading();
    attachSearch();
    attachScroll();
    bindOverlayDelegation();
    restoreOverlayFromUrl();
    fetchTitles();
  }

  function hydrateHeader() {
    if (els.pageTitle) {
      els.pageTitle.textContent = `Browse ${browseLabel}`;
    }
    if (els.pageSubtitle) {
      els.pageSubtitle.textContent =
        browseKind === 'tv'
          ? 'Stream-worthy series sorted by popularity, rating, platform, and mood.'
          : 'Cinematic picks organized by popularity, rating, platform, and genre lanes.';
    }

    const homeUrl = `${bases.frontendBase}/index.html`;
    const moviesUrl = `${bases.frontendBase}/browse/Movies/`;
    const tvUrl = `${bases.frontendBase}/browse/TV-Series/`;

    if (els.navHome) els.navHome.href = homeUrl;
    if (els.navMovies) {
      els.navMovies.href = moviesUrl;
      if (browseKind === 'movie') {
        els.navMovies.classList.add('active');
      }
    }
    if (els.navSeries) {
      els.navSeries.href = tvUrl;
      if (browseKind === 'tv') {
        els.navSeries.classList.add('active');
      }
    }
  }

  function buildPlatformTabs() {
    if (!els.platformTabs) return;
    const tabHtml = [
      `<button class="platform-tab active" data-platform="all" data-color="${getAccent()}" style="--platform-color:${getAccent()}; --brand:${getAccent()};">All platforms</button>`,
      ...platforms.map(
        (p) =>
          `<button class="platform-tab" data-platform="${p.key}" data-color="${p.color}" style="--platform-color:${p.color}; --brand:${p.color};">
            <span class="platform-text">${p.label}</span>
          </button>`
      ),
    ].join('');

    els.platformTabs.innerHTML = tabHtml;
    els.platformTabs.querySelectorAll('.platform-tab').forEach((tab) => {
      tab.addEventListener('click', () => setPlatform(tab.dataset.platform));
    });
  }

  function buildFilters() {
    if (!els.filterRail) return;
    const html = filters
      .map(
        (filter) =>
          `<button class="filter-chip${filter.key === state.activeFilter ? ' active' : ''}" data-filter="${filter.key}">${filter.label}</button>`
      )
      .join('');

    els.filterRail.innerHTML = html;
    els.filterRail.querySelectorAll('.filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.activeFilter = chip.dataset.filter;
        setFilterActiveClasses();
        syncAndRefresh();
      });
    });

    setFilterActiveClasses();
  }

  function attachSearch() {
    if (!els.searchInput) return;
    let searchTimer = null;
    els.searchInput.addEventListener('input', (event) => {
      const value = (event.target.value || '').toLowerCase().trim();
      state.query = value;
      if (searchTimer) {
        clearTimeout(searchTimer);
      }
      searchTimer = setTimeout(() => {
        syncAndRefresh();
      }, 300);
    });
  }

  function attachScroll() {
    if (state.scrollBound) return;
    state.scrollBound = true;

    if (els.scrollSentinel && 'IntersectionObserver' in window) {
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              maybeLoadMore();
            }
          });
        },
        { rootMargin: '320px 0px 320px 0px' }
      );
      observer.observe(els.scrollSentinel);
    } else {
      const onScroll = () => {
        const nearBottom =
          window.innerHeight + window.scrollY >= document.body.offsetHeight - 420;
        if (nearBottom) {
          maybeLoadMore();
        }
      };
      window.addEventListener('scroll', onScroll);
    }

    window.addEventListener('scroll', toggleScrollTop);

    if (els.scrollTopBtn) {
      els.scrollTopBtn.addEventListener('click', () =>
        window.scrollTo({ top: 0, behavior: 'smooth' })
      );
    }
  }

  function toggleScrollTop() {
    if (!els.scrollTopBtn) return;
    const shouldShow = window.scrollY > 320;
    els.scrollTopBtn.classList.toggle('hidden', !shouldShow);
  }

  function maybeLoadMore() {
    if (state.isAppending || state.isLoading || !state.hasMore) return;
    fetchTitles({ expand: true });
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

    if ((expand && !state.hasMore) || state.isLoading || state.isAppending) return;

    const targetPageSize = PAGE_SIZE;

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
      url.searchParams.set('type', browseKind === 'tv' ? 'tv' : 'movie');
      url.searchParams.set('platform', state.activePlatform || 'all');
      url.searchParams.set('filter', state.activeFilter || 'popular');
      if ((state.query || '').trim()) {
        url.searchParams.set('q', state.query.trim());
      }
      url.searchParams.set('pageSize', String(targetPageSize));
      if (state.cursor !== null) {
        url.searchParams.set('cursor', String(state.cursor));
      }

      const response = await fetch(url.toString());
      if (!response.ok) {
        throw new Error('Request failed');
      }
      const payload = await response.json();
      const incoming = Array.isArray(payload.data) ? payload.data : [];
      if (token !== state.requestToken) {
        return;
      }

      const merged = fresh ? incoming : mergeResults(state.titles, incoming);
      state.titles = merged;
      state.hasLoaded = true;
      state.cursor = payload.meta?.nextCursor ?? null;
      if (typeof payload.meta?.hasMore === 'boolean') {
        state.hasMore = payload.meta.hasMore;
      } else {
        state.hasMore = Boolean(state.cursor) && incoming.length > 0;
      }

      state.filtered = state.titles;
      renderGrid(state.filtered);
      if (anchor) {
        restoreAnchor(anchor);
      } else if (fresh) {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
      updatePlatformHeading();
      setStatus(`Showing ${state.titles.length} ${browseLabel.toLowerCase()}`);
    } catch (err) {
      console.error(err);
      if (fresh) {
        state.titles = [];
        state.filtered = [];
        renderGrid([]);
      }
      setStatus('Unable to load titles right now.');
    } finally {
      state.isLoading = false;
      state.isAppending = false;
      setLoadIndicator(false);
    }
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

  function setPlatform(platformKey) {
    state.activePlatform = platformKey || 'all';
    if (els.platformTabs) {
      els.platformTabs.querySelectorAll('.platform-tab').forEach((tab) => {
        tab.classList.toggle('active', tab.dataset.platform === state.activePlatform);
      });
    }
    updatePlatformAccent();
    updatePlatformHeading();
    syncAndRefresh();
  }

  function applyFilter(key) {
    state.activeFilter = key;
    setFilterActiveClasses();

    // backend returns already-filtered set; keep order
    state.filtered = [...state.titles];
    renderGrid(state.filtered);
    setLoadIndicator(false);
  }

  function syncAndRefresh() {
    const key = currentQueryKey();
    const changed = key !== state.queryKey;
    if (changed) {
      resetPagination(key);
      fetchTitles({ replace: true });
    } else {
      applyFilter(state.activeFilter);
    }
  }

  function resetPagination(key) {
    state.queryKey = key;
    state.isLoading = false;
    state.isAppending = false;
    state.hasLoaded = false;
    state.titles = [];
    state.filtered = [];
    state.cursor = null;
    state.hasMore = true;
    setLoadIndicator(false);
    renderGrid([]);
  }

  function renderGrid(items) {
    if (!els.posterGrid) return;

    if (!items.length) {
      const emptyMessage = state.hasLoaded
        ? state.titles.length === 0
          ? '<p class="empty-state">No titles available right now.</p>'
          : '<p class="empty-state">No titles match this lane yet.</p>'
        : '<p class="loading-state">Loading titles...</p>';
      els.posterGrid.innerHTML = emptyMessage;
    } else {
      const cards = items.map((item) => createCardHtml(item)).join('');
      els.posterGrid.innerHTML = cards;
    }


    if (els.resultCount) {
      const label = browseLabel.toLowerCase();
      els.resultCount.textContent = `${items.length} ${label}`;
    }
  }

  function createCardHtml(item) {
    const rating = typeof item.rating === 'number' ? item.rating.toFixed(1) : '–';
    const typeLabel = (item.mediaType || browseKind).toLowerCase() === 'tv' ? 'Series' : 'Movie';
    const platformLabel =
      state.activePlatform === 'all'
        ? (item.platform || '').toUpperCase()
        : state.activePlatform.toUpperCase();
    const fallback = 'linear-gradient(135deg, rgba(230,57,70,0.5), rgba(46,196,182,0.5))';
    const fallbackPoster = getFallbackPoster(item.platform);
    const posterSrc = item.poster || fallbackPoster;

    return `
      <article class="movie-card" data-id="${item.id || ''}">
        <div class="thumb">
          <img ${posterAttrs(posterSrc)} alt="${item.title || 'Untitled'}" loading="lazy" decoding="async" style="background:${fallback};" onerror="this.onerror=null;this.removeAttribute('srcset');this.src='${fallbackPoster}';">
          <div class="card-overlay">
            <div class="overlay-title">${item.title || 'Untitled'}</div>
            <div class="overlay-meta-row">
              <span class="type-pill">${typeLabel}${platformLabel ? ' • ' + platformLabel : ''}</span>
              <span class="score-pill"><span class="star">★</span>${rating}</span>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function setLoadIndicator(show) {
    if (!els.loadIndicator) return;
    els.loadIndicator.classList.toggle('hidden', !show);
  }

  function setStatus(text) {
    if (els.statusText) {
      els.statusText.textContent = text;
    }
  }

  function setFilterActiveClasses() {
    if (!els.filterRail) return;
    els.filterRail.querySelectorAll('.filter-chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.filter === state.activeFilter);
    });
  }

  function sortByPopularity(a, b) {
    const popA = a.popularity ?? 0;
    const popB = b.popularity ?? 0;
    if (popB !== popA) return popB - popA;
    return (b.rating || 0) - (a.rating || 0);
  }

  function getFallbackPoster(platformKey) {
    const key = (platformKey || '').toLowerCase();
    const match = platforms.find((p) => p.key === key);
    const file = match?.fallback || 'Prime.png';
    const dir = match?.fallbackDir || 'assets/images';
    return `${bases.frontendBase}/${dir}/${file}`;
  }

  function updatePlatformAccent() {
    const match = platforms.find((p) => p.key === state.activePlatform);
    const accent = (match?.color || getAccent()).trim();
    document.documentElement.style.setProperty('--platform-accent', accent);
    if (els.platformTabs) {
      els.platformTabs.querySelectorAll('.platform-tab').forEach((tab) => {
        const color = tab.dataset.color || accent;
        tab.style.setProperty('--platform-color', color);
      });
    }
  }

  function updatePlatformHeading() {
    if (!els.platformHeading) return;
    const label = browseKind === 'tv' ? 'Series' : 'Movies';
    const platformLabel =
      state.activePlatform === 'all'
        ? 'All Platforms'
        : (platforms.find((p) => p.key === state.activePlatform)?.label || state.activePlatform).replace(
            /^\w/,
            (c) => c.toUpperCase()
          );
    els.platformHeading.textContent = `${label} on ${platformLabel}`;
    els.platformHeading.style.color = getComputedStyle(document.documentElement).getPropertyValue('--platform-accent');
  }

  function getAccent() {
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent');
    return accent || '#e63946';
  }

  function updatePlatformAccent() {
    const match = platforms.find((p) => p.key === state.activePlatform);
    const accent = (match?.color || getAccent()).trim();
    document.documentElement.style.setProperty('--platform-accent', accent);
    if (els.platformTabs) {
      els.platformTabs.querySelectorAll('.platform-tab').forEach((tab) => {
        const color = tab.dataset.color || accent;
        tab.style.setProperty('--platform-color', color);
      });
    }
  }

  function updatePlatformHeading() {
    if (!els.platformHeading) return;
    const label = browseKind === 'tv' ? 'Series' : 'Movies';
    const platformLabel =
      state.activePlatform === 'all'
        ? 'All Platforms'
        : (platforms.find((p) => p.key === state.activePlatform)?.label || state.activePlatform).replace(
            /^\w/,
            (c) => c.toUpperCase()
          );
    els.platformHeading.textContent = `${label} on ${platformLabel}`;
  }

  function getAccent() {
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent');
    return accent || '#e63946';
  }

  function detectBrowseKind() {
    if (typeof window.BROWSE_MODE === 'string') {
      const norm = window.BROWSE_MODE.toLowerCase();
      if (norm.includes('tv')) return 'tv';
      if (norm.includes('movie')) return 'movie';
    }
    const path = window.location.pathname.toLowerCase();
    if (path.includes('tv-series') || path.includes('series') || path.includes('tv')) return 'tv';
    return 'movie';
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

  function currentQueryKey() {
    return [
      browseKind,
      state.activePlatform || 'all',
      state.activeFilter || 'popular',
      state.query || '',
    ]
      .map((v) => (v || '').toString().toLowerCase())
      .join('|');
  }

  function bindOverlayDelegation() {
    if (!els.posterGrid || state.overlayBound) return;
    state.overlayBound = true;
    els.posterGrid.addEventListener('click', (e) => {
      const card = e.target.closest('[data-id]');
      if (!card) return;
      if (typeof window.openOverlay !== 'function') {
        console.error('openOverlay not available. Ensure app.js is loaded before browse.js');
        return;
      }
      const id = String(card.dataset.id);
      const item =
        (state.filtered || []).find((m) => String(m.id) === id) ||
        (state.titles || []).find((m) => String(m.id) === id);
      if (!item) {
        console.warn('No item found for clicked card id:', id);
        return;
      }
      window.openOverlay(item);
    });

    // Prefetch title details on hover/focus so the overlay opens instantly on click.
    let prefetchTimer = null;
    const prefetchFor = (target) => {
      const card = target.closest && target.closest('[data-id]');
      if (!card || typeof window.prefetchTitle !== 'function') return;
      const id = String(card.dataset.id);
      const item = (state.titles || []).find((m) => String(m.id) === id);
      if (item) window.prefetchTitle(item.tmdbId, item.mediaType || browseKind);
    };
    els.posterGrid.addEventListener('pointerover', (e) => {
      clearTimeout(prefetchTimer);
      prefetchTimer = setTimeout(() => prefetchFor(e.target), 120);
    });
    els.posterGrid.addEventListener('focusin', (e) => prefetchFor(e.target));
  }

  function applyParamsFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const platform = params.get('platform');
    const filter = params.get('filter');
    const genre = params.get('genre');
    const q = params.get('q');

    if (platform) {
      state.activePlatform = platform.toLowerCase();
    }
    if (genre) {
      state.activeFilter = genre.toLowerCase();
    } else if (filter) {
      state.activeFilter = filter.toLowerCase() === 'genre' ? 'popular' : filter.toLowerCase();
    }
    if (q) {
      state.query = q;
      if (els.searchInput) {
        els.searchInput.value = q;
      }
    }
  }

  function restoreOverlayFromUrl() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('overlay') !== '1') return;
    const tmdbId = params.get('tmdbId');
    const mediaType = params.get('mediaType') || 'movie';
    if (!tmdbId) return;
    const existing =
      (state.filtered || []).find((m) => String(m.tmdbId) === String(tmdbId)) ||
      (state.titles || []).find((m) => String(m.tmdbId) === String(tmdbId));
    const stub = existing || { tmdbId: Number(tmdbId), mediaType };
    if (typeof window.openOverlay === 'function') {
      window.openOverlay(stub);
    }
  }

  function captureAnchor() {
    if (!els.posterGrid) return null;
    const cards = Array.from(els.posterGrid.querySelectorAll('.movie-card'));
    let best = null;

    for (const card of cards) {
      const rect = card.getBoundingClientRect();
      const visible = rect.bottom >= 0 && rect.top <= window.innerHeight;
      if (!visible) continue;
      if (!best || rect.top > best.top) {
        best = { id: card.dataset.id, top: rect.top };
      }
    }

    return best;
  }

  function restoreAnchor(anchor) {
    if (!anchor || !els.posterGrid) return;
    const selector = `.movie-card[data-id="${CSS.escape(anchor.id)}"]`;
    const doRestore = () => {
      const card = els.posterGrid.querySelector(selector);
      if (!card) return;
      const rect = card.getBoundingClientRect();
      const delta = rect.top - anchor.top;
      if (delta) {
        window.scrollBy(0, delta);
      }
    };
    requestAnimationFrame(() => requestAnimationFrame(doRestore));
  }
})();
