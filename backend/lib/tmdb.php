<?php
declare(strict_types=1);

/**
 * Shared TMDB client, cache and response helpers for the MovFlix API.
 *
 * - Every TMDB call goes through a disk cache (atomic writes, per-endpoint TTL).
 * - Misses are fetched in parallel with curl_multi.
 * - If TMDB fails, a stale cached copy is served instead of an error.
 * - Credentials come from env vars (TMDB_ACCESS_TOKEN / TMDB_API_KEY) or backend/api/apiKeys.json.
 */

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_PAGE_SIZE = 20;
const TMDB_MAX_PAGE = 500;
const POSTER_SIZE = 'w500';
const BACKDROP_SIZE = 'w1280';
const PROFILE_SIZE = 'w185';
const LOGO_SIZE = 'w500';
const MAX_PARALLEL_REQUESTS = 8;

/**
 * Real streaming platforms, mapped to TMDB watch-provider ids ("|" means OR).
 * Region can be overridden with the MOVFLIX_WATCH_REGION env var.
 */
const PLATFORM_PROVIDERS = [
    'netflix' => '8',
    'prime' => '9',
    'max' => '1899|384',
    'disney' => '337',
    'hulu' => '15',
    'appletv' => '350',
    'paramount' => '531|2303|2616',
    'peacock' => '386|387',
    'crunchyroll' => '283',
    'starz' => '43',
    'amc' => '526',
];

/* ------------------------------------------------------------------ */
/* Request / response helpers                                          */
/* ------------------------------------------------------------------ */

function api_bootstrap(): void
{
    ini_set('serialize_precision', '-1');
    ini_set('precision', '14');

    header('Access-Control-Allow-Origin: *');
    header('Access-Control-Allow-Methods: GET, OPTIONS');
    header('Content-Type: application/json; charset=utf-8');
    header('X-Content-Type-Options: nosniff');

    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($method === 'OPTIONS') {
        http_response_code(204);
        exit;
    }
    if ($method !== 'GET' && $method !== 'HEAD') {
        respond_error(405, 'Method not allowed.');
    }
}

/**
 * Send a JSON payload with HTTP caching headers (Cache-Control + ETag / 304).
 */
function respond_json(array $payload, int $maxAge, int $staleWhileRevalidate = 0): void
{
    $body = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    if ($body === false) {
        respond_error(500, 'Unable to encode response.');
    }

    $etag = 'W/"' . substr(sha1($body), 0, 20) . '"';
    $cacheControl = "public, max-age={$maxAge}";
    if ($staleWhileRevalidate > 0) {
        $cacheControl .= ", stale-while-revalidate={$staleWhileRevalidate}";
    }
    header('Cache-Control: ' . $cacheControl);
    header('ETag: ' . $etag);
    header('Vary: Accept-Encoding');

    $ifNoneMatch = $_SERVER['HTTP_IF_NONE_MATCH'] ?? '';
    if ($ifNoneMatch !== '' && in_array($etag, array_map('trim', explode(',', $ifNoneMatch)), true)) {
        http_response_code(304);
        exit;
    }

    // A long series' episode list is ~240 KB of JSON and gzips to ~80 KB; skip if PHP or the server already compresses.
    if (!ini_get('zlib.output_compression') && function_exists('ob_gzhandler')) {
        ob_start('ob_gzhandler');
    }
    echo $body;
    exit;
}

function respond_error(int $code, string $message): void
{
    http_response_code($code);
    header('Cache-Control: no-store');
    echo json_encode(['error' => $message], JSON_UNESCAPED_SLASHES);
    exit;
}

function query_string(string $name, string $default = ''): string
{
    $value = $_GET[$name] ?? $default;
    return is_string($value) ? trim($value) : $default;
}

function query_int(string $name, int $default, int $min, int $max): int
{
    $value = $_GET[$name] ?? null;
    if (!is_string($value) || !is_numeric($value)) {
        return $default;
    }
    return max($min, min((int) $value, $max));
}

