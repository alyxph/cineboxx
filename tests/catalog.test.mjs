import test from 'node:test';
import assert from 'node:assert/strict';
import { getSources, searchCatalog } from '../src/lib/catalog.js';

test('catalog exposes only configured sources and keeps valid empty CineFlow searches successful', async () => {
  const originalFetch = globalThis.fetch;
  const originalCineflow = process.env.CINEFLOW_ENABLED;
  const originalBaseUrl = process.env.CINEFLOW_BASE_URL;
  const originalRefreshToken = process.env.CINEFLOW_REFRESH_TOKEN;
  const originalPineDrama = process.env.PINEDRAMA_ENABLED;
  const originalDubbIndo = process.env.DUBBINDO_ENABLED;
  const originalNgeFilm = process.env.NGEFILM_ENABLED;
  const originalMoviebox = process.env.MOVIEBOX_ENABLED;

  process.env.CINEFLOW_ENABLED = '0';
  process.env.PINEDRAMA_ENABLED = '0';
  process.env.DUBBINDO_ENABLED = '0';
  process.env.NGEFILM_ENABLED = '0';
  process.env.MOVIEBOX_ENABLED = '0';

  try {
    assert.deepEqual(await getSources(), []);
    await assert.rejects(searchCatalog('catalog-empty-result', 1), /Tidak ada sumber katalog yang aktif/);

    process.env.MOVIEBOX_ENABLED = '1';
    assert.deepEqual(await getSources(), [{ id: 'Moviebox', name: 'Moviebox', contentType: 'movie_tv' }]);
    process.env.MOVIEBOX_ENABLED = '0';

    process.env.CINEFLOW_ENABLED = '1';
    process.env.CINEFLOW_BASE_URL = 'https://cineflow.example/';
    process.env.CINEFLOW_REFRESH_TOKEN = 'catalog-test';

    const searchCalls = [];
    globalThis.fetch = async (url) => {
      const parsed = new URL(url);
      assert.equal(parsed.hostname, 'cineflow.example');
      if (parsed.pathname.endsWith('/api/app/auth/refresh-token')) {
        return Response.json({ data: { token_info: { access_token: 'catalog-token' } } });
      }
      if (parsed.pathname.endsWith('/api/modelles/search')) {
        searchCalls.push(parsed.pathname);
        return Response.json({ data: [] });
      }
      throw new Error(`Unexpected request: ${url}`);
    };

    assert.deepEqual((await searchCatalog('catalog-empty-result', 1)).videos, []);
    assert.equal(searchCalls.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of [
      ['CINEFLOW_ENABLED', originalCineflow],
      ['CINEFLOW_BASE_URL', originalBaseUrl],
      ['CINEFLOW_REFRESH_TOKEN', originalRefreshToken],
      ['PINEDRAMA_ENABLED', originalPineDrama],
      ['DUBBINDO_ENABLED', originalDubbIndo],
      ['NGEFILM_ENABLED', originalNgeFilm],
      ['MOVIEBOX_ENABLED', originalMoviebox],
    ]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
