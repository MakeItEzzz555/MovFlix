/*
 * Search page: live results as you type (300ms debounce), query kept in the URL,
 * recent searches, a "Trending today" rail before you type, skeletons while loading.
 */
(() => {
  const DEBOUNCE_MS = 300;
  const RESULT_LIMIT = 40;
  const RECENT_KEY = 'movflix:recentSearches';
  const RECENT_MAX = 8;
  const SKELETON_COUNT = 12;

  const els = {
    form: document.getElementById('searchForm'),
    input: document.getElementById('searchPageInput'),
    clear: document.getElementById('searchClear'),
    recentWrap: document.getElementById('recentSearches'),
    recentChips: document.getElementById('recentChips'),
    recentClear: document.getElementById('recentClear'),
    trendingSection: document.getElementById('trendingSection'),
    trendingRail: document.getElementById('trendingRail'),
    resultsSection: document.getElementById('resultsSection'),
    resultsHeading: document.getElementById('resultsHeading'),
    results: document.getElementById('searchResults'),
    count: document.getElementById('resultsCount'),
  };

  const backendBase = (() => {
    const parts = window.location.pathname.split('/').filter(Boolean);
    const i = parts.indexOf('frontend');
    if (i === -1) return '../../backend';
    const base = parts.slice(0, i).join('/');
    return base ? `/${base}/backend` : '/backend';
  })();

  const state = { query: '', token: 0, timer: null, items: new Map() };

  init();

  function init() {
    const q = new URLSearchParams(window.location.search).get('q') || '';
    els.input.value = q;
    renderRecent();
    bindEvents();
    loadTrending();
    if (q.trim()) {
      runSearch(q.trim(), { remember: true });
    } else if (window.matchMedia('(pointer: fine)').matches) {
      els.input.focus(); // desktop: ready to type; phones keep the keyboard closed
    }
    restoreOverlayFromUrl();
  }

  function bindEvents() {
    els.input.addEventListener('input', () => {
      const q = els.input.value.trim();
      syncClear();
      writeUrl(q);
      clearTimeout(state.timer);
      if (!q) {
        showIdle();
        return;
      }
      showSkeleton();
      state.timer = setTimeout(() => runSearch(q, { remember: true }), DEBOUNCE_MS);
    });

    els.form.addEventListener('submit', (e) => {
      e.preventDefault();
      clearTimeout(state.timer);
      const q = els.input.value.trim();
      if (q) runSearch(q, { remember: true });
      els.input.blur(); // phones: hide the keyboard to show results
    });

    els.clear.addEventListener('click', () => {
      els.input.value = '';
      els.input.dispatchEvent(new Event('input'));
      els.input.focus();
    });

    els.recentChips.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-q]');
      if (!chip) return;
      els.input.value = chip.dataset.q;
      els.input.dispatchEvent(new Event('input'));
    });

    els.recentClear.addEventListener('click', () => {
      localStorage.removeItem(RECENT_KEY);
      renderRecent();
    });

    els.trendingSection.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-rail-dir]');
      if (!btn) return;
      const step = els.trendingRail.clientWidth * 0.8 * Number(btn.dataset.railDir);
      els.trendingRail.scrollBy({ left: step, behavior: 'smooth' });
    });

    // Cards (results and trending) open the title overlay.
    document.querySelector('.search-shell').addEventListener('click', (e) => {
      const card = e.target.closest('.search-card[data-key]');
      if (!card) return;
      const item = state.items.get(card.dataset.key);
      if (item && typeof window.openOverlay === 'function') window.openOverlay(item);
    });

    // Warm the title details on hover so the overlay opens instantly.
    let prefetchTimer = null;
    document.querySelector('.search-shell').addEventListener('pointerover', (e) => {
      const card = e.target.closest('.search-card[data-key]');
      if (!card) return;
      clearTimeout(prefetchTimer);
      prefetchTimer = setTimeout(() => {
        const item = state.items.get(card.dataset.key);
        if (item && typeof window.prefetchTitle === 'function') window.prefetchTitle(item.tmdbId, item.mediaType);
      }, 120);
    });
  }

  /* ---------------- URL + recent searches ---------------- */

  function writeUrl(q) {
    const url = new URL(window.location.href);
    if (q) url.searchParams.set('q', q);
    else url.searchParams.delete('q');
    history.replaceState(history.state, '', url.pathname + url.search);
  }

  function readRecent() {
    try {
      const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  function remember(q) {
    if (q.length < 2) return;
    const list = [q, ...readRecent().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, RECENT_MAX);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    } catch {
      /* storage full or blocked: recent searches are optional */
    }
    renderRecent();
  }

  function renderRecent() {
    const list = readRecent();
    els.recentWrap.hidden = list.length === 0;
    els.recentChips.innerHTML = list
      .map((q) => `<button type="button" class="recent-chip" data-q="${escapeHtml(q)}">${escapeHtml(q)}</button>`)
      .join('');
  }

  /* ---------------- States ---------------- */

  function syncClear() {
    els.clear.hidden = !els.input.value;
  }

  function showIdle() {
    state.token += 1; // drop any in-flight response
    els.resultsSection.hidden = true;
    els.trendingSection.hidden = false;
    els.results.innerHTML = '';
  }

  function showSkeleton() {
    els.trendingSection.hidden = true;
    els.resultsSection.hidden = false;
    els.resultsHeading.textContent = 'Movies & shows';
    els.count.textContent = '';
    if (els.results.querySelector('.skeleton')) return;
    els.results.innerHTML = Array.from({ length: SKELETON_COUNT }, skeletonCard).join('');
  }

  function skeletonCard() {
    return `<div class="search-skeleton" aria-hidden="true">
        <div class="skeleton skeleton-poster"></div>
        <div class="skeleton skeleton-line"></div>
        <div class="skeleton skeleton-line short"></div>
      </div>`;
  }

  /* ---------------- Data ---------------- */

  async function runSearch(q, { remember: keep = false } = {}) {
    syncClear();
    showSkeleton();
    const token = ++state.token;
    try {
      const url = `${backendBase}/api/search.php?q=${encodeURIComponent(q)}&limit=${RESULT_LIMIT}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`search.php responded ${res.status}`);
      const payload = await res.json();
      if (token !== state.token) return;
      const items = Array.isArray(payload.data) ? payload.data : [];
      renderResults(q, items);
      if (keep && items.length) remember(q);
    } catch (err) {
      if (token !== state.token) return;
      console.error(err);
      els.count.textContent = '';
      els.results.innerHTML = '<p class="search-empty">Search is unavailable right now. Try again in a moment.</p>';
    }
  }

  async function loadTrending() {
    els.trendingRail.innerHTML = Array.from({ length: 10 }, skeletonCard).join('');
    try {
      const res = await fetch(`${backendBase}/api/movies.php?type=all&filter=popular&pageSize=20`);
      if (!res.ok) throw new Error(`movies.php responded ${res.status}`);
      const payload = await res.json();
      const items = Array.isArray(payload.data) ? payload.data : [];
      els.trendingRail.innerHTML = items.map(cardHtml).join('');
    } catch (err) {
      console.error(err);
      els.trendingSection.hidden = true;
    }
  }

  /* ---------------- Rendering ---------------- */

  function renderResults(q, items) {
    els.resultsSection.hidden = false;
    els.trendingSection.hidden = true;
    if (!items.length) {
      els.count.textContent = '';
      els.results.innerHTML = `<p class="search-empty">No results for “${escapeHtml(q)}”. Check the spelling or try another title.</p>`;
      return;
    }
    els.count.textContent = `${items.length} ${items.length === 1 ? 'title' : 'titles'}`;
    els.results.innerHTML = items.map(cardHtml).join('');
  }

  function cardHtml(item) {
    const key = item.id || `${item.mediaType}-${item.tmdbId}`;
    state.items.set(String(key), item);
    const title = escapeHtml(item.title || 'Untitled');
    const isTv = (item.mediaType || '').toLowerCase() === 'tv';
    const rating = typeof item.rating === 'number' && item.rating > 0 ? item.rating.toFixed(1) : '';
    const meta = [item.year, rating ? `★ ${rating}` : '', isTv ? 'Series' : 'Movie'].filter(Boolean).join(' · ');
    const poster = item.poster
      ? `<img ${typeof posterAttrs === 'function' ? posterAttrs(item.poster) : `src="${item.poster}"`} alt="" loading="lazy" decoding="async">`
      : `<span class="search-card-fallback">${title}</span>`;
    return `
      <button type="button" class="search-card" data-key="${escapeHtml(String(key))}" aria-label="${title}${item.year ? `, ${item.year}` : ''}">
        <span class="search-card-poster">${poster}</span>
        <span class="search-card-title">${title}</span>
        <span class="search-card-meta">${escapeHtml(meta)}</span>
      </button>`;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function restoreOverlayFromUrl() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('overlay') !== '1' || !params.get('tmdbId')) return;
    if (typeof window.openOverlay === 'function') {
      window.openOverlay({ tmdbId: Number(params.get('tmdbId')), mediaType: params.get('mediaType') || 'movie' });
    }
  }
})();
