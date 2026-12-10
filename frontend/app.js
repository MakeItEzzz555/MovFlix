const state = {
  movies: [],
  filtered: [],
  activeGenre: 'all',
  activeCategory: 'all',
  query: '',
  searchQuery: '',
  isSearchActive: false,
  heroIndex: 0,
  heroTimer: null,
  heroRotationToken: 0,
  searchRequestToken: 0,
  selectedPlatform: 'netflix', // always lowercase key
  railState: {},
  platformRailBound: false,
};

const overlayState = {
  current: null,
  muted: true,
  historyActive: false,
  baseUrl: window.location.href,
  basePath: window.location.pathname,
  activeServer: 'vidsrc',
  activeSeason: 1,
  activeEpisode: 1,
  overlayEventsBound: false,
  serverSwitchBound: false,
  trailerToken: 0,
  trailerKey: null,
  trailerActive: false,
  mainPlayerActive: false,
  heroObserver: null,
  trailerMuted: true,
  episodeFilters: {
    season: 'all',
    query: '',
    sort: 'asc',
  },
};

const PLAY_SERVERS = {
  vidsrc: {
    label: 'VidSrc',
    buildUrl: ({ type, id, season, episode }) =>
      type === 'tv'
        ? `https://vidsrc.to/embed/tv/${id}/${season}/${episode}`
        : `https://vidsrc.to/embed/movie/${id}`,
  },
  autoembed: {
    label: 'AutoEmbed',
    buildUrl: ({ type, id, season, episode }) =>
      type === 'tv'
        ? `https://player.autoembed.cc/embed/tv/${id}/${season}/${episode}`
        : `https://player.autoembed.cc/embed/movie/${id}`,
  },
  twoembed: {
    label: '2Embed',
    buildUrl: ({ type, id, season, episode }) =>
      type === 'tv'
        ? `https://www.2embed.cc/embed/tv/${id}/${season}/${episode}`
        : `https://www.2embed.cc/embed/${id}`,
  },
  vidlink: {
    label: 'VidLink',
    buildUrl: ({ type, id, season, episode }) =>
      type === 'tv'
        ? `https://vidlink.pro/tv/${id}/${season}/${episode}`
        : `https://vidlink.pro/movie/${id}`,
  },
  vidfast: {
    label: 'VidFast',
    buildUrl: ({ type, id, season, episode }) =>
      type === 'tv'
        ? `https://vidfast.vc/tv/${id}/${season}/${episode}`
        : `https://vidfast.vc/movie/${id}`,
  },
  videasy: {
    label: 'Videasy',
    buildUrl: ({ type, id, season, episode }) =>
      type === 'tv'
        ? `https://player.videasy.net/tv/${id}/${season}/${episode}`
        : `https://player.videasy.net/movie/${id}`,
  },
};

const ICON_MUTE = '/movFlix/frontend/assets/icons/mute.png';
const ICON_UNMUTE = '/movFlix/frontend/assets/icons/unmute.png';

const loadPlayer = ({ season, episode, scroll = false } = {}) => {
  const detail = overlayState.current;
  if (!detail || !detail.tmdbId || !els.overlayIframe) return;

  const type = (detail.mediaType || 'movie').toLowerCase().includes('tv') ? 'tv' : 'movie';
  const s = type === 'tv' ? Number(season || overlayState.activeSeason || 1) : 1;
  const ep = type === 'tv' ? Number(episode || overlayState.activeEpisode || 1) : 1;

  overlayState.activeSeason = s;
  overlayState.activeEpisode = ep;

  const key = PLAY_SERVERS[overlayState.activeServer] ? overlayState.activeServer : 'vidsrc';
  const server = PLAY_SERVERS[key];
  const url = server.buildUrl({ type, id: detail.tmdbId, season: s, episode: ep });

  overlayState.mainPlayerActive = true;
  stopTrailer();

  els.overlayIframe.src = url;
  els.overlayIframe.title =
    type === 'tv'
      ? `${detail.title || 'Video'} - S${s}E${ep}`
      : detail.title || 'Video';

  if (els.overlayIframePlay) {
    els.overlayIframePlay.classList.add('hidden');
  }
  if (scroll) {
    scrollOverlayTo(els.overlayPlayerSection);
  }
};

const bindServerSwitch = () => {
  if (!els.serverSwitch || overlayState.serverSwitchBound) return;
  overlayState.serverSwitchBound = true;
  els.serverSwitch.querySelectorAll('[data-server]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.server;
      if (!key || !PLAY_SERVERS[key]) return;
      overlayState.activeServer = key;
      els.serverSwitch
        .querySelectorAll('[data-server]')
        .forEach((b) => b.classList.toggle('active', b === btn));
      loadPlayer({ scroll: false });
    });
  });
};

const cache = {
  logos: new Map(),
  // In-flight + resolved title detail requests, keyed by `${type}:${id}:${lite}`.
  // Deduplicates hover prefetch, hero logo lookups and overlay opens.
  titles: new Map(),
};

const TITLE_CACHE_LIMIT = 60;

const findMovieById = (id) => {
  if (!id) return null;
  const match = (m) => m.id === id;
  return (
    state.movies.find(match) ||
    state.filtered.find(match) ||
    Object.values(state.railState)
      .map((rail) => rail.items.find(match))
      .find(Boolean) ||
    null
  );
};

// Provider list is shared with the browse pages (providers.js).
const platforms = (window.MOVFLIX_PROVIDERS?.list || []).map((p) => ({
  key: p.key,
  label: p.short,
  color: p.color,
}));

const HERO_SLIDES = 7; // featured titles the hero rotates through (one dot each)
const HERO_INTERVAL = 15000;

const TARGET_RAIL_COUNT = 10;

const els = {
  hero: document.getElementById('hero'),
  heroTitle: document.getElementById('hero-title'),
  heroTagline: document.getElementById('hero-tagline'),
  heroMeta: document.getElementById('hero-meta'),
  heroPlay: document.getElementById('hero-play'),
  heroTrailer: document.getElementById('hero-trailer'),
  heroEyebrow: document.getElementById('hero-eyebrow'),
  heroDots: document.getElementById('heroDots'),
  ambientBackdrop: document.getElementById('ambientBackdrop'),
  providerRow: document.getElementById('providerRow'),
  genreChips: document.getElementById('genreChips'),
  topRatedRail: document.getElementById('topRatedRail'),
  topRatedSection: document.getElementById('top-rated'),
  topRatedCount: document.getElementById('topRatedCount'),
  newReleaseRail: document.getElementById('newReleaseRail'),
  newReleaseSection: document.getElementById('new-releases'),
  newReleaseCount: document.getElementById('newReleaseCount'),
  platformRail: document.getElementById('platformRail'),
  platformRailPrev: document.getElementById('platformRailPrev'),
  platformRailNext: document.getElementById('platformRailNext'),
  platformTabs: document.getElementById('platformTabs'),
  platformLabel: document.getElementById('platformLabel'),
  genreRails: document.getElementById('genreRails'),
  watchlistButton: document.getElementById('watchlistButton'),
  cardsGrid: document.getElementById('cardsGrid'),
  statusBar: document.getElementById('statusBar'),
  resultsCount: document.getElementById('resultsCount'),
  searchInput: document.getElementById('searchInput'),
  navLinks: document.querySelectorAll('.nav-link[data-category]'),
  overlay: document.getElementById('detailOverlay'),
  overlayIframe: document.getElementById('overlayIframe'),
  serverSwitch: document.getElementById('serverSwitch'),
  overlayTitle: document.getElementById('overlayTitle'),
  overlayTagline: document.getElementById('overlayTagline'),
  overlayMeta: document.getElementById('overlayMeta'),
  overlayTags: document.getElementById('overlayTags'),
  overlayEyebrow: document.getElementById('overlayEyebrow'),
  overlayPlay: document.getElementById('overlayPlay'),
  overlayEpisodesBtn: document.getElementById('overlayEpisodesBtn'),
  overlayCastBtn: document.getElementById('overlayCastBtn'),
  overlayClose: document.getElementById('overlayClose'),
  overlayMute: document.getElementById('overlayMute'),
  overlaySummary: document.getElementById('overlaySummary'),
  overlayPlayerSection: document.getElementById('overlayPlayerSection'),
  overlayEpisodesSection: document.getElementById('overlayEpisodesSection'),
  overlayCastSection: document.getElementById('overlayCastSection'),
  overlaySimilarSection: document.getElementById('overlaySimilarSection'),
  overlayEpisodesList: document.getElementById('overlayEpisodesList'),
  overlayCastList: document.getElementById('overlayCastList'),
  overlaySimilarList: document.getElementById('overlaySimilarList'),
  overlayHero: document.getElementById('overlayHero'),
  overlayHeroMedia: document.getElementById('overlayHeroMedia'),
  overlayHeroBackdrop: document.getElementById('overlayHeroBackdrop'),
  overlayTrailerMuteBtn: document.getElementById('overlayTrailerMuteBtn'),
  overlayIframePlay: document.getElementById('overlayIframePlay'),
  overlaySeasonSelect: document.getElementById('overlaySeasonSelect'),
  overlayEpisodeSearch: document.getElementById('overlayEpisodeSearch'),
  overlayEpisodeSort: document.getElementById('overlayEpisodeSort'),
};