/* ------------------------------------------------------------------ */
/* Credentials                                                         */
/* ------------------------------------------------------------------ */

/**
 * @return array{token: ?string, key: ?string}
 */
function tmdb_credentials(): array
{
    static $creds = null;
    if ($creds !== null) {
        return $creds;
    }

    $token = getenv('TMDB_ACCESS_TOKEN') ?: null;
    $key = getenv('TMDB_API_KEY') ?: null;

    if (!$token && !$key) {
        $path = getenv('MOVFLIX_KEYS_FILE') ?: dirname(__DIR__) . '/api/apiKeys.json';
        if (is_file($path)) {
            $data = json_decode((string) file_get_contents($path), true);
            if (!is_array($data)) {
                respond_error(500, 'Server misconfigured: invalid API key file.');
            }
            if (array_is_list($data)) {
                $data = is_array($data[0] ?? null) ? $data[0] : [];
            }
            $token = $data['accessToken'] ?? $data['access-token'] ?? null;
            $key = $data['apiKey'] ?? $data['api-key'] ?? null;
        }
    }

    if (!$token && !$key) {
        respond_error(500, 'Server misconfigured: TMDB credentials missing.');
    }

    return $creds = ['token' => $token ?: null, 'key' => $key ?: null];
}

/* ------------------------------------------------------------------ */
/* Disk cache                                                          */
/* ------------------------------------------------------------------ */

function cache_dir(string $namespace): string
{
    $base = getenv('MOVFLIX_CACHE_DIR') ?: dirname(__DIR__) . '/.cache';
    return rtrim($base, '/') . '/' . $namespace;
}

/**
 * Read a cache entry. Returns null when missing, or when older than $ttl
 * (unless $allowStale, which accepts any age).
 */
function cache_read(string $namespace, string $key, int $ttl, bool $allowStale = false): ?string
{
    $path = cache_dir($namespace) . '/' . $key . '.json';
    $mtime = @filemtime($path);
    if ($mtime === false) {
        return null;
    }
    if (!$allowStale && (time() - $mtime) > $ttl) {
        return null;
    }
    $raw = @file_get_contents($path);
    return $raw === false ? null : $raw;
}

/**
 * Atomic best-effort write (temp file + rename), so readers never see half a file.
 */
function cache_write(string $namespace, string $key, string $raw): void
{
    $dir = cache_dir($namespace);
    if (!is_dir($dir) && !@mkdir($dir, 0775, true) && !is_dir($dir)) {
        return;
    }
    $tmp = $dir . '/.' . $key . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($tmp, $raw) === false) {
        return;
    }
    if (!@rename($tmp, $dir . '/' . $key . '.json')) {
        @unlink($tmp);
        return;
    }

    // Purge roughly once every 200 writes instead of scanning the folder every time.
    if (random_int(1, 200) === 1) {
        cache_purge($dir, 7 * 86400);
    }
}

function cache_purge(string $dir, int $maxAge): void
{
    $now = time();
    foreach (glob($dir . '/*.json') ?: [] as $file) {
        $mtime = @filemtime($file);
        if ($mtime !== false && ($now - $mtime) > $maxAge) {
            @unlink($file);
        }
    }
}

/**
 * Cache a whole computed API response. If building fails (TMDB down), serve a stale copy.
 */
function cache_remember(string $namespace, string $key, int $ttl, callable $build): array
{
    $cacheKey = sha1($key);
    $raw = cache_read($namespace, $cacheKey, $ttl);
    if ($raw !== null) {
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) {
            return $decoded;
        }
    }

    try {
        $value = $build();
    } catch (RuntimeException $e) {
        $stale = cache_read($namespace, $cacheKey, $ttl, true);
        $decoded = $stale !== null ? json_decode($stale, true) : null;
        if (is_array($decoded)) {
            return $decoded;
        }
        throw $e;
    }

    $encoded = json_encode($value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    if ($encoded !== false) {
        cache_write($namespace, $cacheKey, $encoded);
    }
    return $value;
}

