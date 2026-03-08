<?php
declare(strict_types=1);

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, OPTIONS');
header('Content-Type: application/json; charset=utf-8');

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

$query = isset($_GET['q']) ? trim((string) $_GET['q']) : '';
if ($query === '') {
    respondError(400, 'Missing required q parameter.');
}

$limit = isset($_GET['limit']) ? max(1, min((int) $_GET['limit'], 40)) : 20;

try {
    $movieGenreMap = fetchGenreMap($accessToken, $apiKey, 'movie');
    $tvGenreMap = fetchGenreMap($accessToken, $apiKey, 'tv');

    $results = searchMulti($query, $limit, $accessToken, $apiKey);

    $normalized = [];
    foreach ($results as $item) {
        $mediaType = strtolower((string) ($item['media_type'] ?? ''));
        if (!in_array($mediaType, ['movie', 'tv'], true)) {
            continue;
        }

        $normalized[] = normalizeSearchItem(
            $item,
            $mediaType === 'tv' ? $tvGenreMap : $movieGenreMap,
            $mediaType
        );
    }

    echo json_encode(
        [
          'meta' => [
            'source' => 'tmdb',
            'query' => $query,
            'returned' => count($normalized),
          ],
          'data' => $normalized,
        ],
        JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT
    );
} catch (RuntimeException $e) {
    respondError(500, $e->getMessage());
}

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

    if (array_keys($data) === range(0, count($data) - 1)) {
        $data = $data[0] ?? [];
    }

    return is_array($data) ? $data : [];
}

function searchMulti(string $query, int $limit, ?string $accessToken, ?string $apiKey): array
{
    $collected = [];
    $page = 1;

    while (count($collected) < $limit && $page <= 3) {
        $payload = tmdbRequest(
            '/search/multi',
            $accessToken,
            $apiKey,
            [
                'query' => $query,
                'language' => 'en-US',
                'page' => $page,
                'include_adult' => 'false',
            ]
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

function normalizeSearchItem(array $item, array $genreMap, string $mediaType): array
{
    $isTv = $mediaType === 'tv';
    $tmdbId = isset($item['id']) ? (int) $item['id'] : null;

    $releaseDate = $isTv ? ($item['first_air_date'] ?? null) : ($item['release_date'] ?? null);
    $releaseYear = $releaseDate ? (int) date('Y', strtotime((string) $releaseDate)) : null;
    $rating = isset($item['vote_average']) ? round((float) $item['vote_average'], 1) : null;

    $genres = [];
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
    ];
}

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

function buildImageUrl(?string $path, string $size): ?string
{
    if (!$path) {
        return null;
    }

    return "https://image.tmdb.org/t/p/{$size}{$path}";
}

function tmdbRequest(string $endpoint, ?string $accessToken, ?string $apiKey, array $params = []): array
{
    $url = TMDB_BASE . $endpoint;

    if (!$accessToken && $apiKey) {
        $params['api_key'] = $apiKey;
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

    return $decoded;
}

function respondError(int $code, string $message): void
{
    http_response_code($code);
    echo json_encode(['error' => $message], JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
    exit;
}
