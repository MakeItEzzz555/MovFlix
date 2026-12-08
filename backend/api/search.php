<?php
declare(strict_types=1);

/**
 * Multi search (movies + TV) used by the home page search box.
 *
 * GET params: q (required), limit 1..40 (default 20)
 */

require __DIR__ . '/../lib/tmdb.php';

api_bootstrap();

$query = query_string('q');
if ($query === '') {
    respond_error(400, 'Missing required q parameter.');
}
if (mb_strlen($query) > 100) {
    $query = mb_substr($query, 0, 100);
}
$limit = query_int('limit', 20, 1, 40);

try {
    $payload = cache_remember('responses', 'search:' . json_encode([mb_strtolower($query), $limit]), 3600, function () use ($query, $limit): array {
        $pages = (int) ceil($limit / TMDB_PAGE_SIZE);
        $requests = [];
        for ($page = 1; $page <= $pages; $page++) {
            $requests[$page] = ['/search/multi', [
                'query' => $query,
                'language' => 'en-US',
                'page' => $page,
                'include_adult' => 'false',
            ]];
        }
        $responses = array_intersect_key(tmdb_warm_genres(['movie', 'tv'], $requests), $requests);
        if (count(array_filter($responses)) === 0) {
            throw new RuntimeException('Search failed.');
        }

        $normalized = [];
        foreach ($responses as $response) {
            foreach ($response['results'] ?? [] as $item) {
                $mediaType = strtolower((string) ($item['media_type'] ?? ''));
                if (!in_array($mediaType, ['movie', 'tv'], true) || empty($item['id'])) {
                    continue; // skip people
                }
                $normalized[] = normalize_list_item($item, $mediaType);
            }
        }
        $normalized = array_slice($normalized, 0, $limit);

        return [
            'meta' => [
                'source' => 'tmdb',
                'query' => $query,
                'returned' => count($normalized),
            ],
            'data' => $normalized,
        ];
    });
} catch (RuntimeException $e) {
    respond_error(502, 'Search is unavailable right now.');
}

respond_json($payload, 600, 3600);