/* ------------------------------------------------------------------ */
/* TMDB client                                                         */
/* ------------------------------------------------------------------ */

function tmdb_ttl(string $endpoint): int
{
    if (str_starts_with($endpoint, '/genre/') || str_starts_with($endpoint, '/configuration')) {
        return 7 * 86400;
    }
    if (preg_match('#^/tv/\d+/season/\d+#', $endpoint)) {
        return 86400;
    }
    if (preg_match('#^/(movie|tv)/\d+$#', $endpoint)) {
        return 6 * 3600;
    }
    if (str_starts_with($endpoint, '/search/')) {
        return 3600;
    }
    if (preg_match('#^/(movie|tv)/\d+/watch/providers$#', $endpoint)) {
        return 12 * 3600; // availability changes slowly
    }
    return 1800; // discover / lists
}

function tmdb_base_url(): string
{
    return rtrim(getenv('TMDB_BASE_URL') ?: TMDB_BASE, '/');
}

/**
 * Fetch one TMDB endpoint (cached). Throws RuntimeException on failure with no cached copy.
 */
function tmdb_get(string $endpoint, array $params = []): array
{
    $result = tmdb_get_many(['one' => [$endpoint, $params]]);
    if ($result['one'] === null) {
        throw new RuntimeException('TMDB request failed.');
    }
    return $result['one'];
}

/**
 * Fetch many TMDB endpoints at once. Cache hits are returned immediately; misses run in
 * parallel. Each value is the decoded JSON, or null when it failed and nothing is cached.
 *
 * @param array<string|int, array{0: string, 1?: array}> $requests
 * @return array<string|int, ?array>
 */
function tmdb_get_many(array $requests): array
{
    $creds = tmdb_credentials();
    $results = [];
    $pending = [];

    foreach ($requests as $id => $request) {
        [$endpoint, $params] = [$request[0], $request[1] ?? []];
        if (!$creds['token'] && $creds['key']) {
            $params['api_key'] = $creds['key'];
        }
        ksort($params);
        $query = http_build_query($params);
        // The api_key is part of the URL but must not be part of the cache key.
        $cacheParams = $params;
        unset($cacheParams['api_key']);
        $cacheKey = sha1($endpoint . '?' . http_build_query($cacheParams));
        $ttl = tmdb_ttl($endpoint);

        $raw = cache_read('tmdb', $cacheKey, $ttl);
        $decoded = $raw !== null ? json_decode($raw, true) : null;
        if (is_array($decoded)) {
            $results[$id] = $decoded;
            continue;
        }

        $pending[$id] = [
            'url' => tmdb_base_url() . $endpoint . ($query !== '' ? '?' . $query : ''),
            'cacheKey' => $cacheKey,
        ];
    }

    if ($pending) {
        $fetched = http_fetch_parallel(array_map(fn(array $p): string => $p['url'], $pending), $creds['token']);
        foreach ($pending as $id => $p) {
            $body = $fetched[$id] ?? null;
            $decoded = $body !== null ? json_decode($body, true) : null;
            if (is_array($decoded)) {
                cache_write('tmdb', $p['cacheKey'], $body);
                $results[$id] = $decoded;
                continue;
            }
            // TMDB failed: fall back to an expired copy if we have one.
            $stale = cache_read('tmdb', $p['cacheKey'], 0, true);
            $staleDecoded = $stale !== null ? json_decode($stale, true) : null;
            $results[$id] = is_array($staleDecoded) ? $staleDecoded : null;
        }
    }

    // Preserve the caller's order.
    $ordered = [];
    foreach (array_keys($requests) as $id) {
        $ordered[$id] = $results[$id] ?? null;
    }
    return $ordered;
}

/**
 * GET many URLs in parallel (bounded concurrency, gzip, one retry on 429/5xx).
 *
 * @param array<string|int, string> $urls
 * @return array<string|int, ?string> body for 2xx responses, null otherwise
 */
