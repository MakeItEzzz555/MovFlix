<?php
declare(strict_types=1);

/**
 * List endpoint used by the home page rails and the browse pages.
 *
 * GET params:
 *   type      all | movie | tv            (default all)
 *   filter    popular | rating | top | recent | <genre slug>   (default popular)
 *   platform  all | a key of PLATFORM_PROVIDERS (netflix, prime, max, disney, hulu, appletv,
 *             paramount, peacock, crunchyroll, starz, amc)
 *   q         optional search text
 *   pageSize  1..48 (default 24)
 *   cursor    offset into the result list (default 0)
 *
 * Paging maps straight onto TMDB pages (20 items each), so a request only fetches the
 * TMDB pages it needs, in parallel, and keeps TMDB's own ordering. That keeps pages stable
 * while scrolling (no duplicates or gaps).
 */

require __DIR__ . '/../lib/tmdb.php';

api_bootstrap();

const MAX_MIXED_CURSOR = 400; // type=all merges two feeds, so cap how deep it pages
const PROVIDER_SEARCH_PAGES = 2; // search pages per type scanned when a provider filter is active

$pageSize = query_int('pageSize', 24, 1, 48);
$cursor = query_int('cursor', 0, 0, TMDB_MAX_PAGE * TMDB_PAGE_SIZE);
$filter = strtolower(query_string('filter', 'popular')) ?: 'popular';
$platform = strtolower(query_string('platform', 'all')) ?: 'all';
$search = query_string('q');
$type = normalize_type(query_string('type', 'all'));

if ($platform !== 'all' && !isset(PLATFORM_PROVIDERS[$platform])) {
    $platform = 'all';
}
if ($filter === 'top') {
    $filter = 'rating';
}
if (!in_array($filter, ['popular', 'rating', 'recent'], true) && !is_genre_filter($filter)) {
    $filter = 'popular';
}
if ($type === 'all') {
    $cursor = min($cursor, MAX_MIXED_CURSOR);
}

$responseKey = json_encode([$type, $filter, $platform, mb_strtolower($search), $pageSize, $cursor]);

try {
    $payload = cache_remember('responses', 'movies:' . $responseKey, 900, function () use ($type, $filter, $platform, $search, $pageSize, $cursor): array {
        return build_list($type, $filter, $platform, $search, $pageSize, $cursor);
    });
} catch (RuntimeException $e) {
    respond_error(502, 'Unable to reach the movie database right now.');
}

respond_json($payload, 300, 1800);

/* ------------------------------------------------------------------ */

function build_list(string $type, string $filter, string $platform, string $search, int $pageSize, int $cursor): array
{
    if ($search !== '' && $platform !== 'all') {
        return build_provider_search($type, $filter, $platform, $search, $pageSize, $cursor);
    }

    $mediaTypes = $type === 'all' ? ['movie', 'tv'] : [$type];
    $end = $cursor + $pageSize;
    // A single feed only needs the pages covering [cursor, end). A merged feed needs the prefix of both.
    $firstPage = $type === 'all' ? 1 : intdiv($cursor, TMDB_PAGE_SIZE) + 1;
    $lastPage = min(TMDB_MAX_PAGE, (int) ceil($end / TMDB_PAGE_SIZE));

    if (is_genre_filter($filter)) {
        tmdb_warm_genres($mediaTypes); // genre ids are needed to build genre queries
    }
    $requests = [];
    foreach ($mediaTypes as $mediaType) {
        $base = build_tmdb_query($mediaType, $filter, $platform, $search);
        if ($base === null) {
            continue; // e.g. a genre that doesn't exist for TV
        }
        for ($page = $firstPage; $page <= $lastPage; $page++) {
            $requests["{$mediaType}:{$page}"] = [$base[0], $base[1] + ['page' => $page]];
        }
    }

    // Genre lists ride along in the same parallel batch as the pages.
    $responses = tmdb_warm_genres($mediaTypes, $requests);
    if ($requests && count(array_filter(array_intersect_key($responses, $requests))) === 0) {
        throw new RuntimeException('All TMDB requests failed.');
    }

    $feeds = [];
    $totals = [];
    foreach ($mediaTypes as $mediaType) {
        $feeds[$mediaType] = [];
        $totals[$mediaType] = 0;
        for ($page = $firstPage; $page <= $lastPage; $page++) {
            $response = $responses["{$mediaType}:{$page}"] ?? null;
            if (!$response) {
                break; // keep the feed contiguous
            }
            $totals[$mediaType] = min((int) ($response['total_results'] ?? 0), TMDB_MAX_PAGE * TMDB_PAGE_SIZE);
            foreach ($response['results'] ?? [] as $item) {
                if (!is_array($item) || empty($item['id'])) {
                    continue;
                }
                if ($search !== '' && is_genre_filter($filter) && !item_has_genre($item, $filter, $mediaType)) {
                    continue; // TMDB search can't filter by genre itself
                }
                $feeds[$mediaType][] = normalize_list_item($item, $mediaType, $platform === 'all' ? null : $platform);
            }
            if (empty($response['results']) || $page >= (int) ($response['total_pages'] ?? 0)) {
                break;
            }
        }
    }

    if ($type === 'all') {
        $merged = merge_feeds($feeds['movie'] ?? [], $feeds['tv'] ?? [], $filter);
        $total = array_sum($totals);
        $pageItems = array_slice($merged, $cursor, $pageSize);
        $limit = min($total, MAX_MIXED_CURSOR + $pageSize);
    } else {
        $offset = $cursor - ($firstPage - 1) * TMDB_PAGE_SIZE;
        $pageItems = array_slice($feeds[$type] ?? [], $offset, $pageSize);
        $total = $totals[$type] ?? 0;
        $limit = $total;
    }

    // With a local genre filter on search results the TMDB total is only an upper bound.
    $nextCursor = ($end < $limit && count($pageItems) > 0) ? $end : null;

    return [
        'meta' => [
            'source' => 'tmdb',
            'total' => $total,
            'returned' => count($pageItems),
            'type' => $type,
            'filter' => $filter,
            'platform' => $platform,
            'nextCursor' => $nextCursor,
            'hasMore' => $nextCursor !== null,
            'updated' => date(DATE_ATOM),
        ],
        'data' => $pageItems,
    ];
}

