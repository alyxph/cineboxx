import test from 'node:test';
import assert from 'node:assert/strict';
import { getSources, getCategories, getVideos, getMovieDetail, getMovieSource, searchCatalog } from '../src/lib/catalog.js';
import { decodeHtmlEntities, extractBalancedJson, getPineDramaAudioVersions, parseDramaCards } from '../src/lib/providers/pinedrama.js';
import { buildWatchUrl } from '../src/lib/watch.js';

function resetProviderCaches() {
  globalThis.__pinedramaState?.cache?.clear();
  globalThis.__pinedramaState?.inFlight?.clear();
}

test('the PineDrama video language filter requires an Indonesian episode URL and preserves pagination', async (t) => {
  resetProviderCaches();
  t.after(resetProviderCaches);
  const checked = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const { hostname, pathname, searchParams } = new URL(url);
    assert.equal(hostname, 'pinedrama.com');
    if (pathname === '/api/episode/getEpisodePlayUrl') {
      assert.equal(searchParams.get('language'), 'id');
      assert.equal(searchParams.get('episode_id'), '1');
      const slug = searchParams.get('series_slug');
      checked.push(slug);
      return slug === 'playable'
        ? Response.json({ code: 200, data: { url: 'https://v.pinedrama.com/ep1.mp4' } })
        : Response.json({ code: 500, data: [], msg: 'Episode unavailable' }, { status: 500 });
    }
    const slugs = { '/id/genres': 'missing', '/id/genres/2': 'missing', '/id/genres/3': 'playable', '/id/genres/4': 'another' };
    const slug = slugs[pathname];
    assert.ok(slug);
    const next = pathname === '/id/genres/4' ? '' : '<link rel="next" href="/id/genres/3"/>';
    return new Response(`${next}<a href="/id/dramas/${slug}"><img alt="Drama" src="/poster.webp"></a>`);
  });
  const options = { modelId: 'PineDrama', categoryId: 'video_id' };
  const first = await getVideos({ ...options, page: 1 });
  assert.deepEqual(first.videos, []);
  assert.equal(first.hasMore, true);
  const second = await getVideos({ ...options, page: 2 });
  assert.deepEqual(second.videos.map((video) => video.id), ['id:playable']);
  assert.equal(second.hasMore, false);
  const watch = new URL(buildWatchUrl(second.videos[0]), 'https://example.com');
  assert.equal(watch.searchParams.get('episode_id'), 'id:1');
  assert.equal(watch.searchParams.get('language'), 'id');
  assert.deepEqual(checked, ['missing', 'playable', 'another']);
});

test('PineDrama appears in catalog sources and parses HTML cards + entities cleanly', async () => {
  const originalEnabled = process.env.CINEFLOW_ENABLED;
  const originalPineDrama = process.env.PINEDRAMA_ENABLED;
  const originalDubbIndo = process.env.DUBBINDO_ENABLED;
  const originalNgeFilm = process.env.NGEFILM_ENABLED;
  const originalMoviebox = process.env.MOVIEBOX_ENABLED;
  process.env.CINEFLOW_ENABLED = '0';
  delete process.env.PINEDRAMA_ENABLED;
  process.env.DUBBINDO_ENABLED = '0';
  process.env.NGEFILM_ENABLED = '0';
  process.env.MOVIEBOX_ENABLED = '0';
  try {
    const sources = await getSources();
    assert.deepEqual(sources, [
      { id: 'PineDrama', name: 'PineDrama', contentType: 'short_drama' },
    ]);
  } finally {
    if (originalEnabled === undefined) delete process.env.CINEFLOW_ENABLED; else process.env.CINEFLOW_ENABLED = originalEnabled;
    if (originalPineDrama === undefined) delete process.env.PINEDRAMA_ENABLED; else process.env.PINEDRAMA_ENABLED = originalPineDrama;
    if (originalDubbIndo === undefined) delete process.env.DUBBINDO_ENABLED; else process.env.DUBBINDO_ENABLED = originalDubbIndo;
    if (originalNgeFilm === undefined) delete process.env.NGEFILM_ENABLED; else process.env.NGEFILM_ENABLED = originalNgeFilm;
    if (originalMoviebox === undefined) delete process.env.MOVIEBOX_ENABLED; else process.env.MOVIEBOX_ENABLED = originalMoviebox;
  }

  const sampleHtml = `
    <div>
      <a href="https://pinedrama.com/dramas/the-billionaires-unwanted-twins"><img alt="The Billionaire&#x27;s Unwanted Twins" src="https://v.pinedrama.com/cover1.webp" /></a>
      <a href="/id/dramas/cinta-di-titik-akhir-2"><img alt="Cinta di Titik Akhir &amp; Awal" src="https://v.pinedrama.com/cover2.webp" /></a>
    </div>
  `;
  const enCards = parseDramaCards(sampleHtml);
  assert.equal(enCards.length, 2);
  assert.equal(enCards[0].title, "The Billionaire's Unwanted Twins");
  assert.equal(enCards[0].modelId, 'PineDrama');
  assert.equal(enCards[0].type, 'short_drama');

  const idCards = parseDramaCards(sampleHtml, 'id');
  assert.equal(idCards[1].id, 'id:cinta-di-titik-akhir-2');
  assert.equal(idCards[1].title, 'Cinta di Titik Akhir & Awal');

  assert.equal(decodeHtmlEntities('A &amp; B &#x27;C&#x27;'), "A & B 'C'");
});