function http_fetch_parallel(array $urls, ?string $bearer): array
{
    $headers = ['Accept: application/json'];
    if ($bearer) {
        $headers[] = 'Authorization: Bearer ' . $bearer;
    }

    $results = array_fill_keys(array_keys($urls), null);
    $retry = [];
    $retryAfter = 0;

    $run = function (array $batch) use ($headers, &$results, &$retry, &$retryAfter): void {
        $mh = curl_multi_init();
        $handles = [];
        foreach ($batch as $id => $url) {
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_HTTPHEADER => $headers,
                CURLOPT_ENCODING => '', // accept gzip/br, decoded automatically
                CURLOPT_CONNECTTIMEOUT => 4,
                CURLOPT_TIMEOUT => 10,
                CURLOPT_HEADERFUNCTION => function ($ch, string $line) use (&$retryAfter): int {
                    if (stripos($line, 'Retry-After:') === 0) {
                        $retryAfter = max($retryAfter, (int) trim(substr($line, 12)));
                    }
                    return strlen($line);
                },
            ]);
            if (defined('CURL_HTTP_VERSION_2TLS')) {
                // HTTP/2 over TLS when available (TMDB supports it); plain HTTP/1.1 otherwise.
                curl_setopt($ch, CURLOPT_HTTP_VERSION, CURL_HTTP_VERSION_2TLS);
            }
            curl_multi_add_handle($mh, $ch);
            $handles[$id] = $ch;
        }

        do {
            $status = curl_multi_exec($mh, $active);
            if ($active) {
                curl_multi_select($mh, 1.0);
            }
        } while ($active && $status === CURLM_OK);

        foreach ($handles as $id => $ch) {
            $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $body = curl_multi_getcontent($ch);
            if ($code >= 200 && $code < 300 && is_string($body)) {
                $results[$id] = $body;
            } elseif ($code === 429 || $code >= 500 || $code === 0) {
                $retry[$id] = curl_getinfo($ch, CURLINFO_EFFECTIVE_URL);
            }
            curl_multi_remove_handle($mh, $ch);
            curl_close($ch);
        }
        curl_multi_close($mh);
    };

    foreach (array_chunk($urls, MAX_PARALLEL_REQUESTS, true) as $batch) {
        $run($batch);
    }

    if ($retry) {
        $toRetry = $retry;
        $retry = [];
        usleep((int) (min(max($retryAfter, 0), 2) * 1000000) ?: 300000);
        foreach (array_chunk($toRetry, MAX_PARALLEL_REQUESTS, true) as $batch) {
            $run($batch);
        }
    }

    return $results;
}

/* ------------------------------------------------------------------ */
/* Normalizers shared by the endpoints                                 */
/* ------------------------------------------------------------------ */

function tmdb_image(?string $path, string $size): ?string
{
    return $path ? "https://image.tmdb.org/t/p/{$size}{$path}" : null;
}

function tmdb_year(?string $date): ?int
{
    return ($date && preg_match('/^(\d{4})/', $date, $m)) ? (int) $m[1] : null;
}

/**
 * @return array<int, string> genre id => name
 */
/**
 * Load genre lists for the given media types in one parallel batch (they're cached for a week).
 */
function tmdb_warm_genres(array $mediaTypes, array $extraRequests = []): array
{
    $requests = $extraRequests;
    foreach (array_unique($mediaTypes) as $mediaType) {
        $requests["genre:{$mediaType}"] = [$mediaType === 'tv' ? '/genre/tv/list' : '/genre/movie/list', ['language' => 'en-US']];
    }
    return tmdb_get_many($requests);
}

function tmdb_genre_map(string $mediaType): array
{
    static $maps = [];
    if (isset($maps[$mediaType])) {
        return $maps[$mediaType];
    }
    $map = [];
    try {
        $payload = tmdb_get($mediaType === 'tv' ? '/genre/tv/list' : '/genre/movie/list', ['language' => 'en-US']);
        foreach ($payload['genres'] ?? [] as $genre) {
            if (isset($genre['id'], $genre['name'])) {
                $map[(int) $genre['id']] = (string) $genre['name'];
            }
        }
    } catch (RuntimeException $e) {
        // Genre names are cosmetic; keep going without them.
    }
    return $maps[$mediaType] = $map;
}