const init = () => {
  // ensure we have a base history state
  if (!history.state) {
    history.replaceState({ overlay: false }, '', window.location.href);
  }
  overlayState.basePath = window.location.pathname;
  attachEvents();
  bindPrefetchOnIntent();
  bindTrailerMuteBtn();
  bindHeroDots();
  maybeRestoreOverlayFromUrl();
  renderProviderRow();
  fetchMovies();
};

// "Browse by Provider": each tile opens the browse page already filtered to that provider.
const renderProviderRow = () => {
  const api = window.MOVFLIX_PROVIDERS;
  if (!els.providerRow || !api) return;
  els.providerRow.innerHTML = api.list
    .map((p) => api.tileHtml(p, { href: buildBrowseUrl({ kind: 'all', platform: p.key }), frontendBase: '.' }))
    .join('');
};

const attachEvents = () => {
  els.navLinks.forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const cat = btn.dataset.category;
      if (cat === 'new') {
        e.preventDefault();
        setNavActive(cat);
        scrollToSection(els.newReleaseSection || document.getElementById('new-releases'));
        return;
      }
      if (cat === 'top') {
        e.preventDefault();
        setNavActive(cat);
        scrollToSection(els.topRatedSection || document.getElementById('top-rated'));
        return;
      }
      setCategory(cat);
    });
  });

  const runSearch = () => {
  const q = (els.searchInput.value || '').toLowerCase().trim();
  state.query = q;
  state.searchQuery = q;
  state.isSearchActive = q.length > 0;
  applyFilters();
};

  els.searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runSearch();
    }
  });

  const searchButton = els.searchInput.parentElement?.querySelector('button[type="submit"], .search-button');
  if (searchButton) {
    searchButton.addEventListener('click', (e) => {
      e.preventDefault();
      runSearch();
    });
  }

  document.body.addEventListener('click', async (event) => {
    const seeMore = event.target.closest('[data-see-more]');
    if (!seeMore) return;
    event.preventDefault();
    const movieId = seeMore.dataset.seeMore;
    const movie = findMovieById(movieId);
    if (movie) {
      await openOverlay(movie);
    }
  });

  if (els.overlayClose) {
    els.overlayClose.addEventListener('click', closeOverlay);
  }
  if (els.overlay) {
    els.overlay.addEventListener('click', (e) => {
      if (e.target === els.overlay) {
        closeOverlay();
      }
    });
  }
  window.addEventListener('popstate', (event) => {
    if (event.state && event.state.overlay) {
      // overlay navigation state restored; if we have data, keep open
      if (!overlayState.current) {
        closeOverlay({ skipHistory: true });
      }
    } else {
      closeOverlay({ skipHistory: true });
    }
  });
  if (els.heroPlay) {
    els.heroPlay.addEventListener('click', async (e) => {
      e.preventDefault();
      const movieId = e.currentTarget.dataset.id;
      const movie = findMovieById(movieId);
      if (movie) await openOverlay(movie, { focusPlayer: true });
    });
  }
  if (els.heroTrailer) {
    els.heroTrailer.addEventListener('click', async (e) => {
      e.preventDefault();
      const movieId = e.currentTarget.dataset.id;
      const movie = findMovieById(movieId);
      if (movie) await openOverlay(movie);
    });
  }
  if (els.overlayEpisodesBtn) {
    els.overlayEpisodesBtn.addEventListener('click', () =>
      scrollOverlayTo(els.overlayEpisodesSection)
    );
  }
  if (els.overlayCastBtn) {
    els.overlayCastBtn.addEventListener('click', () => scrollOverlayTo(els.overlayCastSection));
  }
  if (els.overlayMute) {
    els.overlayMute.addEventListener('click', toggleOverlayMute);
  }
  bindServerSwitch();
  if (els.overlayPlay) {
    els.overlayPlay.addEventListener('click', (e) => {
      e.preventDefault();
      startOverlayStream({ scroll: true });
    });
  }
  if (els.overlayIframePlay) {
    els.overlayIframePlay.addEventListener('click', (e) => {
      e.preventDefault();
      startOverlayStream({ scroll: true });
    });
  }

  document.body.addEventListener('click', (event) => {
    const ep = event.target.closest('[data-episode-play]');
    if (!ep) return;
    event.preventDefault();
    const season = parseInt(ep.dataset.season || '1', 10);
    const episode = parseInt(ep.dataset.episode || '1', 10);
    playEpisode(season, episode);
  });

  if (els.overlaySeasonSelect) {
    els.overlaySeasonSelect.addEventListener('change', () => {
      overlayState.episodeFilters.season = els.overlaySeasonSelect.value || 'all';
      renderEpisodes(overlayState.current);
    });
  }
  if (els.overlayEpisodeSearch) {
    els.overlayEpisodeSearch.addEventListener('input', () => {
      overlayState.episodeFilters.query = (els.overlayEpisodeSearch.value || '').toLowerCase().trim();
      renderEpisodes(overlayState.current);
    });
  }
  if (els.overlayEpisodeSort) {
    els.overlayEpisodeSort.addEventListener('click', () => {
      overlayState.episodeFilters.sort =
        overlayState.episodeFilters.sort === 'asc' ? 'desc' : 'asc';
      renderEpisodes(overlayState.current);
    });
  }

  document.body.addEventListener('click', async (event) => {
    const similar = event.target.closest('[data-similar-tmdb]');
    if (!similar) return;
    event.preventDefault();
    const tmdbId = similar.dataset.similarTmdb;
    const mediaType = similar.dataset.mediaType || 'movie';
    if (!tmdbId) return;
    try {
      const payload = await fetchTitleDetails(tmdbId, mediaType);
      overlayState.current = payload.data;
      overlayState.muted = true;
      renderOverlay(payload.data);
      document.body.classList.add('overlay-open');
      els.overlay.classList.remove('hidden');
    } catch (error) {
      console.error('Unable to load related title', error);
      alert('Unable to load this related title right now.');
    }
  });
};

