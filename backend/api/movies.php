<?php
declare(strict_types=1);

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, OPTIONS');
header('Content-Type: application/json; charset=utf-8');

// Avoid excessive float precision in JSON output.
ini_set('serialize_precision', '-1');
ini_set('precision', '14');

const TMDB_BASE = 'https://api.themoviedb.org/3';
const POSTER_SIZE = 'w500';
const BACKDROP_SIZE = 'w1280';

$keys = loadApiKeys(__DIR__ . '/apiKeys.json');
$apiKey = $keys['apiKey'] ?? $keys['api-key'] ?? null;
$accessToken = $keys['accessToken'] ?? $keys['access-token'] ?? null;

if (!$accessToken && !$apiKey) {
    respondError(500, 'TMDB credentials missing in api/apiKeys.json');
}

$limitParam = isset($_GET['limit']) ? max(1, min((int) $_GET['limit'], 1000)) : 40;
$pageSize = isset($_GET['pageSize']) ? max(1, min((int) $_GET['pageSize'], 48)) : 24;
$cursor = isset($_GET['cursor']) ? max(0, (int) $_GET['cursor']) : 0;
$filter = normalizeFilter($_GET['filter'] ?? 'popular');
$platformFilter = normalizePlatform($_GET['platform'] ?? 'all');
$search = trim((string) ($_GET['q'] ?? ''));
$platformFactor = $platformFilter === 'all' ? 2 : 10;
$limit = min(1000, max($limitParam, $cursor + ($pageSize * $platformFactor)));
$type = normalizeType($_GET['type'] ?? 'all');

try {
    $normalizedMovies = [];
    $normalizedTv = [];

    // Preload genre maps so we can translate genre filters for TMDB discover.
    $movieGenreMap = [];
    $tvGenreMap = [];

    if ($type !== 'tv') {
        $movieGenreMap = fetchGenreMap($accessToken, $apiKey, 'movie');
    }
    if ($type !== 'movie') {
        $tvGenreMap = fetchGenreMap($accessToken, $apiKey, 'tv');
    }

    $movieQuota = $type === 'tv' ? 0 : ($type === 'movie' ? $limit : (int) ceil($limit * 0.6));
    $tvQuota = $type === 'movie' ? 0 : ($type === 'tv' ? $limit : ($limit - $movieQuota));

    if ($movieQuota > 0) {
        $movies = fetchItems($accessToken, $apiKey, $movieQuota, 'movie', $filter, $search, $movieGenreMap);
        $normalizedMovies = array_map(
            fn(array $movie): array => normalizeTmdbItem($movie, $movieGenreMap, 'movie'),
            $movies
        );
    }

    if ($tvQuota > 0) {
        $shows = fetchItems($accessToken, $apiKey, $tvQuota, 'tv', $filter, $search, $tvGenreMap);
        $normalizedTv = array_map(
            fn(array $show): array => normalizeTmdbItem($show, $tvGenreMap, 'tv'),
            $shows
        );
    }

    $all = $type === 'movie'
        ? $normalizedMovies
        : ($type === 'tv' ? $normalizedTv : array_slice(array_merge($normalizedMovies, $normalizedTv), 0, $limit));

    $all = assignPlatforms($all);
    $filtered = applyFilters($all, $filter, $platformFilter, $search);

    $total = count($filtered);
    $page = array_slice($filtered, $cursor, $pageSize);
    $nextCursor = ($cursor + $pageSize) < $total ? ($cursor + $pageSize) : null;

    echo json_encode(
        [
            'meta' => [
                'source' => 'tmdb',
                'total' => $total,
                'returned' => count($page),
                'type' => $type,
                'filter' => $filter,
                'platform' => $platformFilter,
                'nextCursor' => $nextCursor,
                'hasMore' => $nextCursor !== null,
                'updated' => date(DATE_ATOM),
            ],
            'data' => $page,
        ],
        JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT
    );
} catch (RuntimeException $e) {
    respondError(500, $e->getMessage());
}

/**
 * Load API credentials from disk.
 */
function loadApiKeys(string $path): array
{
    if (!is_file($path)) {
        return [];
    }

    $raw = file_get_contents($path);
    if ($raw === false) {
        return [];
    }

    $data = json_decode($raw, true);
    if (json_last_error() !== JSON_ERROR_NONE) {
        respondError(500, 'Invalid JSON in apiKeys.json');
    }

    // Support array or single object structures.
    if (array_keys($data) === range(0, count($data) - 1)) {
        $data = $data[0] ?? [];
    }

    return is_array($data) ? $data : [];
}