/**
 * Normalize a TMDB list/search result to the card contract used by the frontend.
 */
function normalize_list_item(array $item, string $mediaType, ?string $platform = null): array
{
    $isTv = $mediaType === 'tv';
    $genreMap = tmdb_genre_map($mediaType);
    $tmdbId = isset($item['id']) ? (int) $item['id'] : 0;
    $year = tmdb_year($isTv ? ($item['first_air_date'] ?? null) : ($item['release_date'] ?? null));
    $rating = isset($item['vote_average']) ? round((float) $item['vote_average'], 1) : null;

    $genres = [];
    foreach ($item['genre_ids'] ?? [] as $genreId) {
        if (isset($genreMap[$genreId])) {
            $genres[] = $genreMap[$genreId];
        }
    }

    $poster = tmdb_image($item['poster_path'] ?? null, POSTER_SIZE);
    $overview = (string) ($item['overview'] ?? '');

    $normalized = [
        'id' => 'tmdb-' . ($isTv ? 'tv-' : '') . $tmdbId,
        'tmdbId' => $tmdbId,
        'mediaType' => $mediaType,
        'title' => $isTv
            ? ($item['name'] ?? $item['original_name'] ?? 'Untitled')
            : ($item['title'] ?? $item['original_title'] ?? 'Untitled'),
        'tagline' => $overview,
        'description' => $overview,
        'year' => $year,
        'rating' => $rating,
        'popularity' => isset($item['popularity']) ? (float) $item['popularity'] : null,
        'runtime' => null,
        'certificate' => $isTv ? 'TV-14' : (!empty($item['adult']) ? 'R' : 'PG-13'),
        'genres' => $genres,
        'poster' => $poster,
        'backdrop' => tmdb_image($item['backdrop_path'] ?? null, BACKDROP_SIZE) ?? $poster,
        'trailer' => $isTv
            ? "https://vidsrc.lol/embed/tv/{$tmdbId}/1/1"
            : "https://vidsrc.lol/embed/movie/{$tmdbId}",
        'featured' => $rating !== null && $rating >= 7.5,
        'isNew' => $year !== null && $year >= ((int) date('Y') - 2),
        'comingSoon' => false,
    ];

    if ($platform !== null) {
        $normalized['platform'] = $platform;
    }

    return $normalized;
}

/**
 * Resolve a genre slug (e.g. "action", "science fiction") to TMDB genre ids for a media type.
 * TV uses combined genres such as "Action & Adventure" and "Sci-Fi & Fantasy".
 *
 * @return int[]
 */
function tmdb_genre_ids(string $slug, string $mediaType): array
{
    $slug = strtolower(trim($slug));
    $aliases = [
        'science fiction' => ['science fiction', 'sci-fi'],
        'sci-fi' => ['science fiction', 'sci-fi'],
        'fantasy' => ['fantasy'],
        'action' => ['action'],
        'adventure' => ['adventure'],
        'war' => ['war'],
    ];
    $needles = $aliases[$slug] ?? [$slug];

    $ids = [];
    foreach (tmdb_genre_map($mediaType) as $id => $name) {
        $lower = strtolower($name);
        foreach ($needles as $needle) {
            if ($lower === $needle || preg_match('/(^|[\s&\/])' . preg_quote($needle, '/') . '($|[\s&\/])/', $lower)) {
                $ids[] = (int) $id;
                break;
            }
        }
    }
    return $ids;
}

function is_genre_filter(string $filter): bool
{
    return in_array($filter, [
        'action', 'adventure', 'animation', 'comedy', 'crime', 'documentary', 'drama',
        'family', 'fantasy', 'history', 'horror', 'music', 'mystery', 'romance', 'science fiction',
        'sci-fi', 'tv movie', 'thriller', 'war', 'western',
    ], true);
}
