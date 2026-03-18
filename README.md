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

3. Serve with any PHP-capable server (e.g., XAMPP, MAMP, or `php -S localhost:8000`).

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
    └── api/
        ├── movies.php  # TMDB movie endpoints
        ├── search.php  # Search endpoint
        └── title.php   # Title detail endpoint
```

## Disclaimer

This project is for educational purposes. It relies on third-party streaming providers and the TMDB API. Content availability depends on external services.

## License

MIT