/**
 * Fetch a slice of popular items (movies or tv) from TMDB.
 */
function fetchItems(?string $accessToken, ?string $apiKey, int $limit, string $type, string $filter, string $search, array $genreMap = []): array
{
    if ($limit <= 0) {
        return [];
    }

    $collected = [];
    $page = 1;

    $isSearch = $search !== '';
    $isGenre = isGenreFilter($filter);
    $isRating = in_array($filter, ['rating', 'top'], true);
    $isRecent = $filter === 'recent';

    $endpoint = $isSearch
        ? ($type === 'tv' ? '/search/tv' : '/search/movie')
        : (($isGenre || $isRating || $isRecent) ? '/discover/' . $type : '/' . $type . '/popular');

    $maxPages = ($type === 'tv' || $isSearch || $isGenre || $isRating || $isRecent) ? 20 : 10;

    while (count($collected) < $limit && $page <= $maxPages) {
        $params = [
            'language' => 'en-US',
            'page' => $page,
        ];

        if ($isSearch) {
            $params['query'] = $search;
        }

        if ($isGenre) {
            $genreId = tmdbGenreId($filter, $genreMap);
            if ($genreId) {
                $params['with_genres'] = $genreId;
            }
        }

        if ($isRating) {
            $params['sort_by'] = 'vote_average.desc';
            $params['vote_count.gte'] = 100;
        }

        if ($isRecent) {
            $params['sort_by'] = $type === 'tv' ? 'first_air_date.desc' : 'release_date.desc';
        }

        $payload = tmdbRequest(
            $endpoint,
            $accessToken,
            $apiKey,
            $params
        );

        $results = $payload['results'] ?? [];
        if (!$results) {
            break;
        }

        $collected = array_merge($collected, $results);
        $page++;
    }

    return array_slice($collected, 0, $limit);
}

/**
 * Build a map of genreID => genreName.
 */
function fetchGenreMap(?string $accessToken, ?string $apiKey, string $type): array
{
    $endpoint = $type === 'tv' ? '/genre/tv/list' : '/genre/movie/list';
    $payload = tmdbRequest($endpoint, $accessToken, $apiKey, ['language' => 'en-US']);

    $genres = $payload['genres'] ?? [];
    $map = [];

    foreach ($genres as $genre) {
        if (isset($genre['id'], $genre['name'])) {
            $map[(int) $genre['id']] = (string) $genre['name'];
        }
    }

    return $map;
}

/**
 * Normalize TMDB item shape (movie or tv) to the UI contract.
 */
function normalizeTmdbItem(array $item, array $genreMap, string $mediaType): array
{
    $isTv = $mediaType === 'tv';
    $releaseYear = null;
    $dateField = $isTv ? ($item['first_air_date'] ?? null) : ($item['release_date'] ?? null);
    if (!empty($dateField)) {
        $releaseYear = (int) date('Y', strtotime((string) $dateField));
    }

    $rating = isset($item['vote_average']) ? round((float) $item['vote_average'], 1) : null;
    $genres = [];
    $tmdbId = isset($item['id']) ? (int) $item['id'] : null;

    foreach ($item['genre_ids'] ?? [] as $genreId) {
        if (isset($genreMap[$genreId])) {
            $genres[] = $genreMap[$genreId];
        }
    }

    $poster = buildImageUrl($item['poster_path'] ?? null, POSTER_SIZE);
    $backdrop = buildImageUrl($item['backdrop_path'] ?? null, BACKDROP_SIZE) ?? $poster;

    return [
        'id' => $tmdbId ? 'tmdb-' . $tmdbId : 'tmdb-' . uniqid(),
        'tmdbId' => $tmdbId,
        'mediaType' => $mediaType,
        'title' => $isTv
            ? ($item['name'] ?? $item['original_name'] ?? 'Untitled')
            : ($item['title'] ?? $item['original_title'] ?? 'Untitled'),
        'tagline' => $item['overview'] ?? '',
        'description' => $item['overview'] ?? '',
        'year' => $releaseYear,
        'rating' => $rating,
        'popularity' => isset($item['popularity']) ? (float) $item['popularity'] : null,
        'runtime' => null,
        'certificate' => $isTv ? 'TV-14' : (!empty($item['adult']) ? 'R' : 'PG-13'),
        'genres' => $genres,
        'poster' => $poster,
        'backdrop' => $backdrop,
        'trailer' => $tmdbId
            ? ($isTv ? 'https://vidsrc.lol/embed/tv/' . $tmdbId . '/1/1' : 'https://vidsrc.lol/embed/movie/' . $tmdbId)
            : null,
        'featured' => $rating !== null && $rating >= 7.5,
        'isNew' => $releaseYear !== null && $releaseYear >= ((int) date('Y') - 2),
        'comingSoon' => false,
    ];
}

