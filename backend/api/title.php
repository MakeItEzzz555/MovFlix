<?php
declare(strict_types=1);

/**
 * Title detail used by the overlay (after a card is clicked).
 *
 * GET params:
 *   id    TMDB id (required)
 *   type  movie | tv (default movie)
 *   lite  1 = only the fields the hero banner needs (title, logo, images); skips episodes
 *
 * The TMDB detail call is shared between lite and full mode, so a hero logo lookup also
 * warms the cache for the overlay. TV seasons are fetched in parallel and cached per season.
 */

require __DIR__ . '/../lib/tmdb.php';

api_bootstrap();

const MAX_SEASONS = 30;

$tmdbId = query_int('id', 0, 0, PHP_INT_MAX);
$mediaType = strtolower(query_string('type', 'movie')) === 'tv' ? 'tv' : 'movie';
$lite = query_string('lite') === '1';

if ($tmdbId <= 0) {
    respond_error(400, 'Missing required id parameter (TMDB ID).');
}

try {
    $cacheKey = 'title:' . json_encode([$mediaType, $tmdbId, $lite]);
    $payload = cache_remember('responses', $cacheKey, $lite ? 6 * 3600 : 3 * 3600, function () use ($tmdbId, $mediaType, $lite): array {
        $detail = tmdb_get("/{$mediaType}/{$tmdbId}", [
            'append_to_response' => 'credits,recommendations,videos,images',
            'language' => 'en-US',
            'include_image_language' => 'en,null',
        ]);

        $data = $lite
            ? normalize_lite($detail, $mediaType, $tmdbId)
            : normalize_detail($detail, $mediaType === 'tv' ? fetch_all_episodes($tmdbId, $detail) : [], $mediaType, $tmdbId);

        return [
            'meta' => [
                'source' => 'tmdb',
                'mediaType' => $mediaType,
                'id' => $tmdbId,
                'lite' => $lite,
                'updated' => date(DATE_ATOM),
            ],
            'data' => $data,
        ];
    });
} catch (RuntimeException $e) {
    respond_error(502, 'Unable to load this title right now.');
}

respond_json($payload, 3600, 86400);

/* ------------------------------------------------------------------ */

/**
 * Fetch every regular season (specials skipped) in parallel.
 */
function fetch_all_episodes(int $id, array $detail): array
{
    $numbers = [];
    foreach ($detail['seasons'] ?? [] as $season) {
        $num = (int) ($season['season_number'] ?? 0);
        if ($num >= 1) {
            $numbers[$num] = true;
        }
    }
    $numbers = array_keys($numbers);
    sort($numbers, SORT_NUMERIC);
    $numbers = array_slice($numbers, 0, MAX_SEASONS);
    if (!$numbers) {
        return [];
    }

    $requests = [];
    foreach ($numbers as $num) {
        $requests[$num] = ["/tv/{$id}/season/{$num}", ['language' => 'en-US']];
    }

    $episodes = [];
    foreach (tmdb_get_many($requests) as $season) {
        foreach ($season['episodes'] ?? [] as $episode) {
            $episodes[] = $episode;
        }
    }
    return $episodes;
}

function detail_title(array $detail, string $mediaType): string
{
    return $mediaType === 'tv'
        ? ($detail['name'] ?? $detail['original_name'] ?? 'Untitled')
        : ($detail['title'] ?? $detail['original_title'] ?? 'Untitled');
}

function detail_logo(array $detail): ?string
{
    $fallback = null;
    foreach ($detail['images']['logos'] ?? [] as $img) {
        if (empty($img['file_path'])) {
            continue;
        }
        if (($img['iso_639_1'] ?? null) === 'en') {
            return tmdb_image($img['file_path'], LOGO_SIZE);
        }
        $fallback ??= tmdb_image($img['file_path'], LOGO_SIZE);
    }
    return $fallback;
}

function normalize_lite(array $detail, string $mediaType, int $tmdbId): array
{
    $poster = tmdb_image($detail['poster_path'] ?? null, POSTER_SIZE);
    return [
        'tmdbId' => $tmdbId,
        'mediaType' => $mediaType,
        'title' => detail_title($detail, $mediaType),
        'logo' => detail_logo($detail),
        'poster' => $poster,
        'backdrop' => tmdb_image($detail['backdrop_path'] ?? null, BACKDROP_SIZE) ?? $poster,
    ];
}

