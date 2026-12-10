/*
 * Streaming providers shared by the home page and the browse pages.
 *
 * key     -> the `platform` value movies.php understands (see PLATFORM_PROVIDERS in backend/lib/tmdb.php)
 * name    -> label shown under the provider tile
 * short   -> compact label for chips and headings
 * color   -> brand accent; the browse background gradient and the active chip take this color
 * logo    -> TMDB watch-provider logo path (served from image.tmdb.org, same CDN as posters)
 * local   -> optional bundled fallback logo under assets/icons/logos
 */
(() => {
  const providers = [
    { key: 'netflix', name: 'Netflix', short: 'Netflix', color: '#e50914', logo: '/rK1KljqmbvO9HQa1PBFLILWah72.png', local: 'netflix-logo.png' },
    { key: 'prime', name: 'Prime Video', short: 'Prime', color: '#00a8e1', logo: '/gMZdpavHmxFNnLpMHwVxfqeux2g.png', local: 'prime-logo.png' },
    { key: 'disney', name: 'Disney+', short: 'Disney+', color: '#1f80ff', logo: '/5eZ872CghnHFLB1j8grszbrx0dx.png', local: 'disney.png' },
    { key: 'appletv', name: 'Apple TV+', short: 'Apple TV+', color: '#b3b8c2', logo: '/v9SnyvYt0U3KGgBH3Sbh3z4yODe.png', local: 'Apple-TV.jpg' },
    { key: 'hulu', name: 'Hulu', short: 'Hulu', color: '#1ce783', logo: '/44uAnmSqvA4yBOdbPWN8YgQHjWm.png', local: 'Hulu-Emblem.jpg' },
    { key: 'max', name: 'HBO Max', short: 'Max', color: '#5a31f4', logo: '/skypuy7SXuugIQeYg0IglmzoKaS.png', local: 'HBO-Max-Logo.jpg' },
    { key: 'paramount', name: 'Paramount+', short: 'Paramount+', color: '#0064ff', logo: '/4N4BMd0Mm0kHAmF7RZgL5lW3cwc.png', local: 'Paramount-Plus-Logo.webp' },
    { key: 'peacock', name: 'Peacock', short: 'Peacock', color: '#f6c344', logo: '/a1UIdq5BrkcAxnxcUhFsNbXnxeu.png' },
    { key: 'crunchyroll', name: 'Crunchyroll', short: 'Crunchyroll', color: '#f47521', logo: '/uFL3c4Cq8M6WoLymlC5Y8bmGytV.png' },
    { key: 'starz', name: 'Starz', short: 'Starz', color: '#1fb6ff', logo: '/h25xjouKmiSmFiiqw0aDXbxGZo7.png' },
    { key: 'amc', name: 'AMC+', short: 'AMC+', color: '#19c3a6', logo: '/wsCUflcmL4dCkzBUaGP8cj1cTkh.png' },
  ];

  const TMDB_LOGO = 'https://image.tmdb.org/t/p/';

  const logoAttrs = (p) =>
    `src="${TMDB_LOGO}w154${p.logo}" srcset="${TMDB_LOGO}w154${p.logo} 1x, ${TMDB_LOGO}w300${p.logo} 2x"`;

  const find = (key) => {
    const k = String(key || '').toLowerCase();
    return providers.find((p) => p.key === k) || null;
  };

  /**
   * Provider tile markup (rounded square logo + name). `href` makes it a link,
   * otherwise it renders a button carrying data-platform.
   */
  const tileHtml = (p, { href = '', active = false, frontendBase = '' } = {}) => {
    const fallback = p.local ? `${frontendBase}/assets/icons/logos/${p.local}` : '';
    const onError = fallback
      ? `this.onerror=function(){this.parentNode.classList.add('is-fallback');this.remove();};this.removeAttribute('srcset');this.src='${fallback}';`
      : `this.parentNode.classList.add('is-fallback');this.remove();`;
    const inner = `
      <span class="provider-tile-logo" data-initial="${p.name.charAt(0)}" style="--brand:${p.color}">
        <img ${logoAttrs(p)} alt="" width="80" height="80" loading="lazy" decoding="async" onerror="${onError}">
      </span>
      <span class="provider-tile-name">${p.name}</span>`;
    const cls = `provider-tile${active ? ' active' : ''}`;
    return href
      ? `<a class="${cls}" href="${href}" data-platform="${p.key}" style="--brand:${p.color}">${inner}</a>`
      : `<button type="button" class="${cls}" data-platform="${p.key}" aria-pressed="${active}" style="--brand:${p.color}">${inner}</button>`;
  };

  window.MOVFLIX_PROVIDERS = { list: providers, find, tileHtml };
})();