const attachOverlayEvents = () => {
  if (overlayState.overlayEventsBound) return;
  overlayState.overlayEventsBound = true;
  overlayState.basePath = overlayState.basePath || window.location.pathname;

  if (els.overlayClose) {
    els.overlayClose.addEventListener('click', closeOverlay);
  }
  if (els.overlay) {
    els.overlay.addEventListener('click', (e) => {
      if (e.target === els.overlay) {
        closeOverlay();
      }
    });
  }
  window.addEventListener('popstate', (event) => {
    if (event.state && event.state.overlay) {
      if (event.state.tmdbId) {
        maybeRestoreOverlayFromUrl();
      }
    } else {
      closeOverlay({ skipHistory: true });
    }
  });

  if (els.overlayEpisodesBtn) {
    els.overlayEpisodesBtn.addEventListener('click', () => scrollOverlayTo(els.overlayEpisodesSection));
  }
  if (els.overlayCastBtn) {
    els.overlayCastBtn.addEventListener('click', () => scrollOverlayTo(els.overlayCastSection));
  }
  if (els.overlayMute) {
    els.overlayMute.addEventListener('click', toggleOverlayMute);
  }
  bindServerSwitch();
  bindTrailerMuteBtn();
  if (els.overlayPlay) {
    els.overlayPlay.addEventListener('click', (e) => {
      e.preventDefault();
      startOverlayStream({ scroll: true });
    });
  }
  if (els.overlayIframePlay) {
    els.overlayIframePlay.addEventListener('click', (e) => {
      e.preventDefault();
      startOverlayStream({ scroll: true });
    });
  }

  document.body.addEventListener('click', (event) => {
    const ep = event.target.closest('[data-episode-play]');
    if (!ep) return;
    event.preventDefault();
    const season = parseInt(ep.dataset.season || '1', 10);
    const episode = parseInt(ep.dataset.episode || '1', 10);
    playEpisode(season, episode);
  });

  if (els.overlaySeasonSelect) {
    els.overlaySeasonSelect.addEventListener('change', () => {
      overlayState.episodeFilters.season = els.overlaySeasonSelect.value || 'all';
      renderEpisodes(overlayState.current);
    });
  }
  if (els.overlayEpisodeSearch) {
    els.overlayEpisodeSearch.addEventListener('input', () => {
      overlayState.episodeFilters.query = (els.overlayEpisodeSearch.value || '').toLowerCase().trim();
      renderEpisodes(overlayState.current);
    });
  }
  if (els.overlayEpisodeSort) {
    els.overlayEpisodeSort.addEventListener('click', () => {
      overlayState.episodeFilters.sort =
        overlayState.episodeFilters.sort === 'asc' ? 'desc' : 'asc';
      renderEpisodes(overlayState.current);
    });
  }

  document.body.addEventListener('click', async (event) => {
    const similar = event.target.closest('[data-similar-tmdb]');
    if (!similar) return;
    event.preventDefault();
    const tmdbId = similar.dataset.similarTmdb;
    const mediaType = similar.dataset.mediaType || 'movie';
    if (!tmdbId) return;
    try {
      const payload = await fetchTitleDetails(tmdbId, mediaType);
      overlayState.current = payload.data;
      overlayState.muted = true;
      renderOverlay(payload.data);
      document.body.classList.add('overlay-open');
      els.overlay.classList.remove('hidden');
    } catch (error) {
      console.error('Unable to load related title', error);
      alert('Unable to load this related title right now.');
    }
  });
};

const fetchMovies = async () => {
  try {
    setStatus('Loading the latest curation...');
    const url = apiUrl('backend/api/movies.php');
    const response = await fetch(url);
    if (!response.ok) throw new Error(`movies.php responded ${response.status}`);
    const payload = await response.json();
    state.movies = payload.data || [];
    buildGenreChips();
    applyFilters();
    renderTopRated();
    renderNewReleases();
    renderPlatformRail();
    renderGenreRails();
    setStatus(`Updated ${payload.meta?.updated || 'just now'}`);
  } catch (error) {
    console.error(error);
    setStatus('Unable to load titles. Please try again.');
  }
};

const fetchTitleDetails = (tmdbId, mediaType = 'movie', { lite = false } = {}) => {
  const type = (mediaType || 'movie').toLowerCase() === 'tv' ? 'tv' : 'movie';
  const key = `${type}:${tmdbId}:${lite ? 1 : 0}`;
  // A full payload also satisfies a lite request.
  const existing = cache.titles.get(key) || (lite ? cache.titles.get(`${type}:${tmdbId}:0`) : null);
  if (existing) return existing;

  const params = new URLSearchParams({ id: tmdbId, type });
  if (lite) params.set('lite', '1');
  const url = `${apiUrl('backend/api/title.php')}?${params.toString()}`;
  const request = fetch(url)
    .then((response) => {
      if (!response.ok) {
        console.error('Title fetch failed:', url, response.status);
        throw new Error('Failed to load title detail');
      }
      return response.json();
    })
    .catch((error) => {
      cache.titles.delete(key); // allow a retry
      throw error;
    });

  cache.titles.set(key, request);
  if (cache.titles.size > TITLE_CACHE_LIMIT) {
    cache.titles.delete(cache.titles.keys().next().value);
  }
  return request;
};

// Warm the detail cache when the user shows intent (hover / focus / touch) on a card,
// so the overlay opens instantly on click.
const PREFETCH_DELAY_MS = 120;
let prefetchTimer = null;

const prefetchTitle = (tmdbId, mediaType) => {
  if (!tmdbId) return;
  if (navigator.connection?.saveData) return;
  fetchTitleDetails(tmdbId, mediaType).catch(() => {});
};

const bindPrefetchOnIntent = () => {
  const resolve = (target) => {
    const similar = target.closest?.('[data-similar-tmdb]');
    if (similar) return { tmdbId: similar.dataset.similarTmdb, mediaType: similar.dataset.mediaType };
    const card = target.closest?.('[data-see-more]');
    if (!card) return null;
    const movie = findMovieById(card.dataset.seeMore);
    return movie ? { tmdbId: movie.tmdbId, mediaType: movie.mediaType } : null;
  };

  document.addEventListener('pointerover', (event) => {
    const hit = resolve(event.target);
    clearTimeout(prefetchTimer);
    if (!hit) return;
    prefetchTimer = setTimeout(() => prefetchTitle(hit.tmdbId, hit.mediaType), PREFETCH_DELAY_MS);
  });
  document.addEventListener('focusin', (event) => {
    const hit = resolve(event.target);
    if (hit) prefetchTitle(hit.tmdbId, hit.mediaType);
  });
  document.addEventListener(
    'touchstart',
    (event) => {
      const hit = resolve(event.target);
      if (hit) prefetchTitle(hit.tmdbId, hit.mediaType);
    },
    { passive: true }
  );
};

window.prefetchTitle = prefetchTitle;

const fetchRemoteSearch = async (query) => {
  if (!query) return;
  const token = ++state.searchRequestToken;
  try {
    const url = `${apiUrl('backend/api/search.php')}?q=${encodeURIComponent(query)}`;
    const response = await fetch(url);
    if (!response.ok) {
      console.error('Search fetch failed:', url, response.status);
      throw new Error('Search request failed');
    }
    const payload = await response.json();
    if (token !== state.searchRequestToken) return;

    const incoming = payload.data || [];
    const filteredRemote = incoming.filter((item) => {
      const type = (item.mediaType || '').toLowerCase();
      if (state.activeCategory === 'movies') return type === 'movie';
      if (state.activeCategory === 'tv') return type === 'tv';
      return true;
    });

    state.filtered = filteredRemote;
    state.heroIndex = 0;
    const heroPool = getHeroPool();
    const heroCandidate = state.isSearchActive
      ? (filteredRemote[0] || null)
      : heroPool[0] || null;
    renderHero(heroCandidate, state.isSearchActive && !filteredRemote.length);
    renderGrid(filteredRemote);
    updateCounts();
    animateGrid();
  } catch (error) {
    console.error(error);
    if (token !== state.searchRequestToken) return;
    state.filtered = [];
    renderHero(null, true);
    renderGrid([]);
    setStatus('Search is unavailable right now.');
    updateCounts();
  }
};

const renderHeroTitle = (movie) => {
  if (movie.logo) {
    els.heroTitle.innerHTML = `<img src="${movie.logo}" alt="${movie.title}" class="overlay-logo">`;
  } else {
    els.heroTitle.textContent = movie.title;
  }
};

const loadHeroExtras = async (movie) => {
  if (!movie?.tmdbId) return;
  if (cache.logos.has(movie.tmdbId)) {
    movie.logo = cache.logos.get(movie.tmdbId);
    renderHeroTitle(movie);
    return;
  }
  try {
    const payload = await fetchTitleDetails(movie.tmdbId, movie.mediaType || 'movie', { lite: true });
    const detail = payload.data;
    if (detail?.logo) {
      cache.logos.set(movie.tmdbId, detail.logo);
      movie.logo = detail.logo;
      renderHeroTitle(movie);
    }
  } catch (err) {
    console.error('Logo preload failed', err);
  }
};