function normalize_detail(array $detail, array $episodes, string $mediaType, int $tmdbId): array
{
    $year = tmdb_year($mediaType === 'tv' ? ($detail['first_air_date'] ?? null) : ($detail['release_date'] ?? null));
    $rating = isset($detail['vote_average']) ? round((float) $detail['vote_average'], 1) : null;

    $genres = [];
    foreach ($detail['genres'] ?? [] as $genre) {
        if (isset($genre['name'])) {
            $genres[] = (string) $genre['name'];
        }
    }

    $poster = tmdb_image($detail['poster_path'] ?? null, POSTER_SIZE);

    $cast = [];
    foreach (array_slice($detail['credits']['cast'] ?? [], 0, 12) as $member) {
        if (!isset($member['name'])) {
            continue;
        }
        $cast[] = [
            'name' => $member['name'],
            'character' => $member['character'] ?? '',
            'photo' => tmdb_image($member['profile_path'] ?? null, PROFILE_SIZE),
        ];
    }

    $recommendations = [];
    foreach (array_slice($detail['recommendations']['results'] ?? [], 0, 10) as $rec) {
        if (empty($rec['id'])) {
            continue;
        }
        $recommendations[] = [
            'tmdbId' => (int) $rec['id'],
            'mediaType' => $rec['media_type'] ?? $mediaType,
            'title' => $rec['title'] ?? $rec['name'] ?? $rec['original_name'] ?? $rec['original_title'] ?? 'Untitled',
            'poster' => tmdb_image($rec['poster_path'] ?? null, POSTER_SIZE),
            'rating' => isset($rec['vote_average']) ? round((float) $rec['vote_average'], 1) : null,
        ];
    }

    $episodeList = [];
    foreach ($episodes as $episode) {
        $episodeList[] = [
            'episodeNumber' => $episode['episode_number'] ?? null,
            'seasonNumber' => $episode['season_number'] ?? null,
            'title' => $episode['name'] ?? '',
            'overview' => $episode['overview'] ?? '',
            // Episode thumbnails render small; w300 is ~5x lighter than w1280.
            'still' => tmdb_image($episode['still_path'] ?? null, 'w300'),
            'runtime' => $episode['runtime'] ?? null,
        ];
    }

    $runtime = $mediaType === 'movie'
        ? (isset($detail['runtime']) ? (int) $detail['runtime'] : null)
        : (!empty($detail['episode_run_time'][0]) ? (int) $detail['episode_run_time'][0] : null);

    // Only YouTube videos are playable in the overlay; keep just the fields the UI reads.
    $videos = [];
    foreach ($detail['videos']['results'] ?? [] as $video) {
        if (strtolower((string) ($video['site'] ?? '')) !== 'youtube' || empty($video['key'])) {
            continue;
        }
        $videos[] = [
            'key' => $video['key'],
            'site' => 'YouTube',
            'type' => $video['type'] ?? '',
            'name' => $video['name'] ?? '',
            'official' => (bool) ($video['official'] ?? false),
            'published_at' => $video['published_at'] ?? null,
        ];
    }
    $trailer = build_trailer_embed($videos);

    return [
        'tmdbId' => $tmdbId,
        'mediaType' => $mediaType,
        'title' => detail_title($detail, $mediaType),
        'description' => $detail['overview'] ?? '',
        'year' => $year,
        'rating' => $rating,
        'runtime' => $runtime,
        'genres' => $genres,
        'poster' => $poster,
        'backdrop' => tmdb_image($detail['backdrop_path'] ?? null, BACKDROP_SIZE) ?? $poster,
        'streamUrl' => $mediaType === 'tv'
            ? "https://vidsrc.lol/embed/tv/{$tmdbId}/1/1"
            : "https://vidsrc.lol/embed/movie/{$tmdbId}",
        'trailerEmbed' => $trailer['embed'] ?? null,
        'trailerThumb' => $trailer['thumb'] ?? null,
        'trailerKey' => $trailer['key'] ?? null,
        'logo' => detail_logo($detail),
        'featured' => $rating !== null && $rating >= 7.5,
        'isNew' => $year !== null && $year >= ((int) date('Y') - 2),
        'cast' => $cast,
        'episodes' => $episodeList,
        'recommendations' => $recommendations,
        'videos' => $videos,
    ];
}

/**
 * Pick the best YouTube video: trailer > teaser > featurette > clip, newest first.
 * The origin param is added on the client, so the cached payload is host-independent.
 */
function build_trailer_embed(array $videos): ?array
{
    if (!$videos) {
        return null;
    }
    $order = ['trailer', 'teaser', 'featurette', 'clip'];
    usort($videos, function (array $a, array $b) use ($order): int {
        $rankA = array_search(strtolower($a['type']), $order, true);
        $rankB = array_search(strtolower($b['type']), $order, true);
        $rankA = $rankA === false ? PHP_INT_MAX : $rankA;
        $rankB = $rankB === false ? PHP_INT_MAX : $rankB;
        if ($rankA !== $rankB) {
            return $rankA <=> $rankB;
        }
        return strcmp((string) $b['published_at'], (string) $a['published_at']);
    });

    $key = $videos[0]['key'];
    return [
        'embed' => 'https://www.youtube.com/embed/' . $key
            . '?autoplay=1&mute=1&controls=0&rel=0&loop=1&playlist=' . $key . '&playsinline=1&enablejsapi=1',
        'thumb' => 'https://img.youtube.com/vi/' . $key . '/maxresdefault.jpg',
        'key' => $key,
    ];
}
