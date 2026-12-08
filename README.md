# MovFlix

An open-source movie and TV show streaming site built with vanilla JavaScript and PHP. Browse trending content, search by title, filter by genre, and watch via multiple streaming providers — all powered by the TMDB API.

## Features

- Browse movies and TV series with genre filtering
- Search across the entire TMDB catalog
- Hero banner with rotating featured titles and trailer playback
- Multiple streaming server options (VidSrc and others)
- TV series support with season/episode navigation
- Platform-based content rails (Netflix, Prime, Disney+, etc.)
- Responsive design

## Tech Stack

- **Frontend:** Vanilla JavaScript, HTML, CSS
- **Backend:** PHP (TMDB API proxy)
- **API:** [TMDB (The Movie Database)](https://www.themoviedb.org/)

## Setup

1. Clone the repo:
   ```bash
   git clone https://github.com/MakeItEzzz555/MovFlix.git
   cd MovFlix
   ```

2. Configure API keys:
   ```bash
   cp backend/api/apiKeys.example.json backend/api/apiKeys.json
   ```
   Edit `backend/api/apiKeys.json` and add your TMDB API key and access token.

   Or skip the file and set environment variables instead: `TMDB_ACCESS_TOKEN` (preferred) or `TMDB_API_KEY`.

3. Serve with any PHP-capable server (e.g., XAMPP, MAMP, or `php -S localhost:8000`).
   Requires PHP 8.1+ with the curl extension. The web server needs write access to `backend/.cache/`.

## Backend caching

All TMDB traffic goes through `backend/lib/tmdb.php`:

- Every TMDB call is cached on disk in `backend/.cache/` (genres 7 days, seasons 1 day, title details 6 hours, lists 30 minutes, search 1 hour). Finished API responses are cached as well.
- Cache misses run in parallel (curl_multi with gzip). A request is retried once after a 429 or 5xx response.
- If TMDB is down, the API serves the last cached copy instead of an error.
- Responses carry `Cache-Control` and `ETag` headers, so browsers reuse them and get `304 Not Modified` back.
- Platform filters use real TMDB watch providers (US region by default; set `MOVFLIX_WATCH_REGION` to change it).

`backend/.htaccess` blocks web access to `apiKeys.json`, `backend/lib/` and the cache on Apache/XAMPP/MAMP. On nginx, deny those paths yourself.

Optional environment variables: `MOVFLIX_CACHE_DIR`, `MOVFLIX_KEYS_FILE`, `MOVFLIX_WATCH_REGION`, `TMDB_BASE_URL`.

## Project Structure

```
MovFlix/
├── frontend/
│   ├── app.js          # Main application logic and state management
│   ├── index.html      # Landing page
│   ├── styles.css      # Global styles
│   ├── assets/         # Static assets
│   └── browse/         # Browse pages
│       ├── Movies/     # Movie browsing
│       └── TV-Series/  # TV series browsing
└── backend/
    ├── lib/
    │   └── tmdb.php    # Shared TMDB client, cache and helpers
    └── api/
        ├── movies.php  # TMDB movie endpoints
        ├── search.php  # Search endpoint
        └── title.php   # Title detail endpoint
```

## Disclaimer

This project is for educational purposes. It relies on third-party streaming providers and the TMDB API. Content availability depends on external services.

## License

MIT