const buildGenreChips = () => {
  if (!els.genreChips) return;
  const genres = Array.from(
    new Set(
      state.movies.flatMap((movie) => (movie.genres || []).map((g) => g.toLowerCase()))
    )
  ).sort();

  const chipHtml = ['all', ...genres].map((genre) => {
    const label = genre === 'all' ? 'All genres' : genre.replace(/\b\w/g, (l) => l.toUpperCase());
    return `<button class="chip" data-genre="${genre}">${label}</button>`;
  });

  els.genreChips.innerHTML = chipHtml.join('');
  els.genreChips.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => setGenre(chip.dataset.genre));
  });
};

const normalizePlatformKey = (value) => (value || '').toString().trim().toLowerCase();

const getProjectRoot = () => {
  const base = new URL(document.baseURI);
  const parts = base.pathname.split('/').filter(Boolean);
  const frontendIdx = parts.indexOf('frontend');
  if (frontendIdx !== -1) {
    base.pathname = ['', ...parts.slice(0, frontendIdx), ''].join('/');
    return base;
  }
  base.pathname = ['', ...parts.slice(0, Math.max(parts.length - 1, 0)), ''].join('/');
  return base;
};

const apiUrl = (relPath) => new URL(relPath.replace(/^\//, ''), getProjectRoot()).toString();

let platformRailArrowUpdater = null;

const buildBrowseUrl = ({ kind = 'all', platform = 'all', filter = 'popular', genre = '', q = '' }) => {
  const base = {
    movie: './browse/Movies/index.html',
    tv: './browse/TV-Series/index.html',
  }[kind] || './browse/index.html';
  const url = new URL(base, document.baseURI);
  if (platform && platform !== 'all') url.searchParams.set('platform', platform);
  if (filter && filter !== 'popular') url.searchParams.set('filter', filter);
  if (genre) url.searchParams.set('genre', genre);
  if (q) url.searchParams.set('q', q);
  return url.toString();
};

const getRailStep = (rail) => {
  if (!rail) return 0;
  const firstCard = rail.querySelector('.movie-card');
  const styles = window.getComputedStyle(rail);
  const gap = parseFloat(styles.columnGap || styles.gap || '0') || 0;
  const cardWidth = firstCard ? firstCard.offsetWidth : 240;
  return cardWidth + gap;
};

const setupPlatformRailArrows = () => {
  if (state.platformRailBound) return;
  const rail = els.platformRail;
  const prev = els.platformRailPrev;
  const next = els.platformRailNext;
  if (!rail || !prev || !next) return;

  const updateVisibility = () => {
    const maxScroll = Math.max(rail.scrollWidth - rail.clientWidth - 2, 0);
    prev.classList.toggle('hidden', rail.scrollLeft <= 0);
    next.classList.toggle('hidden', rail.scrollLeft >= maxScroll);
  };

  const scrollByStep = (direction) => {
    const step = getRailStep(rail) * 6 || 0;
    rail.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  prev.addEventListener('click', () => scrollByStep(-1));
  next.addEventListener('click', () => scrollByStep(1));
  rail.addEventListener('scroll', updateVisibility);
  window.addEventListener('resize', updateVisibility);

  state.platformRailBound = true;
  platformRailArrowUpdater = updateVisibility;
  requestAnimationFrame(updateVisibility);
};

const refreshPlatformRailArrows = () => {
  if (!state.platformRailBound) {
    setupPlatformRailArrows();
  }
  if (typeof platformRailArrowUpdater === 'function') {
    platformRailArrowUpdater();
  }
};

const setGenre = (genre) => {
  state.activeGenre = genre;
  state.isSearchActive = (state.searchQuery || state.query || '').length > 0;

  els.genreChips.querySelectorAll('.chip').forEach((chip) => {
    chip.classList.toggle('active', chip.dataset.genre === genre);
  });

  applyFilters();
};

const setCategory = (category) => {
  state.activeCategory = category;
  state.isSearchActive = (state.searchQuery || state.query || '').length > 0;

  setNavActive(category);

  if (category === 'genres' && els.genreChips) {
    els.genreChips.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  applyFilters();
};

const applyFilters = () => {
  clearHeroRotation();

  let filtered = state.movies.filter((movie) => {
    const matchesGenre =
      state.activeGenre === 'all' ||
      (movie.genres || []).some((g) => g.toLowerCase() === state.activeGenre);

    const matchesQuery =
      !state.query ||
      movie.title.toLowerCase().includes(state.query) ||
      (movie.description || '').toLowerCase().includes(state.query) ||
      (movie.genres || []).some((g) => g.toLowerCase().includes(state.query));

    const matchesCategory =
      state.activeCategory === 'all' ||
      (state.activeCategory === 'movies' && (movie.mediaType || '').toLowerCase() === 'movie') ||
      (state.activeCategory === 'tv' && (movie.mediaType || '').toLowerCase() === 'tv') ||
      (state.activeCategory === 'new' &&
        movie.year &&
        movie.year >= (new Date().getFullYear() - 1)) ||
      state.activeCategory === 'top' ||
      state.activeCategory === 'genres';

    return matchesGenre && matchesQuery && matchesCategory;
  });

  if (state.activeCategory === 'top') {
    filtered = [...filtered]
      .filter((m) => m.rating)
      .sort((a, b) => (b.rating || 0) - (a.rating || 0))
      .slice(0, 10);
  }

  state.filtered = filtered;
  state.heroIndex = 0;

  if (state.isSearchActive && filtered.length === 0) {
    els.cardsGrid.innerHTML = '<p class="muted">Searching TMDB...</p>';
    updateCounts();
    fetchRemoteSearch(state.query);
    return;
  }

  const heroPool = getHeroPool();
  const heroCandidate = state.isSearchActive
    ? (filtered[0] || null)
    : heroPool[0] || null;

  renderHero(heroCandidate, state.isSearchActive && !filtered.length);
  renderGrid(filtered);
  updateCounts();
  animateGrid();
  if (!state.isSearchActive) {
    startHeroRotation();
  } else {
    fetchRemoteSearch(state.query);
  }
};

const getEmbedUrl = (movie) => {
  if (!movie) return '';
  if (movie.tmdbId) {
    const isTv = (movie.mediaType || '').toLowerCase() === 'tv';
    return isTv
      ? `https://vidsrc.lol/embed/tv/${movie.tmdbId}/1/1`
      : `https://vidsrc.lol/embed/movie/${movie.tmdbId}`;
  }
  return movie.trailer || '';
};

const renderHero = (movie, isEmptySearch = false) => {
  if (!movie) {
    els.heroTitle.textContent = isEmptySearch ? 'No results found' : 'No titles found';
    els.heroTagline.textContent = isEmptySearch
      ? 'Try a different title or clear your search.'
      : 'Try clearing filters or searching for something else.';
    els.hero.style.setProperty('--hero-image', 'none');
    return;
  }

  const heroImage = `url('${movie.backdrop || movie.poster}')`;
  els.hero.style.setProperty('--hero-image', heroImage);
  // The page backdrop is a heavily blurred copy of the hero image (ambient light behind the rows).
  if (els.ambientBackdrop) els.ambientBackdrop.style.setProperty('--hero-image', heroImage);
  renderHeroDots();
  renderHeroTitle(movie);
  els.heroTagline.textContent = movie.tagline || movie.description || '';
  els.heroEyebrow.textContent = movie.isNew ? 'Fresh arrival' : 'Premiere pick';
  els.heroPlay.dataset.id = movie.id;
  els.heroTrailer.dataset.id = movie.id;
  els.heroTrailer.dataset.seeMore = movie.id;

  const genres = (movie.genres || []).slice(0, 3).map((genre) => `<span class="pill muted">${genre}</span>`).join('');

  els.heroMeta.innerHTML = `
    <span class="pill">★ ${movie.rating?.toFixed?.(1) || movie.rating || '–'}</span>
    <span class="pill muted">${movie.runtime ? `${movie.runtime} min` : movie.year || ''}</span>
    <span class="pill muted">${movie.certificate || 'PG-13'}</span>
    ${genres}
  `;

  els.heroPlay.href = '#';
  els.heroTrailer.href = '#';
  els.heroTrailer.classList.add('see-more');
  els.heroTrailer.dataset.seeMore = movie.id;
  els.heroTrailer.innerHTML = `<img src="./assets/icons/info.png" alt="" class="icon-inline" /> See More`;

  animateHero();

  if (!movie.logo && movie.tmdbId) {
    loadHeroExtras(movie);
  }
};

const startHeroRotation = () => {
  if (state.isSearchActive) return;
  if (state.heroTimer) {
    clearInterval(state.heroTimer);
  }

  if (!getHeroPool().length) return;

  const token = state.heroRotationToken;
  state.heroTimer = setInterval(() => {
    if (state.isSearchActive) {
      clearHeroRotation();
      return;
    }
    if (token !== state.heroRotationToken) {
      clearHeroRotation();
      return;
    }
    const currentPool = getHeroPool();
    if (!currentPool.length) return;
    if (state.isSearchActive) return;

    state.heroIndex = (state.heroIndex + 1) % Math.min(currentPool.length, HERO_SLIDES);
    renderHero(currentPool[state.heroIndex]);
  }, HERO_INTERVAL);
};

const renderHeroDots = () => {
  if (!els.heroDots) return;
  const count = state.isSearchActive ? 0 : Math.min(getHeroPool().length, HERO_SLIDES);
  if (count < 2) {
    els.heroDots.innerHTML = '';
    return;
  }
  els.heroDots.style.setProperty('--hero-interval', `${HERO_INTERVAL}ms`);
  els.heroDots.innerHTML = Array.from({ length: count }, (_, i) => {
    const title = getHeroPool()[i]?.title || `Title ${i + 1}`;
    const active = i === state.heroIndex;
    return `<button type="button" class="hero-dot${active ? ' active' : ''}" role="tab" aria-selected="${active}" aria-label="${title.replace(/"/g, '&quot;')}" data-hero-index="${i}"><span></span></button>`;
  }).join('');
};

const bindHeroDots = () => {
  if (!els.heroDots) return;
  els.heroDots.addEventListener('click', (e) => {
    const dot = e.target.closest('[data-hero-index]');
    if (!dot) return;
    const index = Number(dot.dataset.heroIndex);
    const pool = getHeroPool();
    if (!pool[index] || index === state.heroIndex) return;
    clearHeroRotation();
    state.heroIndex = index;
    renderHero(pool[index]);
    startHeroRotation();
  });
};

const clearHeroRotation = () => {
  state.heroRotationToken += 1;
  if (state.heroTimer) {
    clearInterval(state.heroTimer);
    state.heroTimer = null;
  }
};

const getHeroPool = () => {
  if (state.isSearchActive) return state.filtered;
  return state.filtered.length ? state.filtered : state.movies;
};

// The API sends w500 posters; with srcset the browser takes w342 when that is sharp enough for the card.
// sizes="auto" needs loading="lazy"; 240px is the fallback for browsers without it.
const posterAttrs = (url) => {
  if (!url?.includes('/t/p/w500/')) return `src="${url || ''}"`;
  return `src="${url}" srcset="${url.replace('/t/p/w500/', '/t/p/w342/')} 342w, ${url} 500w" sizes="auto, 240px"`;
};

const renderHeroTiles = (movies) => {
  const tiles = movies.slice(0, 6).map(
    (movie) => `
      <div class="hero-tile">
        <img ${posterAttrs(movie.poster)} alt="${movie.title}" loading="lazy" decoding="async">
        <div class="tile-title">${movie.title}</div>
      </div>
    `
  );

  els.heroTiles.innerHTML = tiles.join('');
};

const renderTopRated = () => {
  const ranked = [...state.movies]
    .filter((m) => m.rating)
    .sort((a, b) => (b.rating || 0) - (a.rating || 0))
    .slice(0, 10);

  els.topRatedCount.textContent = `Top ${ranked.length}`;
  els.topRatedRail.innerHTML = ranked
    .map((movie, index) => createRankedCard(movie, index))
    .join('');
};

const renderNewReleases = () => {
  const recent = state.movies
    .filter((m) => m.year && m.year >= 2016)
    .sort((a, b) => (b.year || 0) - (a.year || 0))
    .slice(0, 10);

  els.newReleaseCount.textContent = `${recent.length} titles`;
  const viewAllUrl = buildBrowseUrl({ kind: 'movie', platform: 'all', filter: 'recent' });
  const viewAllCard = `<a class="view-all-card" href="${viewAllUrl}">View All</a>`;
  els.newReleaseRail.innerHTML = recent.map((movie) => createCard(movie, true)).join('') + viewAllCard;
};

const renderPlatformRail = async () => {
  if (!els.platformRail) return;
  state.selectedPlatform = normalizePlatformKey(state.selectedPlatform);
  const platform = platforms.find((p) => p.key === state.selectedPlatform) || platforms[0];
  state.selectedPlatform = platform.key;
  if (els.platformLabel) {
    els.platformLabel.textContent = platform.label;
    els.platformLabel.style.color = platform.color;
  }

  if (els.platformTabs && !els.platformTabs.children.length) {
    els.platformTabs.innerHTML = platforms
      .map(
        (p) =>
          `<button class="platform-tab" data-platform="${p.key}" style="--brand:${p.color}">
            <span class="platform-text">${p.label}</span>
          </button>`
      )
      .join('');

    els.platformTabs.querySelectorAll('.platform-tab').forEach((btn) => {
      btn.addEventListener('click', async () => {
        state.selectedPlatform = normalizePlatformKey(btn.dataset.platform);
        await renderPlatformRail();
      });
    });
  }

  if (els.platformTabs) {
    els.platformTabs.querySelectorAll('.platform-tab').forEach((btn) => {
      btn.classList.toggle(
        'active',
        normalizePlatformKey(btn.dataset.platform) === state.selectedPlatform
      );
    });
  }


  const rail = getRailState(state.selectedPlatform);

  // Platform rails come from TMDB watch providers (real availability), not from the home feed.

  const applyRail = () => {
    const renderList = rail.items.slice(0, TARGET_RAIL_COUNT);
    const viewAllUrl = buildBrowseUrl({
      kind: 'all',
      platform: state.selectedPlatform,
      filter: 'popular',
    });
    const viewAllCard = `<a class="view-all-card" href="${viewAllUrl}">View All</a>`;
    els.platformRail.innerHTML = renderList.map((movie) => createCard(movie, true)).join('') + viewAllCard;
    refreshPlatformRailArrows();
  };

  const missing = TARGET_RAIL_COUNT - rail.items.length;
  if (missing <= 0) {
    applyRail();
    return;
  }

  if (rail.loading || !rail.hasMore) {
    applyRail();
    return;
  }

  rail.loading = true;
  const pageSize = Math.max(missing * 2, 10);
  try {
    const extras = await fetchPlatformExtras(state.selectedPlatform, pageSize, rail.cursor);
    const merged = mergeUnique(rail.items, extras.data);
    rail.items = merged.slice(0, TARGET_RAIL_COUNT + 5);
    rail.cursor = extras.meta?.nextCursor ?? rail.cursor;
    rail.hasMore =
      typeof extras.meta?.hasMore === 'boolean'
        ? extras.meta.hasMore
        : Boolean(extras.meta?.nextCursor) && (extras.data?.length || 0) > 0;
    applyRail();
  } catch (err) {
    applyRail();
  } finally {
    rail.loading = false;
  }
};

function mergeUnique(primary, secondary) {
  const seen = new Set();
  const result = [];
  [...primary, ...secondary].forEach((item) => {
    const key = item.id || (item.tmdbId ? `tmdb-${item.tmdbId}` : item.title || '');
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(item);
  });
  return result;
}

function getRailState(platformKey) {
  const key = normalizePlatformKey(platformKey);
  if (!state.railState[key]) {
    state.railState[key] = {
      items: [],
      cursor: null,
      hasMore: true,
      loading: false,
      seeded: false,
    };
  }
  return state.railState[key];
}

async function fetchPlatformExtras(platformKey, pageSize = 40, cursor = null) {
  const key = normalizePlatformKey(platformKey);
  const url = new URL('backend/api/movies.php', getProjectRoot());
  url.searchParams.set('platform', key);
  url.searchParams.set('filter', 'popular');
  url.searchParams.set('type', 'all');
  url.searchParams.set('pageSize', String(pageSize));
  if (cursor) {
    url.searchParams.set('cursor', String(cursor));
  }
  const res = await fetch(url.toString());
  if (!res.ok) throw new Error('Failed platform fetch');
  const payload = await res.json();
  return { data: Array.isArray(payload.data) ? payload.data : [], meta: payload.meta || {} };
}

const renderGenreRails = () => {
  if (!els.genreRails) return;
  const groups = new Map();
  state.movies.forEach((movie) => {
    (movie.genres || []).forEach((genre) => {
      const list = groups.get(genre) || [];
      list.push(movie);
      groups.set(genre, list);
    });
  });

  const rankedGenres = Array.from(groups.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 4);

  const html = rankedGenres
    .map(([genre, movies]) => {
      const picks = movies.slice(0, 10);
      const viewAllUrl = buildBrowseUrl({
        kind: 'movie',
        platform: 'all',
        filter: 'genre',
        genre: genre.toLowerCase(),
      });
      const viewAllCard = `<a class="view-all-card" href="${viewAllUrl}">View All</a>`;
      return `
        <div class="genre-block">
          <div class="section-header compact">
            <h4>${genre}</h4>
            <p class="muted">${picks.length} picks</p>
          </div>
          <div class="card-rail">
            ${picks.map((movie) => createCard(movie, true)).join('')}
            ${viewAllCard}
          </div>
        </div>
      `;
    })
    .join('');

  els.genreRails.innerHTML = html;
};

const renderGrid = (movies) => {
  if (!movies.length) {
    els.cardsGrid.innerHTML = '<p class="muted">No titles found for this view.</p>';
    return;
  }

  els.cardsGrid.innerHTML = movies.map((movie) => createCard(movie)).join('');
};

const createCard = (movie) => {
  const typeLabel = (movie.mediaType || 'movie').toLowerCase() === 'tv' ? 'Series' : 'Movie';
  const score = movie.rating?.toFixed?.(1) || movie.rating || '–';

  return `
    <article class="movie-card" data-see-more="${movie.id}" style="--accent:${movie.tone || 'var(--accent)'}">
      <div class="thumb">
        <img ${posterAttrs(movie.poster)} alt="${movie.title}" loading="lazy" decoding="async">
        <div class="card-overlay">
          <div class="overlay-title">${movie.title}</div>
          <div class="overlay-meta-row">
            <span class="type-pill">${typeLabel}</span>
            <span class="score-pill"><span class="star">★</span>${score}</span>
          </div>
        </div>
      </div>
    </article>
  `;
};

const createRankedCard = (movie, index) => {
  return `
    <div class="ranked-item">
      <span class="rank-number">${index + 1}</span>
      <article class="ranked-card" data-see-more="${movie.id}" style="--accent:${movie.tone || 'var(--accent)'}">
        <img ${posterAttrs(movie.poster)} alt="${movie.title}" loading="lazy" decoding="async">
      </article>
    </div>
  `;
};

const openOverlay = async (movie, options = {}) => {
  if (!movie?.tmdbId) return;
  const skipHistory = !!options.skipHistory;
  const previousStatus = els.statusBar?.textContent || '';
  try {
    setStatus('Loading title details...');
    const payload = await fetchTitleDetails(movie.tmdbId, movie.mediaType || 'movie');
    const detail = payload.data;
    overlayState.current = detail;
    overlayState.muted = true;
    overlayState.activeServer = 'vidsrc';
    overlayState.activeSeason = 1;
    overlayState.activeEpisode = 1;
    if (els.serverSwitch) {
      els.serverSwitch
        .querySelectorAll('[data-server]')
        .forEach((b) => b.classList.toggle('active', b.dataset.server === 'vidsrc'));
    }
    renderOverlay(detail);
    document.body.classList.add('overlay-open');
    els.overlay.classList.remove('hidden');
    overlayState.mainPlayerActive = false;
    const token = ++overlayState.trailerToken;
    setupHeroObserver();
    startOverlayTrailer(detail, token);
    if (!overlayState.historyActive && !skipHistory) {
      const basePath = overlayState.basePath || window.location.pathname;
      const params = new URLSearchParams(window.location.search);
      params.set('overlay', '1');
      params.set('tmdbId', String(movie.tmdbId));
      params.set('mediaType', String(movie.mediaType || 'movie'));
      history.pushState(
        { overlay: true, tmdbId: movie.tmdbId, mediaType: movie.mediaType || 'movie' },
        '',
        `${basePath}?${params.toString()}`
      );
      overlayState.historyActive = true;
    }
    if (options.focusPlayer) {
      scrollOverlayTo(els.overlayPlayerSection);
    }
  } catch (error) {
    console.error(error);
    alert('Unable to load more details right now.');
  } finally {
    setStatus(previousStatus);
  }
};

const closeOverlay = ({ skipHistory = false } = {}) => {
  overlayState.current = null;
  els.overlayIframe.src = '';
  els.overlay.classList.add('hidden');
  document.body.classList.remove('overlay-open');
  stopTrailer();
  teardownHeroObserver();
  overlayState.mainPlayerActive = false;
  if (overlayState.historyActive && !skipHistory) {
    clearOverlayParams();
    overlayState.historyActive = false;
    return;
  }
  if (!skipHistory) {
    clearOverlayParams();
  }
  overlayState.historyActive = false;
};

const renderOverlay = (detail) => {
  if (!detail) return;
  // Series open on their first regular season instead of "All seasons"; renderEpisodes resolves it.
  overlayState.episodeFilters = { season: 'first', query: '', sort: 'asc' };

  const esc = (value) =>
    String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const isTvTitle = (detail.mediaType || '').toLowerCase() === 'tv';
  const ratingValue = Number(detail.rating);
  const runtimeLabel =
    detail.runtime && !isTvTitle
      ? detail.runtime >= 60
        ? `${Math.floor(detail.runtime / 60)}h ${detail.runtime % 60}m`
        : `${detail.runtime}m`
      : null;
  const seasonCount = isTvTitle
    ? new Set((detail.episodes || []).map((ep) => ep.seasonNumber).filter((n) => n > 0)).size
    : 0;
  const metaBits = [
    ratingValue > 0
      ? `<span class="card-hero-rating"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z"/></svg>${ratingValue.toFixed(1)}</span>`
      : null,
    detail.year ? `<span>${esc(detail.year)}</span>` : null,
    isTvTitle
      ? `<span>${seasonCount > 1 ? `${seasonCount} seasons` : seasonCount === 1 ? '1 season' : 'Series'}</span>`
      : `<span>Movie</span>`,
    runtimeLabel ? `<span>${runtimeLabel}</span>` : null,
  ]
    .filter(Boolean)
    .join('<span class="card-hero-dot" aria-hidden="true"></span>');
  const genres = (detail.genres || [])
    .slice(0, 3)
    .map((g) => `<span class="card-hero-genre">${esc(g)}</span>`)
    .join('');

  if (detail.logo && els.overlayTitle) {
    els.overlayTitle.innerHTML = `<img src="${detail.logo}" alt="${detail.title || 'Title'}" class="overlay-logo">`;
  } else {
    els.overlayTitle.innerHTML = `<h2 class="overlay-title-text">${esc(detail.title || 'Untitled')}</h2>`;
  }
  // Tagline removed from header; description is shown in summary below
  if (els.overlayHero) {
    // Replay the hero's one-time entrance for each title that opens.
    els.overlayHero.classList.remove('is-entering');
    void els.overlayHero.offsetWidth;
    els.overlayHero.classList.add('is-entering');
  }
  els.overlayMeta.innerHTML = metaBits;
  els.overlayTags.innerHTML = genres;
  if (els.overlayEyebrow) {
    els.overlayEyebrow.textContent = detail.isNew ? 'Fresh arrival' : 'Premiere pick';
  }

  if (els.overlayEpisodesBtn) {
    const isTv = (detail.mediaType || '').toLowerCase() === 'tv';
    els.overlayEpisodesBtn.classList.toggle('hidden', !isTv);
  }

  els.overlayPlay.href = '#';
  if (els.overlayIframePlay) {
    els.overlayIframePlay.classList.remove('hidden');
  }
  if (els.overlayIframe) {
    els.overlayIframe.src = '';
    els.overlayIframe.title = detail.title || 'Video';
  }
  if (els.overlayHeroBackdrop) {
    els.overlayHeroBackdrop.style.backgroundImage = detail.backdrop ? `url('${detail.backdrop}')` : 'none';
  }
  if (els.overlaySummary) {
    els.overlaySummary.textContent = detail.description || '';
  }

  renderEpisodes(detail);
  renderCast(detail);
  renderSimilar(detail);
  updateMuteIcon();
};

const playEpisode = (seasonNumber = 1, episodeNumber = 1) => {
  if (!overlayState.current || !overlayState.current.tmdbId) return;
  overlayState.muted = false;
  updateMuteIcon();
  overlayState.mainPlayerActive = true;
  stopTrailer();
  loadPlayer({ season: seasonNumber, episode: episodeNumber, scroll: true });
};

const renderEpisodes = (detail) => {
  if (!els.overlayEpisodesSection) return;
  if ((detail.mediaType || '').toLowerCase() !== 'tv') {
    els.overlayEpisodesSection.classList.add('hidden');
    return;
  }
  overlayState.episodeFilters = overlayState.episodeFilters || { season: 'first', query: '', sort: 'asc' };

  els.overlayEpisodesSection.classList.remove('hidden');

  const list = detail.episodes || [];
  const seasons = Array.from(new Set(list.map((ep) => ep.seasonNumber || 1))).sort((a, b) => a - b);

  if (overlayState.episodeFilters.season === 'first') {
    const firstSeason = seasons.includes(1) ? 1 : seasons.find((s) => s > 0) ?? seasons[0];
    overlayState.episodeFilters.season = firstSeason !== undefined ? String(firstSeason) : 'all';
  }

  if (els.overlaySeasonSelect) {
    const options = ['<option value="all">All seasons</option>'].concat(
      seasons.map((s) => `<option value="${s}">Season ${s}</option>`)
    );
    els.overlaySeasonSelect.innerHTML = options.join('');
    if (overlayState.episodeFilters.season !== 'all') {
      els.overlaySeasonSelect.value = String(overlayState.episodeFilters.season);
    } else {
      els.overlaySeasonSelect.value = 'all';
    }
  }

  if (els.overlayEpisodeSearch) {
    els.overlayEpisodeSearch.value = overlayState.episodeFilters.query || '';
  }

  if (els.overlayEpisodeSort) {
    const label =
      overlayState.episodeFilters.sort === 'asc' ? 'Sort: Oldest → Newest' : 'Sort: Newest → Oldest';
    els.overlayEpisodeSort.textContent = label;
  }

  const filtered = list
    .filter((ep) => {
      const matchesSeason =
        overlayState.episodeFilters.season === 'all' ||
        String(ep.seasonNumber || 1) === String(overlayState.episodeFilters.season);
      const q = (overlayState.episodeFilters.query || '').toLowerCase();
      const matchesQuery =
        !q ||
        (ep.title || '').toLowerCase().includes(q) ||
        (ep.overview || '').toLowerCase().includes(q);
      return matchesSeason && matchesQuery;
    })
    .sort((a, b) => {
      const keyA = `${a.seasonNumber || 1}-${a.episodeNumber || 0}`;
      const keyB = `${b.seasonNumber || 1}-${b.episodeNumber || 0}`;
      return overlayState.episodeFilters.sort === 'asc'
        ? keyA.localeCompare(keyB, undefined, { numeric: true })
        : keyB.localeCompare(keyA, undefined, { numeric: true });
    });

  if (!filtered.length) {
    els.overlayEpisodesList.innerHTML = '<p class="muted">No episodes found for this filter.</p>';
    return;
  }

  els.overlayEpisodesList.innerHTML = filtered
    .map(
      (ep) => `
        <div class="episode-item" data-episode-play="1" data-season="${ep.seasonNumber || 1}" data-episode="${ep.episodeNumber || 1}">
          <div class="episode-thumb">
            ${ep.still ? `<img src="${ep.still}" alt="${ep.title || 'Episode'}" loading="lazy" decoding="async">` : '<div class="thumb-fallback">EP</div>'}
          </div>
          <div class="episode-copy">
            <div class="episode-title">S${ep.seasonNumber || 1} · E${ep.episodeNumber || ''} — ${ep.title || 'Episode'}</div>
            <p class="muted small">${ep.overview || ''}</p>
          </div>
        </div>
      `
    )
    .join('');
};

const renderCast = (detail) => {
  if (!els.overlayCastSection) return;
  const list = detail.cast || [];
  if (!list.length) {
    els.overlayCastList.innerHTML = '<p class="muted">Casting details unavailable.</p>';
    return;
  }
  els.overlayCastList.innerHTML = list
    .map(
      (member) => `
        <div class="cast-card">
          ${member.photo ? `<img src="${member.photo}" alt="${member.name}" loading="lazy" decoding="async">` : '<div class="avatar-fallback">🎬</div>'}
          <div class="cast-meta">
            <div class="cast-name">${member.name}</div>
            <div class="muted small">${member.character || ''}</div>
          </div>
        </div>
      `
    )
    .join('');
};

const renderSimilar = (detail) => {
  if (!els.overlaySimilarSection) return;
  const list = detail.recommendations || [];
  if (!list.length) {
    els.overlaySimilarList.innerHTML = '<p class="muted">No related titles yet.</p>';
    return;
  }
  els.overlaySimilarList.innerHTML = list
    .map(
      (rec) => `
        <article class="similar-card" data-similar-tmdb="${rec.tmdbId || ''}" data-media-type="${rec.mediaType || 'movie'}">
          <div class="thumb">
            ${rec.poster ? `<img ${posterAttrs(rec.poster)} alt="${rec.title}" loading="lazy" decoding="async">` : '<div class="thumb-fallback">Title</div>'}
            <div class="card-overlay">
              <div class="overlay-title">${rec.title}</div>
              <div class="overlay-meta-row">
                <span class="type-pill">${(rec.mediaType || 'movie').toLowerCase() === 'tv' ? 'Series' : 'Movie'}</span>
                <span class="score-pill"><span class="star">★</span>${rec.rating?.toFixed?.(1) || rec.rating || '–'}</span>
              </div>
            </div>
          </div>
        </article>
      `
    )
    .join('');
};

const scrollOverlayTo = (target) => {
  if (!target) return;
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

const toggleOverlayMute = () => {
  if (!overlayState.current) return;
  overlayState.muted = !overlayState.muted;
  updateMuteIcon();
};

const startOverlayStream = ({ scroll = true } = {}) => {
  if (!overlayState.current) return;
  overlayState.muted = false;
  updateMuteIcon();
  overlayState.mainPlayerActive = true;
  stopTrailer();
  loadPlayer({ scroll });
};

const updateMuteIcon = () => {
  if (!els.overlayMute) return;
  const icon = overlayState.muted ? ICON_MUTE : ICON_UNMUTE;
  els.overlayMute.innerHTML = `<img src="${icon}" alt="Toggle sound" />`;
};

const setNavActive = (category) => {
  els.navLinks.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.category === category);
  });
};

const scrollToSection = (el) => {
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

const renderTrailerMuteBtn = () => {
  const btn = els.overlayTrailerMuteBtn || document.getElementById('overlayTrailerMuteBtn');
  if (!btn) return;
  if (!overlayState.trailerActive) {
    btn.style.display = 'none';
    return;
  }
  btn.style.display = 'inline-flex';
  const muted = !!overlayState.trailerMuted;
  btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
  btn.setAttribute('aria-label', muted ? 'Unmute trailer' : 'Mute trailer');
  const icon = muted ? ICON_MUTE : ICON_UNMUTE;
  btn.innerHTML = `<img src="${icon}" alt="">`;
};

const bindTrailerMuteBtn = () => {
  const btn = els.overlayTrailerMuteBtn || document.getElementById('overlayTrailerMuteBtn');
  if (!btn || btn.dataset.bound) return;
  btn.dataset.bound = '1';
  btn.addEventListener('click', () => {
    overlayState.trailerMuted = !overlayState.trailerMuted;
    if (overlayState.trailerKey) {
      mountTrailer(overlayState.trailerKey);
    }
    renderTrailerMuteBtn();
  });
};


const updateCounts = () => {
  els.resultsCount.textContent = `${state.filtered.length} results`;

  const filterSummary = [
    state.activeCategory !== 'all' ? `Category: ${state.activeCategory}` : null,
    state.activeGenre !== 'all' ? `Genre: ${state.activeGenre}` : null,
    state.query ? `Search: "${state.query}"` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  setStatus(filterSummary || 'Showing everything curated for you.');
};

const setStatus = (text) => {
  if (!els.statusBar) return;
  els.statusBar.textContent = text;
};

const maybeRestoreOverlayFromUrl = () => {
  const params = new URLSearchParams(window.location.search);
  if (params.get('overlay') !== '1') return;
  const tmdbId = params.get('tmdbId');
  const mediaType = params.get('mediaType') || 'movie';
  if (!tmdbId) return;
  openOverlay({ tmdbId: Number(tmdbId), mediaType }, { restore: true, skipHistory: true }).catch(
    console.error
  );
};

const pickYouTubeKey = (results = []) => {
  const yt = results.filter((v) => (v.site || '').toLowerCase() === 'youtube' && v.key);
  const score = (v) => {
    const type = (v.type || '').toLowerCase();
    let s = 0;
    if (type === 'trailer') s += 100;
    else if (type === 'teaser') s += 80;
    else if (type === 'clip') s += 60;
    else s += 40;
    if (v.official) s += 10;
    const name = (v.name || '').toLowerCase();
    if (name.includes('trailer')) s += 5;
    if (name.includes('teaser')) s += 3;
    if (v.published_at) {
      const t = Date.parse(v.published_at);
      if (!Number.isNaN(t)) s += Math.min(10, t / 1e12);
    }
    return s;
  };
  yt.sort((a, b) => score(b) - score(a));
  return yt[0]?.key || null;
};

const fetchTrailerKey = (detail) => {
  if (!detail) return null;
  const vids = detail.videos || [];
  const key = pickYouTubeKey(Array.isArray(vids) ? vids : []);
  if (key) return key;
  if (detail.trailerKey) return detail.trailerKey;
  return null;
};

const mountTrailer = (key) => {
  if (!els.overlayHeroMedia || !els.overlayHero) return;
  const muteParam = overlayState.trailerMuted ? 1 : 0;
  const src = `https://www.youtube.com/embed/${key}?autoplay=1&mute=${muteParam}&controls=0&playsinline=1&rel=0&modestbranding=1&loop=1&playlist=${key}`;
  els.overlayHeroMedia.innerHTML = `
    <iframe
      class="overlay-hero-iframe"
      src="${src}"
      title="Trailer"
      frameborder="0"
      allow="autoplay; encrypted-media; picture-in-picture"
      allowfullscreen
    ></iframe>
  `;
  if (els.overlayHero) {
    els.overlayHero.classList.add('has-trailer');
    const frame = els.overlayHeroMedia.querySelector('iframe');
    if (frame) {
      // Keep the backdrop on screen until the player has had a moment to start, so there is no black flash.
      frame.addEventListener('load', () => {
        setTimeout(() => {
          if (frame.isConnected) els.overlayHero.classList.add('trailer-ready');
        }, 900);
      }, { once: true });
    }
  }
  overlayState.trailerActive = true;
  // Re-cache/bind and re-render to ensure visibility after mount
  els.overlayTrailerMuteBtn = document.getElementById('overlayTrailerMuteBtn');
  bindTrailerMuteBtn();
  renderTrailerMuteBtn();
};

const stopTrailer = () => {
  overlayState.trailerActive = false;
  overlayState.trailerKey = null;
  if (els.overlayHeroMedia) {
    els.overlayHeroMedia.innerHTML = '';
  }
  if (els.overlayHero) {
    els.overlayHero.classList.remove('has-trailer', 'trailer-ready');
  }
  renderTrailerMuteBtn();
};

const setupHeroObserver = () => {
  if (!els.overlayHero || overlayState.heroObserver) return;
  const root = els.overlay;
  overlayState.heroObserver = new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      if (!entry) return;
      if (entry.intersectionRatio < 0.2 && overlayState.trailerActive) {
        stopTrailer();
      }
    },
    { root, threshold: [0, 0.2, 0.5, 1] }
  );
  overlayState.heroObserver.observe(els.overlayHero);
};

const teardownHeroObserver = () => {
  if (overlayState.heroObserver) {
    overlayState.heroObserver.disconnect();
    overlayState.heroObserver = null;
  }
};

const startOverlayTrailer = async (detail, token) => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (overlayState.mainPlayerActive) return;
  const key = fetchTrailerKey(detail);
  console.log('Trailer key:', key, 'token ok:', token === overlayState.trailerToken);
  if (token !== overlayState.trailerToken) return;
  if (!key || overlayState.mainPlayerActive) return;
  overlayState.trailerKey = key;
  mountTrailer(key);
  renderTrailerMuteBtn();
};

const animateHero = () => {
  if (!window.anime) return;
  anime
    .timeline({ easing: 'easeOutQuint' })
    .add({
      targets: '.hero h1',
      translateY: [18, 0],
      opacity: [0, 1],
      duration: 3000,
    })
    .add(
      {
        targets: '.hero-tagline',
        translateY: [16, 0],
        opacity: [0, 1],
        duration: 1400,
      },
      '-=900'
    )
    .add(
      {
        targets: '.hero .pill, .hero .btn, .hero-meta',
        translateY: [14, 0],
        opacity: [0, 1],
        delay: anime.stagger(160),
        duration: 1400,
      },
      '-=200'
    );
};

const animateGrid = () => {
  if (!window.anime) return;
  anime({
    targets: '.movie-card',
    translateY: [14, 0],
    opacity: [0, 1],
    delay: anime.stagger(40),
    duration: 600,
    easing: 'easeOutQuad',
  });
};

const debounce = (fn, wait = 200) => {
  let timeout;
  return (...args) => {
    clearTimeout(timeout);
    timeout = setTimeout(() => fn.apply(null, args), wait);
  };
};

// Watchlist (client-only, uses localStorage fallback to cookies)
const WATCHLIST_KEY = 'sequel_watchlist';

const getWatchlist = () => {
  try {
    const raw = localStorage.getItem(WATCHLIST_KEY);
    if (raw) return JSON.parse(raw);
  } catch (_) {
    // ignore
  }
  const cookie = document.cookie
    .split('; ')
    .find((row) => row.startsWith(`${WATCHLIST_KEY}=`));
  if (!cookie) return [];
  try {
    return JSON.parse(decodeURIComponent(cookie.split('=')[1]));
  } catch (_) {
    return [];
  }
};

const saveWatchlist = (list) => {
  try {
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify(list));
  } catch (_) {
    // fallback to cookie
    document.cookie = `${WATCHLIST_KEY}=${encodeURIComponent(JSON.stringify(list))}; path=/; SameSite=Lax`;
  }
};

