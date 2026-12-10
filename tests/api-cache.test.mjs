import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogCacheHeaders, NO_STORE_HEADERS } from '../src/lib/api-cache.js';

// Netlify's Next.js adapter otherwise varies only on its internal query keys.
// Model the CDN boundary: a cached response is reusable only for the query
// parameters named by Netlify-Vary (a bare `query` includes all of them).
function cacheKey(url, headers) {
  const parsed = new URL(url, 'https://catalog.example');
  const directives = (headers['Netlify-Vary'] || 'query=__nextDataReq|_rsc').split(',');
  const query = directives.find((value) => value.trim().split('=')[0] === 'query')?.trim();
  const allowed = query === 'query' ? null : new Set(query?.split('=')[1]?.split('|') || []);
  const params = [...parsed.searchParams].filter(([key]) => !allowed || allowed.has(key));
  params.sort(([a], [b]) => a.localeCompare(b));
  return `${parsed.pathname}?${new URLSearchParams(params)}`;
}

test('CDN cache isolates catalog servers, categories, pages, searches and detail views', () => {
  const headers = catalogCacheHeaders();
  for (const urls of [
    ['/api/catalog/categories?model_id=NgeFilm21', '/api/catalog/categories?model_id=DubbIndo', '/api/catalog/categories?model_id=PineDrama'],
    ['/api/catalog/videos?model_id=NgeFilm21&category_id=latest&page=1', '/api/catalog/videos?model_id=DubbIndo&category_id=latest&page=1', '/api/catalog/videos?model_id=NgeFilm21&category_id=live-streaming&page=1', '/api/catalog/videos?model_id=NgeFilm21&category_id=latest&page=2'],
    ['/api/catalog/search?q=one&page=1', '/api/catalog/search?q=two&page=1', '/api/catalog/search?q=one&page=2'],
    ['/api/catalog/detail?model_id=PineDrama&id=one', '/api/catalog/detail?model_id=PineDrama&id=two', '/api/catalog/detail?model_id=PineDrama&id=one&view=audio', '/api/catalog/detail?model_id=DubbIndo&id=one'],
  ]) {
    const cache = new Map();
    for (const url of urls) {
      const key = cacheKey(url, headers);
      const received = cache.get(key) || url;
      cache.set(key, received);
      assert.equal(received, url, 'a different catalog request must not reuse the previous response');
    }
  }
  assert.equal(cacheKey('/api/catalog/videos?model_id=NgeFilm21&page=2', headers),
    cacheKey('/api/catalog/videos?page=2&model_id=NgeFilm21', headers));
});

test('success and error responses keep the same CDN query variation', () => {
  assert.ok(catalogCacheHeaders()['Netlify-Vary']);
  assert.equal(NO_STORE_HEADERS['Netlify-Vary'], catalogCacheHeaders()['Netlify-Vary']);
  assert.equal(NO_STORE_HEADERS['Cache-Control'], 'no-store');
  assert.match(catalogCacheHeaders({ sMaxAge: 300, staleWhileRevalidate: 600 })['Cache-Control'], /s-maxage=300, stale-while-revalidate=600/);
});