/**
 * Build the TMDB endpoint + params for one media type, or null if the filter can't match it.
 *
 * @return array{0: string, 1: array}|null
 */
function build_tmdb_query(string $mediaType, string $filter, string $platform, string $search): ?array
{
    $params = ['language' => 'en-US', 'include_adult' => 'false'];

    if ($search !== '') {
        // Search can't combine with sort; a provider filter on search goes through build_provider_search().
        return ['/search/' . $mediaType, $params + ['query' => $search]];
    }

    $today = date('Y-m-d');
    $dateField = $mediaType === 'tv' ? 'first_air_date' : 'primary_release_date';

    switch ($filter) {
        case 'rating':
            $params['sort_by'] = 'vote_average.desc';
            $params['vote_count.gte'] = 300;
            break;
        case 'recent':
            $params['sort_by'] = $dateField . '.desc';
            $params[$dateField . '.lte'] = $today; // no unreleased titles
            $params['vote_count.gte'] = 10;     // skip empty placeholder entries
            break;
        default:
            $params['sort_by'] = 'popularity.desc';
    }

    if (is_genre_filter($filter)) {
        $ids = tmdb_genre_ids($filter, $mediaType);
        if (!$ids) {
            return null;
        }
        $params['with_genres'] = implode('|', $ids);
    }

    if ($platform !== 'all') {
        $params['with_watch_providers'] = PLATFORM_PROVIDERS[$platform];
        $params['watch_region'] = getenv('MOVFLIX_WATCH_REGION') ?: 'US';
        $params['with_watch_monetization_types'] = 'flatrate';
    }

    return ['/discover/' . $mediaType, $params];
}

/**
 * Merge two already-sorted feeds by the active sort key. Because both inputs are sorted,
 * a longer prefix never reorders earlier items, so cursor paging stays stable.
 */
function merge_feeds(array $movies, array $shows, string $filter): array
{
    $key = match ($filter) {
        'rating' => fn(array $i) => (float) ($i['rating'] ?? 0),
        'recent' => fn(array $i) => (float) ($i['year'] ?? 0),
        default => fn(array $i) => (float) ($i['popularity'] ?? 0),
    };

    $merged = [];
    $i = $j = 0;
    while ($i < count($movies) || $j < count($shows)) {
        if ($j >= count($shows) || ($i < count($movies) && $key($movies[$i]) >= $key($shows[$j]))) {
            $merged[] = $movies[$i++];
        } else {
            $merged[] = $shows[$j++];
        }
    }
    return $merged;
}