const addToWatchlist = (movie) => {
  const current = getWatchlist();
  if (current.find((m) => m.id === movie.id)) return;
  const next = [...current, { id: movie.id, title: movie.title, poster: movie.poster, rating: movie.rating }];
  saveWatchlist(next);
  setStatus(`Added "${movie.title}" to watchlist`);
};

const showWatchlist = () => {
  const list = getWatchlist();
  if (!list.length) {
    alert('Watchlist is empty. Add titles with the "+" buttons.');
    return;
  }
  const summary = list
    .map((m, idx) => `${idx + 1}. ${m.title} (${m.rating || '–'}★)`)
    .join('\n');
  alert(`Watchlist\n\n${summary}`);
};

const clearOverlayParams = () => {
  const params = new URLSearchParams(window.location.search);
  params.delete('overlay');
  params.delete('tmdbId');
  params.delete('mediaType');
  const basePath = overlayState.basePath || window.location.pathname;
  const next = params.toString() ? `${basePath}?${params.toString()}` : basePath;
  history.pushState({ overlay: false }, '', next);
};

document.addEventListener('DOMContentLoaded', () => {
  const isHome = Boolean(document.getElementById('hero'));
  const isBrowse = Boolean(document.getElementById('posterGrid'));
  if (isHome) {
    init();
  }
  if (isBrowse) {
    attachOverlayEvents();
    // browse.js restores ?overlay=1 links itself; here we only add hover prefetch for links in the overlay.
    bindPrefetchOnIntent();
  }
});

// Expose overlay opener for browse pages
window.openOverlay = openOverlay;