/**
 * Build a full TMDB image URL for the given size.
 */
function buildImageUrl(?string $path, string $size): ?string
{
    if (!$path) {
        return null;
    }

    return "https://image.tmdb.org/t/p/{$size}{$path}";
}

/**
 * Normalize incoming type parameter to one of: all, movie, tv.
 */
function normalizeType(string $type): string
{
    $normalized = strtolower(trim($type));
    if (in_array($normalized, ['movie', 'movies'], true)) {
        return 'movie';
    }
    if (in_array($normalized, ['tv', 'tv-series', 'series', 'show'], true)) {
        return 'tv';
    }

    return 'all';
}

/**
 * Normalize filter param.
 */
function normalizeFilter(string $filter): string
{
    $normalized = strtolower(trim($filter));
    return $normalized ?: 'popular';
}

/**
 * Normalize platform param.
 */
function normalizePlatform(string $platform): string
{
    $normalized = strtolower(trim($platform));
    return $normalized ?: 'all';
}

/**
 * Assign deterministic platform tags to titles.
 */
function assignPlatforms(array $items): array
{
    $platforms = [
        'netflix',
        'prime',
        'max',
        'disney',
        'hulu',
        'appletv',
        'paramount',
    ];

    foreach ($items as &$item) {
        if (!isset($item['platform'])) {
            $base = $item['tmdbId'] ?? $item['id'] ?? 0;
            $numeric = is_numeric($base) ? (int) $base : strlen((string) $base);
            $idx = abs($numeric) % count($platforms);
            $item['platform'] = $platforms[$idx];
        }
    }

    return $items;
}

/**
 * Apply filtering and sorting server-side so paging matches the query.
 */
function applyFilters(array $items, string $filter, string $platform, string $search): array
{
    $filtered = array_values(array_filter($items, function (array $item) use ($platform, $search, $filter): bool {
        if ($platform !== 'all' && strtolower((string) ($item['platform'] ?? '')) !== $platform) {
            return false;
        }

        if ($search !== '') {
            $haystack = strtolower(
                ($item['title'] ?? '') . ' ' . ($item['description'] ?? '') . ' ' . implode(' ', $item['genres'] ?? [])
            );
            if (strpos($haystack, strtolower($search)) === false) {
                return false;
            }
        }

        if (isGenreFilter($filter)) {
            $needle = strtolower($filter);
            $genres = array_map('strtolower', $item['genres'] ?? []);
            $match = array_filter($genres, fn(string $g): bool => genreMatches($g, $needle));
            return !empty($match);
        }

        if ($filter === 'recent') {
            return true; // handled in sort
        }

        if ($filter === 'rating' || $filter === 'popular' || $filter === 'top') {
            return true;
        }

        return true;
    }));

    // Sorting
    if ($filter === 'rating' || $filter === 'top') {
        usort($filtered, fn($a, $b) => ($b['rating'] ?? 0) <=> ($a['rating'] ?? 0));
    } elseif ($filter === 'recent') {
        usort($filtered, fn($a, $b) => ($b['year'] ?? 0) <=> ($a['year'] ?? 0));
    } elseif ($filter === 'popular') {
        usort($filtered, fn($a, $b) => ($b['popularity'] ?? 0) <=> ($a['popularity'] ?? 0));
    } else {
        // genre sorts by popularity as fallback
        usort($filtered, fn($a, $b) => ($b['popularity'] ?? 0) <=> ($a['popularity'] ?? 0));
    }

    return $filtered;
}

function isGenreFilter(string $filter): bool
{
    $genres = [
        'action', 'adventure', 'animation', 'comedy', 'crime', 'documentary', 'drama',
        'family', 'fantasy', 'history', 'horror', 'music', 'mystery', 'romance', 'science fiction',
        'tv movie', 'thriller', 'war', 'western',
    ];
    return in_array(strtolower($filter), $genres, true);
}