function item_has_genre(array $item, string $filter, string $mediaType): bool
{
    $ids = tmdb_genre_ids($filter, $mediaType);
    return (bool) array_intersect($ids, array_map('intval', $item['genre_ids'] ?? []));
}

function normalize_type(string $type): string
{
    $type = strtolower($type);
    if (in_array($type, ['movie', 'movies'], true)) {
        return 'movie';
    }
    if (in_array($type, ['tv', 'tv-series', 'series', 'show'], true)) {
        return 'tv';
    }
    return 'all';
}

/**
 * Search limited to one provider. TMDB's search endpoint can't filter by watch provider, so
 * this takes the first PROVIDER_SEARCH_PAGES pages of search results per media type, looks up
 * each result's providers (/{type}/{id}/watch/providers, cached 12h, fetched in parallel) and
 * keeps the titles streaming on the selected provider in the watch region.
 */
function build_provider_search(string $type, string $filter, string $platform, string $search, int $pageSize, int $cursor): array
{
    $mediaTypes = $type === 'all' ? ['movie', 'tv'] : [$type];
    $region = getenv('MOVFLIX_WATCH_REGION') ?: 'US';
    $providerIds = array_map('intval', explode('|', PLATFORM_PROVIDERS[$platform]));

    if (is_genre_filter($filter)) {
        tmdb_warm_genres($mediaTypes);
    }
    $requests = [];
    foreach ($mediaTypes as $mediaType) {
        for ($page = 1; $page <= PROVIDER_SEARCH_PAGES; $page++) {
            $requests["{$mediaType}:{$page}"] = ['/search/' . $mediaType, [
                'language' => 'en-US',
                'include_adult' => 'false',
                'query' => $search,
                'page' => $page,
            ]];
        }
    }
    $responses = tmdb_warm_genres($mediaTypes, $requests);
    if (count(array_filter(array_intersect_key($responses, $requests))) === 0) {
        throw new RuntimeException('All TMDB requests failed.');
    }

    // Candidates in TMDB's relevance order, de-duplicated per type.
    $candidates = [];
    $providerRequests = [];
    foreach ($mediaTypes as $mediaType) {
        $candidates[$mediaType] = [];
        for ($page = 1; $page <= PROVIDER_SEARCH_PAGES; $page++) {
            $response = $responses["{$mediaType}:{$page}"] ?? null;
            foreach ($response['results'] ?? [] as $item) {
                if (!is_array($item) || empty($item['id']) || isset($candidates[$mediaType][$item['id']])) {
                    continue;
                }
                if (is_genre_filter($filter) && !item_has_genre($item, $filter, $mediaType)) {
                    continue;
                }
                $candidates[$mediaType][$item['id']] = $item;
                $providerRequests["{$mediaType}:{$item['id']}"] = ["/{$mediaType}/{$item['id']}/watch/providers", []];
            }
            if (!$response || $page >= (int) ($response['total_pages'] ?? 0)) {
                break;
            }
        }
    }

    $availability = $providerRequests ? tmdb_get_many($providerRequests) : [];

    $feeds = [];
    foreach ($mediaTypes as $mediaType) {
        $feeds[$mediaType] = [];
        foreach ($candidates[$mediaType] as $id => $item) {
            $offers = $availability["{$mediaType}:{$id}"]['results'][$region]['flatrate'] ?? [];
            $onPlatform = false;
            foreach ($offers as $offer) {
                if (in_array((int) ($offer['provider_id'] ?? 0), $providerIds, true)) {
                    $onPlatform = true;
                    break;
                }
            }
            if ($onPlatform) {
                $feeds[$mediaType][] = normalize_list_item($item, $mediaType, $platform);
            }
        }
    }

    $all = $type === 'all'
        ? merge_feeds($feeds['movie'] ?? [], $feeds['tv'] ?? [], $filter)
        : ($feeds[$type] ?? []);
    $pageItems = array_slice($all, $cursor, $pageSize);
    $end = $cursor + $pageSize;
    $nextCursor = $end < count($all) ? $end : null;

    return [
        'meta' => [
            'source' => 'tmdb',
            'total' => count($all),
            'returned' => count($pageItems),
            'type' => $type,
            'filter' => $filter,
            'platform' => $platform,
            'searchScope' => 'provider',
            'nextCursor' => $nextCursor,
            'hasMore' => $nextCursor !== null,
            'updated' => date(DATE_ATOM),
        ],
        'data' => $pageItems,
    ];
}
