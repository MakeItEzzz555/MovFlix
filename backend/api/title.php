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
const PROFILE_SIZE = 'w185';

$keys = loadApiKeys(__DIR__ . '/apiKeys.json');
$apiKey = $keys['apiKey'] ?? $keys['api-key'] ?? null;
$accessToken = $keys['accessToken'] ?? $keys['access-token'] ?? null;

if (!$accessToken && !$apiKey) {
    respondError(500, 'TMDB credentials missing in api/apiKeys.json');
}

$tmdbId = isset($_GET['id']) ? (int) $_GET['id'] : null;
$mediaType = isset($_GET['type']) && strtolower((string) $_GET['type']) === 'tv' ? 'tv' : 'movie';

if (!$tmdbId) {
    respondError(400, 'Missing required id parameter (TMDB ID).');
}

try {
    $detail = fetchDetails($tmdbId, $mediaType, $accessToken, $apiKey);
    $episodes = $mediaType === 'tv'
        ? fetchAllEpisodes($tmdbId, $detail, $accessToken, $apiKey)
        : [];

    $normalized = normalizeDetail($detail, $episodes, $mediaType, $tmdbId);

    echo json_encode(
        [
            'meta' => [
                'source' => 'tmdb',
                'mediaType' => $mediaType,
                'id' => $tmdbId,
                'updated' => date(DATE_ATOM),
            ],
            'data' => $normalized,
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

    if (array_keys($data) === range(0, count($data) - 1)) {
        $data = $data[0] ?? [];
    }

    return is_array($data) ? $data : [];
}

/**
 * Fetch core detail + recommendations + credits in one shot.
 */
function fetchDetails(int $id, string $type, ?string $accessToken, ?string $apiKey): array
{
    $endpoint = $type === 'tv' ? "/tv/{$id}" : "/movie/{$id}";

    return tmdbRequest(
        $endpoint,
        $accessToken,
        $apiKey,
        [
            'append_to_response' => 'credits,recommendations,videos,images',
            'language' => 'en-US',
            'include_image_language' => 'en,null',
        ]
    );
}

/**
 * Fetch episodes for a given season.
 */
function fetchSeasonEpisodes(int $id, int $season, ?string $accessToken, ?string $apiKey): array
{
    $payload = tmdbRequest(
        "/tv/{$id}/season/{$season}",
        $accessToken,
        $apiKey,
        ['language' => 'en-US']
    );

    return $payload['episodes'] ?? [];
}

/**
 * Fetch episodes for all seasons available in the detail payload.
 * Caps at 25 seasons to prevent runaway calls on mis-tagged data.
 */
function fetchAllEpisodes(int $id, array $detail, ?string $accessToken, ?string $apiKey): array
{
    $episodes = [];
    $seasons = $detail['seasons'] ?? [];
    $seasonNumbers = [];

    foreach ($seasons as $season) {
        if (!isset($season['season_number'])) {
            continue;
        }
        $num = (int) $season['season_number'];
        // skip specials (0) to keep UX clean
        if ($num < 1) {
            continue;
        }
        $seasonNumbers[] = $num;
    }

    $seasonNumbers = array_values(array_unique($seasonNumbers));
    sort($seasonNumbers, SORT_NUMERIC);
    $seasonNumbers = array_slice($seasonNumbers, 0, 25);

    foreach ($seasonNumbers as $seasonNumber) {
        $seasonEpisodes = fetchSeasonEpisodes($id, $seasonNumber, $accessToken, $apiKey);
        foreach ($seasonEpisodes as $episode) {
            $episodes[] = $episode;
        }
    }

    return $episodes;
}

/**
 * Normalize detail + ancillary data.
 */
function normalizeDetail(array $detail, array $episodes, string $mediaType, int $tmdbId): array
{
    $title = $mediaType === 'tv'
        ? ($detail['name'] ?? $detail['original_name'] ?? 'Untitled')
        : ($detail['title'] ?? $detail['original_title'] ?? 'Untitled');

    $releaseDate = $mediaType === 'tv'
        ? ($detail['first_air_date'] ?? null)
        : ($detail['release_date'] ?? null);

    $releaseYear = $releaseDate ? (int) date('Y', strtotime((string) $releaseDate)) : null;
    $rating = isset($detail['vote_average']) ? round((float) $detail['vote_average'], 1) : null;

    $genres = [];
    foreach ($detail['genres'] ?? [] as $genre) {
        if (isset($genre['name'])) {
            $genres[] = (string) $genre['name'];
        }
    }

    $poster = buildImageUrl($detail['poster_path'] ?? null, POSTER_SIZE);
    $backdrop = buildImageUrl($detail['backdrop_path'] ?? null, BACKDROP_SIZE) ?? $poster;

    $cast = [];
    foreach (array_slice($detail['credits']['cast'] ?? [], 0, 12) as $member) {
        if (!isset($member['name'])) {
            continue;
        }
        $cast[] = [
            'name' => $member['name'],
            'character' => $member['character'] ?? '',
            'photo' => buildImageUrl($member['profile_path'] ?? null, PROFILE_SIZE),
        ];
    }

    $recommendations = [];
    foreach (array_slice($detail['recommendations']['results'] ?? [], 0, 10) as $rec) {
        $recId = $rec['id'] ?? null;
        if (!$recId) {
            continue;
        }
        $recTitle = $rec['title'] ?? $rec['name'] ?? $rec['original_name'] ?? $rec['original_title'] ?? 'Untitled';
        $recPoster = buildImageUrl($rec['poster_path'] ?? null, POSTER_SIZE);
        $recType = $rec['media_type'] ?? $mediaType; // fall back to current type
        $recRating = isset($rec['vote_average']) ? round((float) $rec['vote_average'], 1) : null;
        $recommendations[] = [
            'tmdbId' => (int) $recId,
            'mediaType' => $recType,
            'title' => $recTitle,
            'poster' => $recPoster,
            'rating' => $recRating,
        ];
    }

    $episodeList = [];
    foreach ($episodes as $episode) {
        $episodeList[] = [
            'episodeNumber' => $episode['episode_number'] ?? null,
            'seasonNumber' => $episode['season_number'] ?? null,
            'title' => $episode['name'] ?? '',
            'overview' => $episode['overview'] ?? '',
            'still' => buildImageUrl($episode['still_path'] ?? null, BACKDROP_SIZE),
            'runtime' => $episode['runtime'] ?? null,
        ];
    }

    $runtime = null;
    if ($mediaType === 'movie') {
        $runtime = isset($detail['runtime']) ? (int) $detail['runtime'] : null;
    } else {
        $runtime = !empty($detail['episode_run_time'][0]) ? (int) $detail['episode_run_time'][0] : null;
    }

    $trailer = buildTrailerEmbed($detail['videos']['results'] ?? []);

    $logo = null;
    foreach ($detail['images']['logos'] ?? [] as $img) {
        if (!empty($img['file_path'])) {
            $logo = buildImageUrl($img['file_path'], 'w500');
            break;
        }
    }

    $streamUrl = $mediaType === 'tv'
        ? "https://vidsrc.lol/embed/tv/{$tmdbId}/1/1"
        : "https://vidsrc.lol/embed/movie/{$tmdbId}";

    return [
        'tmdbId' => $tmdbId,
        'mediaType' => $mediaType,
        'title' => $title,
        'description' => $detail['overview'] ?? '',
        'year' => $releaseYear,
        'rating' => $rating,
        'runtime' => $runtime,
        'genres' => $genres,
        'poster' => $poster,
        'backdrop' => $backdrop,
        'streamUrl' => $streamUrl,
        'trailerEmbed' => $trailer['embed'] ?? null,
        'trailerThumb' => $trailer['thumb'] ?? null,
        'trailerKey' => $trailer['key'] ?? null,
        'logo' => $logo,
        'featured' => $rating !== null && $rating >= 7.5,
        'isNew' => $releaseYear !== null && $releaseYear >= ((int) date('Y') - 2),
        'cast' => $cast,
        'episodes' => $episodeList,
        'recommendations' => $recommendations,
        'videos' => $detail['videos']['results'] ?? [],
    ];
}

/**
 * Pick the best available YouTube trailer/teaser, favoring trailers then recency.
 */
function buildTrailerEmbed(array $videos): ?array
{
    if (empty($videos)) {
        return null;
    }

    $preferredOrder = ['trailer', 'teaser', 'featurette', 'clip'];

    $candidates = array_values(array_filter($videos, function (array $video): bool {
        return strtolower((string) ($video['site'] ?? '')) === 'youtube' && !empty($video['key']);
    }));

    if (!$candidates) {
        return null;
    }

    usort($candidates, function (array $a, array $b) use ($preferredOrder): int {
        $typeA = array_search(strtolower((string) ($a['type'] ?? '')), $preferredOrder, true);
        $typeB = array_search(strtolower((string) ($b['type'] ?? '')), $preferredOrder, true);
        $typeA = $typeA === false ? PHP_INT_MAX : $typeA;
        $typeB = $typeB === false ? PHP_INT_MAX : $typeB;

        if ($typeA !== $typeB) {
            return $typeA <=> $typeB;
        }

        $dateA = isset($a['published_at']) ? strtotime($a['published_at']) : 0;
        $dateB = isset($b['published_at']) ? strtotime($b['published_at']) : 0;

        return $dateB <=> $dateA; // newer first
    });

    $best = $candidates[0] ?? null;
    if (!$best || empty($best['key'])) {
        return null;
    }

    $key = $best['key'];
    $origin = isset($_SERVER['HTTP_HOST']) ? 'https://' . $_SERVER['HTTP_HOST'] : '';
    $embed = 'https://www.youtube.com/embed/' . $key . '?autoplay=1&mute=1&controls=0&rel=0&showinfo=0&loop=1&playlist=' . $key . '&playsinline=1&modestbranding=1&enablejsapi=1';
    if ($origin) {
        $embed .= '&origin=' . urlencode($origin);
    }
    $thumb = 'https://img.youtube.com/vi/' . $key . '/maxresdefault.jpg';

    return [
        'embed' => $embed,
        'thumb' => $thumb,
        'key' => $key,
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
 * Execute a TMDB API request and return the decoded JSON.
 */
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

/**
 * Emit a JSON error and exit.
 */
function respondError(int $code, string $message): void
{
    http_response_code($code);
    echo json_encode(['error' => $message], JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
    exit;
}