function genreMatches(string $genre, string $needle): bool
{
    $g = strtolower($genre);
    if ($g === $needle) return true;
    if (strpos($g, $needle) !== false) return true;
    if ($g === 'action & adventure' || $g === 'action/adventure') {
        return in_array($needle, ['action', 'adventure'], true);
    }
    return false;
}

/**
 * Map a genre slug to a TMDB genre ID using the loaded map.
 */
function tmdbGenreId(string $slug, array $genreMap): ?int
{
    $needle = strtolower(trim($slug));
    foreach ($genreMap as $id => $name) {
        if (genreMatches($name, $needle)) {
            return (int) $id;
        }
    }
    return null;
}

/**
 * Execute a TMDB API request and return the decoded JSON.
 */
function tmdbRequest(string $endpoint, ?string $accessToken, ?string $apiKey, array $params = []): array
{
    $url = TMDB_BASE . $endpoint;

    if (!$accessToken && $apiKey) {
        $params['api_key'] = $apiKey;
    }

    ksort($params);

    $cacheTtl = isGenreEndpoint($endpoint) ? 86400 : 600;
    $cacheDir = __DIR__ . '/.cache/tmdb';
    $cacheKey = buildTmdbCacheKey($endpoint, $params);
    $cached = readTmdbCache($cacheDir, $cacheKey, $cacheTtl);
    if ($cached !== null) {
        return $cached;
    }

    if ($params) {
        $url .= '?' . http_build_query($params);
    }

    $headers = ['Accept: application/json'];
    if ($accessToken) {
        $headers[] = 'Authorization: Bearer ' . $accessToken;
    }

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_TIMEOUT => 15,
    ]);

    $response = curl_exec($ch);
    if ($response === false) {
        $error = curl_error($ch);
        curl_close($ch);
        throw new RuntimeException('TMDB request failed: ' . $error);
    }

    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($status < 200 || $status >= 300) {
        throw new RuntimeException("TMDB responded with status {$status}");
    }

    $decoded = json_decode($response, true);
    if (json_last_error() !== JSON_ERROR_NONE) {
        throw new RuntimeException('Unable to parse TMDB response: ' . json_last_error_msg());
    }

    writeTmdbCache($cacheDir, $cacheKey, $response);

    return $decoded;
}

/**
 * Emit a JSON error and exit.
 */
function respondError(int $code, string $message): void
{
    http_response_code($code);
    echo json_encode(['error' => $message], JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
    exit;
}

/**
 * Determine if endpoint is a genre list (longer TTL).
 */
function isGenreEndpoint(string $endpoint): bool
{
    return strpos($endpoint, '/genre/') !== false;
}

/**
 * Build stable cache key for TMDB requests.
 */
function buildTmdbCacheKey(string $endpoint, array $params): string
{
    ksort($params);
    return sha1($endpoint . '?' . http_build_query($params));
}

/**
 * Read cached TMDB response if not expired.
 */
function readTmdbCache(string $dir, string $key, int $ttl): ?array
{
    $path = $dir . '/' . $key . '.json';
    if (!is_file($path)) {
        return null;
    }
    $age = time() - filemtime($path);
    if ($age > $ttl) {
        @unlink($path);
        return null;
    }
    $raw = file_get_contents($path);
    if ($raw === false) {
        return null;
    }
    $decoded = json_decode($raw, true);
    return json_last_error() === JSON_ERROR_NONE ? $decoded : null;
}

/**
 * Write TMDB response to cache (best effort).
 */
function writeTmdbCache(string $dir, string $key, string $payload): void
{
    if (!is_dir($dir)) {
        @mkdir($dir, 0777, true);
    }
    $path = $dir . '/' . $key . '.json';
    @file_put_contents($path, $payload);
    purgeTmdbCache($dir);
}

/**
 * Opportunistically purge cache entries older than 48 hours.
 */
function purgeTmdbCache(string $dir): void
{
    if (!is_dir($dir)) {
        return;
    }
    $now = time();
    $files = @scandir($dir);
    if (!$files) {
        return;
    }
    foreach ($files as $file) {
        if ($file === '.' || $file === '..') {
            continue;
        }
        $path = $dir . '/' . $file;
        if (!is_file($path)) {
            continue;
        }
        $age = $now - filemtime($path);
        if ($age > 172800) { // 48 hours
            @unlink($path);
        }
    }
}