test('PineDrama categories, videos, detail, stream source and search route cleanly', async () => {
  resetProviderCaches();
  const originalFetch = globalThis.fetch;
  const originalEnabled = process.env.CINEFLOW_ENABLED;
  const originalPineDrama = process.env.PINEDRAMA_ENABLED;
  const originalDubbIndo = process.env.DUBBINDO_ENABLED;
  const originalNgeFilm = process.env.NGEFILM_ENABLED;
  process.env.CINEFLOW_ENABLED = '0';
  delete process.env.PINEDRAMA_ENABLED;
  process.env.DUBBINDO_ENABLED = '0';
  process.env.NGEFILM_ENABLED = '0';

  const seriesObj = {
    name: 'Test Short Drama',
    desc: 'Sinopsis singkat drama uji coba.',
    cover_url: 'https://v.pinedrama.com/poster.webp',
    rating: '9.1',
    create_time: 'Thu, 30 Apr 2026 15:37:37 GMT',
    episode_num: 60,
    langs_list: ['id', 'en'],
    genre_list: [{ genre_slug: 'ceo', name: 'CEO' }],
    episode_list: [
      { can_play: true, episode_id: 1 },
      { can_play: true, episode_id: 2 },
    ],
  };
  const makeDetailHtml = (overrides = {}) => {
    const rscInner = JSON.stringify({ Obj: { ...seriesObj, ...overrides } });
    return `<html><head><title>Test</title></head><body><script>self.__next_f.push([1,${JSON.stringify(rscInner)}])</script></body></html>`;
  };
  const detailHtml = makeDetailHtml();

  const extracted = extractBalancedJson(JSON.stringify({ Obj: seriesObj }), '"Obj":');
  assert.equal(extracted.name, 'Test Short Drama');

  let playUrlCalls = 0;
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    assert.equal(u.hostname, 'pinedrama.com');

    if (u.pathname === '/genres' && !u.search) {
      return new Response(
        '<html><head><link rel="next" href="/genres/2" /></head><body><a href="/genres/romance">Romance</a><a href="https://pinedrama.com/dramas/drama-one"><img alt="Drama One" src="https://v.pinedrama.com/1.webp"/></a></body></html>',
        { status: 200 }
      );
    }
    if (u.pathname === '/genres/2') {
      return new Response(
        '<html><head><link rel="next" href="/genres/3" /></head><body><a href="https://pinedrama.com/dramas/drama-two"><img alt="Drama Two" src="https://v.pinedrama.com/2.webp"/></a></body></html>',
        { status: 200 }
      );
    }
    if (u.pathname === '/id/dramas/drama-id-only') {
      return new Response(detailHtml, { status: 200 });
    }
    if (u.pathname === '/dramas/drama-id-only') {
      return new Response(detailHtml, { status: 200 });
    }
    if (u.pathname === '/dramas/lang-drama') {
      return new Response(makeDetailHtml({ name: 'Lang Drama' }), { status: 200 });
    }
    if (u.pathname === '/id/dramas/lang-drama') {
      return new Response(makeDetailHtml({ name: '[Versi Dub] Lang Drama' }), { status: 200 });
    }
    if (u.pathname === '/api/episode/getEpisodePlayUrl') {
      playUrlCalls++;
      const lang = u.searchParams.get('language');
      if (lang === 'en') {
        return Response.json({ code: 500, data: [], msg: 'Episode unavailable' });
      }
      return Response.json({
        code: 200,
        data: { url: 'https://v.pinedrama.com/video/ep2.mp4?sign=abc' },
        msg: 'success',
      });
    }
    if (u.pathname === '/api/novels/searchNovelsByQuery') {
      if (u.searchParams.get('query') === seriesObj.name) {
        return Response.json({ code: 200, data: { page_data: [
          { name: '[Sulih Suara]Test Short Drama', series_slug: 'drama-dub', episode_num: 60 },
          { name: 'Test Short Drama 2 (Dubbing)', series_slug: 'different-drama', episode_num: 60 },
          { name: 'Test Short Drama', series_slug: 'subtitle-copy', episode_num: 60 },
        ] } });
      }
      const lang = u.searchParams.get('language');
      return Response.json({
        code: 200,
        data: {
          page: 1,
          page_data: lang === 'id'
            ? [{ series_slug: 'drama-id-only', name: 'Drama ID', cover_url: 'https://v.pinedrama.com/id.webp' }]
            : [{ series_slug: 'drama-id-only', name: 'Drama EN', cover_url: 'https://v.pinedrama.com/en.webp' }],
        },
      });
    }
    return new Response('Not found', { status: 404 });
  };

  try {
    const categories = await getCategories('PineDrama');
    assert.ok(categories.some((c) => c.id === 'latest'));
    assert.ok(categories.some((c) => c.id === 'id_latest'));
    assert.ok(categories.some((c) => c.id === 'video_id'));
    assert.ok(categories.some((c) => c.id === 'romance'));

    const videosRes = await getVideos({ modelId: 'PineDrama', categoryId: 'latest', page: 1 });
    assert.equal(videosRes.videos.length, 2);
    assert.equal(videosRes.hasMore, true);
    assert.deepEqual(videosRes.videos.map((v) => v.id), ['drama-one', 'drama-two']);

    const detail = await getMovieDetail('PineDrama', 'id:drama-id-only');
    assert.equal(detail.title, 'Test Short Drama');
    assert.equal(detail.year, '2026');
    assert.equal(detail.genres[0], 'CEO');
    assert.equal(detail.seasons[0].episodes.length, 2);
    assert.equal(detail.seasons[0].episodes[1].id, 'id:2');
    assert.deepEqual(detail.subtitleVersions.map(({ id, name }) => [id, name]), [
      ['id:drama-id-only', 'Indonesia'], ['en:drama-id-only', 'Inggris'],
    ]);
    assert.equal(detail.dubbed, false);
    assert.equal(detail.episodeCount, 60);
    assert.deepEqual(detail.languages, ['id', 'en']);
    assert.deepEqual(await getPineDramaAudioVersions('id:drama-id-only'), [
      { id: 'id:drama-id-only', language: 'id', name: 'Audio bawaan' },
      { id: 'id:drama-dub', language: 'id', name: 'Sulih Suara', dub: true },
    ]);

    const originalLangDetail = await getMovieDetail('PineDrama', 'lang-drama');
    assert.equal(originalLangDetail.title, 'Lang Drama');
    assert.equal(originalLangDetail.dubbed, false);
    assert.deepEqual(originalLangDetail.languages, ['id', 'en']);
    assert.deepEqual(await getPineDramaAudioVersions('lang-drama'), [
      { id: 'lang-drama', language: 'en', name: 'Audio bawaan' },
      { id: 'id:lang-drama', language: 'id', name: 'Indonesia (Dub)', dub: true },
    ]);

    const dubbedLangDetail = await getMovieDetail('PineDrama', 'id:lang-drama');
    assert.equal(dubbedLangDetail.title, '[Versi Dub] Lang Drama');
    assert.equal(dubbedLangDetail.dubbed, true);
    assert.deepEqual(dubbedLangDetail.versions, [
      { id: 'id:lang-drama', language: 'id', name: 'Indonesia (Dub)', dub: true },
    ]);
    assert.deepEqual(await getPineDramaAudioVersions('id:lang-drama'), [
      { id: 'id:lang-drama', language: 'id', name: 'Indonesia (Dub)', dub: true },
      { id: 'lang-drama', language: 'en', name: 'Audio asli', original: true },
    ]);

    // Verify fallback from 'en' to 'id' works, Referer header is preserved, and repeat calls hit server cache
    const source = await getMovieSource('PineDrama', 'drama-id-only', 'en:2');
    assert.equal(source.streams.length, 1);
    assert.equal(source.streams[0].url, 'https://v.pinedrama.com/video/ep2.mp4?sign=abc');
    assert.equal(source.streams[0].headers.Referer, 'https://pinedrama.com/');
    const callsAfterFirst = playUrlCalls;
    const cachedSource = await getMovieSource('PineDrama', 'drama-id-only', 'en:2');
    assert.equal(cachedSource.streams[0].url, source.streams[0].url);
    assert.equal(playUrlCalls, callsAfterFirst);
    await assert.rejects(getMovieSource('PineDrama', 'en:drama-id-only', 'en:2'), /belum tersedia/);

    const searchRes = await searchCatalog('drama', 1);
    assert.equal(searchRes.videos.length, 1);
    assert.equal(searchRes.videos[0].id, 'id:drama-id-only');
    assert.equal(searchRes.videos[0].modelId, 'PineDrama');
  } finally {
    globalThis.fetch = originalFetch;
    resetProviderCaches();
    for (const [key, value] of [
      ['CINEFLOW_ENABLED', originalEnabled],
      ['PINEDRAMA_ENABLED', originalPineDrama],
      ['DUBBINDO_ENABLED', originalDubbIndo],
      ['NGEFILM_ENABLED', originalNgeFilm],
    ]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
