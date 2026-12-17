import test from 'node:test';
import assert from 'node:assert/strict';
import { getSources, getCategories, getVideos, getMovieDetail, getMovieSource, searchCatalog } from '../src/lib/catalog.js';
import {
  decodeHtmlEntities,
  parseDubbIndoCards,
  parseDubbIndoWatchPage,
  parseIsoVideoDuration,
  searchDubbIndo,
} from '../src/lib/providers/dubbindo.js';

function resetDubbIndoCaches() {
  globalThis.__dubbindoState?.cache?.clear();
  globalThis.__dubbindoState?.inFlight?.clear();
}

test('DubbIndo groups series across pages and resolves the selected upload by season', async (t) => {
  resetDubbIndoCaches();
  t.after(resetDubbIndoCaches);
  const titles = {
    ep13: 'Girl from Nowhere S01E13 Sahabat Sejati Bagian 2 (2018)',
    ep2: 'Girl From Nowhere S01E02 Permintaan Maaf (2018)',
    ep1: 'Girl From Nowhere S01E01 Kebenaran Pahit (2018)',
    copy: 'Girl From Nowhere S01E02 Permintaan Maaf (2018)',
    locked: 'Girl From Nowhere S01E04 Kaya Raya (2018)',
    season2: 'Girl From Nowhere Season 2 - Episode 01',
    reset: 'Girl From Nowhere The Reset E01 2026 1080p',
    film: 'Jumanji 2 (2019)',
  };
  const cards = (ids) => ids.map((id) =>
    `<div class="video-thumb"><a href="/watch/${id}.html"><img alt="${titles[id]}"></a></div>`
  ).join('');
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    const secondPage = searchParams.get('page_id') === '2';
    if (pathname === '/videos/latest') return new Response(cards(secondPage ? ['ep1'] : ['ep13', 'ep2', 'reset', 'film']));
    if (pathname === '/search') {
      if (options.body?.get('category[]') === '5') return new Response('');
      return new Response(secondPage ? cards(['ep1', 'season2', 'copy', 'locked']) :
        cards(['ep13', 'ep2', 'reset']) + '<a onclick="GoToPage(2)">Next</a>');
    }
    const id = pathname.slice('/watch/'.length, -'.html'.length);
    assert.ok(titles[id], url);
    const player = id === 'locked' ? 'Please subscribe to watch this video.' :
      `<video><source src="https://stream.dubbindo.site/${id}.mp4"></video>`;
    return new Response(`<title>${titles[id]}</title><div class="player-video">${player}</div>
      <a href="/videos/category/3">TV Series</a><div class="watch-video-description"></div>`);
  });

  const { videos } = await getVideos({ modelId: 'DubbIndo' });
  assert.deepEqual(videos.map((v) => v.title), ['Girl from Nowhere', 'Girl From Nowhere The Reset', 'Jumanji 2 (2019)']);
  const id = videos[0].id;
  assert.equal((await getVideos({ modelId: 'DubbIndo', page: 2 })).videos[0].id, id);
  assert.deepEqual((await searchDubbIndo('Girl from Nowhere')).videos.map((v) => v.id), [id, videos[1].id]);
  resetDubbIndoCaches(); // A shared series link must also work on a fresh server.
  const detail = await getMovieDetail('DubbIndo', id);
  assert.deepEqual(detail.seasons.map((s) => [s.name, s.episodes.map((ep) => ep.num)]),
    [['Season 1', [1, 2, 13]], ['Season 2', [1]]]);
  assert.equal(detail.playId, 'ep1.html');
  for (const [episode, expected] of [['', 'ep1'], ['ep13.html', 'ep13'], ['season2.html', 'season2']]) {
    const source = await getMovieSource('DubbIndo', id, episode);
    assert.equal(source.streams[0].url, `https://stream.dubbindo.site/${expected}.mp4`);
  }
  await assert.rejects(getMovieSource('DubbIndo', id, 'reset.html'), /Episode tidak ditemukan/);
  assert.equal((await getMovieSource('DubbIndo', 'ep13.html')).streams[0].url, 'https://stream.dubbindo.site/ep13.mp4');
});

test('DubbIndo search finds the homepage TV adaptation when anime episodes fill the first page', async (t) => {
  resetDubbIndoCaches();
  t.after(resetDubbIndoCaches);
  const card = (id, title) => `<div class="video-thumb"><a href="/watch/${id}"><img src="/${id}.jpg" alt="${title}"></a></div>`;
  const tv = card('tv1', 'ONE PIECE - Episode 01 (Dubbing Indonesia)');
  const anime = Array.from({ length: 20 }, (_, i) => card(`anime${i}`, `One Piece Episode ${i + 1} Dubbing Indonesia`)).join('');
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname } = new URL(url);
    if (pathname === '/videos/category/3') return new Response(tv);
    if (pathname === '/search') {
      if (options.body?.get('category[]') === '3') return new Response(tv + card('other', 'Other Show Episode 1'));
      if (options.body?.get('category[]') === '5') return new Response('Unavailable', { status: 503 });
      return new Response(anime);
    }
    const category = pathname.includes('anime') ? 'Anime Series' : 'TV Series';
    return new Response(`<video><source src="/media.mp4"></video>
      <a href="/videos/category/3">${category}</a><div class="watch-video-description"></div>`);
  });
  const { videos } = await searchDubbIndo('ONE PIECE');
  assert.deepEqual(videos.map((v) => [v.id, v.typeLabel]), [
    ['series:5:one piece', 'Anime'], ['series:3:one piece', 'Serial TV'],
  ]);
  const home = await getVideos({ modelId: 'DubbIndo', categoryId: '3' });
  assert.deepEqual(videos[1], home.videos[0]);
});

test('DubbIndo appears in catalog sources and parses cards, entities, and ISO duration cleanly', async () => {
  const originalEnabled = process.env.CINEFLOW_ENABLED;
  const originalPineDrama = process.env.PINEDRAMA_ENABLED;
  const originalDubbIndo = process.env.DUBBINDO_ENABLED;
  const originalNgeFilm = process.env.NGEFILM_ENABLED;
  const originalMoviebox = process.env.MOVIEBOX_ENABLED;
  process.env.CINEFLOW_ENABLED = '0';
  process.env.PINEDRAMA_ENABLED = '0';
  delete process.env.DUBBINDO_ENABLED;
  process.env.NGEFILM_ENABLED = '0';
  process.env.MOVIEBOX_ENABLED = '0';
  try {
    const sources = await getSources();
    assert.deepEqual(sources, [
      { id: 'DubbIndo', name: 'DubbIndo', contentType: 'movie_tv' },
    ]);
  } finally {
    if (originalEnabled === undefined) delete process.env.CINEFLOW_ENABLED; else process.env.CINEFLOW_ENABLED = originalEnabled;
    if (originalPineDrama === undefined) delete process.env.PINEDRAMA_ENABLED; else process.env.PINEDRAMA_ENABLED = originalPineDrama;
    if (originalDubbIndo === undefined) delete process.env.DUBBINDO_ENABLED; else process.env.DUBBINDO_ENABLED = originalDubbIndo;
    if (originalNgeFilm === undefined) delete process.env.NGEFILM_ENABLED; else process.env.NGEFILM_ENABLED = originalNgeFilm;
    if (originalMoviebox === undefined) delete process.env.MOVIEBOX_ENABLED; else process.env.MOVIEBOX_ENABLED = originalMoviebox;
  }

  assert.equal(decodeHtmlEntities('&#x2063;Jumanji &amp; Friends &#039;1995&#039;'), "Jumanji & Friends '1995'");
  assert.equal(parseIsoVideoDuration('P56Y356DT1H44M6S'), '1j 44m');
  assert.equal(parseIsoVideoDuration('P56Y356DT45M10S'), '45m');
  assert.equal(parseIsoVideoDuration('invalid'), null);

  const listingHtml = `
    <div class="video-latest-list video-wrapper">
      <div class="video-thumb">
        <a href="https://www.dubbindo.site/watch/jumanji-1-1995-dub-indo-hd_dpYudC33zGxflK5.html">
          <img src="https://stream.dubbindo.site/thumb1.jpg" alt="Jumanji 1 (1995) Dub Indo HD">
          <div class="video-duration">1:44:06</div>
        </a>
      </div>
      <div class="video-title"><h4>Jumanji 1</h4></div>
    </div>
    <div class="video-latest-list video-wrapper">
      <div class="video-thumb">
        <a href="https://www.dubbindo.site/watch/one-piece-episode-04-dubbing-indonesia_x9RYDbKHVf34P9J.html">
          <img src="https://stream.dubbindo.site/thumb2.jpg" alt="ONE PIECE - Episode 04 (Dubbing Indonesia)">
        </a>
        <div class="video-duration">48:10</div>
      </div>
      <div class="video-title"><h4>ONE PIECE</h4></div>
    </div>
  `;

  const cards = parseDubbIndoCards(listingHtml);
  assert.equal(cards.length, 2);
  assert.deepEqual(cards[0], {
    id: 'jumanji-1-1995-dub-indo-hd_dpYudC33zGxflK5.html',
    title: 'Jumanji 1 (1995) Dub Indo HD',
    poster: 'https://stream.dubbindo.site/thumb1.jpg',
    type: 'movie',
    modelId: 'DubbIndo',
    duration: '1:44:06',
  });
  assert.equal(cards[1].type, 'series');
  assert.equal(cards[1].duration, '48:10');
});

test('DubbIndo routes categories, videos, detail, multi-quality sources, subscription gates, and search cleanly', async () => {
  resetDubbIndoCaches();
  const originalFetch = globalThis.fetch;
  const originalEnabled = process.env.CINEFLOW_ENABLED;
  const originalPineDrama = process.env.PINEDRAMA_ENABLED;
  const originalDubbIndo = process.env.DUBBINDO_ENABLED;
  const originalNgeFilm = process.env.NGEFILM_ENABLED;

  process.env.CINEFLOW_ENABLED = '0';
  process.env.PINEDRAMA_ENABLED = '0';
  delete process.env.DUBBINDO_ENABLED;
  process.env.NGEFILM_ENABLED = '0';

  const watchHtml = `
    <html>
      <head>
        <title>Jumanji 1 (1995) Dub Indo HD</title>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "MusicGroup",
            "image": ["https://stream.dubbindo.site/jumanji.jpg"],
            "name": "Jumanji 1 (1995) Dub Indo HD",
            "subjectOf": {
              "@type": "VideoObject",
              "description": "&#x2063;Petualangan papan permainan ajaib.",
              "duration": "P56Y356DT1H44M6S",
              "uploadDate": "2026-12-08T00:47:09+00:00"
            }
          }
        </script>
      </head>
      <body>
        <div class="player-video">
          <video id="my-video" controls>
            <source src="https://stream.dubbindo.site/video_360p_converted.mp4" type="video/mp4" data-quality="360p" label="360p" res="360">
            <source src="https://stream.dubbindo.site/video_720p_converted.mp4" type="video/mp4" data-quality="720p" label="720p" res="720">
            <source src="https://stream.dubbindo.site/video_480p_converted.mp4" type="video/mp4" data-quality="480p" label="480p" res="480">
          </video>
        </div>
        <div class="publisher-element">
          <a href="https://www.dubbindo.site/videos/category/1">Film Movie</a>
        </div>
        <div class="watch-video-description">
          <p itemprop="description">Petualangan papan permainan ajaib.</p>
        </div>
      </body>
    </html>
  `;

  // Subscription-gated page with download modal links that must NEVER be bypassed
  const subscribedHtml = `
    <html>
      <head><title>Locked Video</title></head>
      <body>
        <div class="player-video yp_pub_elemnt">
          <div class="video-processing">
            <h5><p>Please subscribe to watch this video.</p></h5>
          </div>
        </div>
        <div class="download-placement">
          <a href="https://stream.dubbindo.site/locked_720p_converted.mp4">720p</a>
        </div>
      </body>
    </html>
  `;

  let watchFetchCount = 0;
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    assert.equal(u.hostname, 'www.dubbindo.site');

    if (u.pathname === '/videos/latest') {
      return new Response(
        `<div class="video-thumb"><a href="https://www.dubbindo.site/watch/jumanji_123.html"><img src="https://stream.dubbindo.site/j.jpg" alt="Jumanji 1 (1995) Dub Indo"></a><div class="video-duration">1:44:06</div></div><div class="video-title"></div><div class="video-thumb"><a href="https://www.dubbindo.site/watch/locked_999.html"><img src="https://stream.dubbindo.site/lock.jpg" alt="Locked Video"></a></div><div class="video-title"></div><a href="?page_id=2">Next</a>`,
        { status: 200 }
      );
    }
    if (u.pathname === '/videos/category/1/sub__701') {
      return new Response(
        `
          <div class="video-thumb"><a href="https://www.dubbindo.site/watch/hantu_2020.html"><img src="https://stream.dubbindo.site/h.jpg" alt="Hantu Jeruk Purut (2020)"></a></div><div class="video-title"></div>
          <div class="video-thumb"><a href="https://www.dubbindo.site/watch/tumbal_2026.html"><img src="https://stream.dubbindo.site/t26.jpg" alt="Tumbal Proyek (2026)"></a></div><div class="video-title"></div>
          <div class="video-thumb"><a href="https://www.dubbindo.site/watch/pesugihan_1.html"><img src="https://stream.dubbindo.site/p.jpg" alt="Pesugihan Sate Gagak (2025)"></a></div><div class="video-title"></div>
          <div class="video-thumb"><a href="https://www.dubbindo.site/watch/locked_999.html"><img src="https://stream.dubbindo.site/lock.jpg" alt="Locked Film Indonesia (2026)"></a></div><div class="video-title"></div>
          <div class="video-thumb"><a href="https://www.dubbindo.site/watch/future_2.html"><img src="https://stream.dubbindo.site/f.jpg" alt="Future Cops Dub Indonesia"></a></div><div class="video-title"></div>
          <div class="video-thumb"><a href="https://www.dubbindo.site/watch/lastmeal_3.html"><img src="https://stream.dubbindo.site/l.jpg" alt="Last Meal (2026) 1080p Indo Dub"></a></div><div class="video-title"></div>
          <div class="video-thumb"><a href="https://www.dubbindo.site/watch/empress_4.html"><img src="https://stream.dubbindo.site/e.jpg" alt="Empress of Flames Eps5-6 END 2026 1080p"></a></div><div class="video-title"></div>
          <div class="video-thumb"><a href="https://www.dubbindo.site/watch/trailer_5.html"><img src="https://stream.dubbindo.site/t.jpg" alt="3726 MDPL - Official Trailer 3 DESEMBER"></a></div><div class="video-title"></div>
          <a href="?page_id=2">Next</a>
        `,
        { status: 200 }
      );
    }
    if (u.pathname === '/watch/jumanji_123.html') {
      watchFetchCount++;
      return new Response(watchHtml, { status: 200 });
    }
    if (
      u.pathname === '/watch/hantu_2020.html' ||
      u.pathname === '/watch/tumbal_2026.html' ||
      u.pathname === '/watch/pesugihan_1.html'
    ) {
      return new Response(watchHtml, { status: 200 });
    }
    if (u.pathname === '/watch/locked_999.html') {
      return new Response(subscribedHtml, { status: 200 });
    }
    if (u.pathname === '/search') {
      assert.equal(u.searchParams.get('keyword'), 'jumanji');
      return new Response(
        `<div class="video-thumb"><a href="https://www.dubbindo.site/watch/jumanji_123.html"><img src="https://stream.dubbindo.site/j.jpg" alt="Jumanji 1 (1995) Dub Indo"></a></div><div class="video-title"></div><div class="video-thumb"><a href="https://www.dubbindo.site/watch/locked_999.html"><img src="https://stream.dubbindo.site/lock.jpg" alt="Jumanji Locked"></a></div><div class="video-title"></div>`,
        { status: 200 }
      );
    }
    return new Response('Not found', { status: 404 });
  };

  try {
    const categories = await getCategories('DubbIndo');
    assert.ok(categories.some((c) => c.id === 'latest'));
    assert.ok(categories.some((c) => c.id === 'film-indo' && c.name === 'Film Indonesia'));
    assert.ok(categories.some((c) => c.id === '1' && c.name === 'Film Movie'));
    assert.ok(categories.some((c) => c.id === '5' && c.name === 'Anime Series'));

    const indoRes = await getVideos({ modelId: 'DubbIndo', categoryId: 'film-indo', page: 1 });
    assert.deepEqual(
      indoRes.videos.map((v) => [v.id, v.year]),
      [
        ['tumbal_2026.html', '2026'],
        ['pesugihan_1.html', '2025'],
        ['hantu_2020.html', '2020'],
      ]
    );
    assert.equal(indoRes.videos[0].isIndonesian, true);
    assert.equal(indoRes.videos[0].country, 'Indonesia');
    assert.equal(indoRes.hasMore, true);

    const videosRes = await getVideos({ modelId: 'DubbIndo', categoryId: 'latest', page: 1 });
    assert.deepEqual(videosRes.videos.map((v) => v.id), ['jumanji_123.html']);
    assert.equal(videosRes.hasMore, true);
    assert.equal(videosRes.videos[0].modelId, 'DubbIndo');

    const detail = await getMovieDetail('DubbIndo', 'jumanji_123.html');
    assert.equal(detail.title, 'Jumanji 1 (1995) Dub Indo HD');
    assert.equal(detail.year, '1995');
    assert.equal(detail.duration, '1j 44m');
    assert.equal(detail.synopsis, 'Petualangan papan permainan ajaib.');
    assert.deepEqual(detail.genres, ['Film Movie']);
    assert.equal(detail.versions[0].name, 'Indonesia (Dub)');

    // Second call (getMovieSource) reuses cached watch page without a second network request
    const source = await getMovieSource('DubbIndo', 'jumanji_123.html');
    assert.equal(watchFetchCount, 1);
    assert.deepEqual(source.streams.map((s) => s.name), ['720p', '480p', '360p']);
    assert.equal(source.streams[0].headers.Referer, 'https://www.dubbindo.site/');

    // Subscription-gated video must never expose download modal links
    const parsedLocked = parseDubbIndoWatchPage(subscribedHtml, 'locked_999.html');
    assert.equal(parsedLocked.requiresSubscription, true);
    assert.equal(parsedLocked.source.streams.length, 0);
    await assert.rejects(getMovieSource('DubbIndo', 'locked_999.html'), /langganan/);

    const searchRes = await searchCatalog('jumanji', 1);
    assert.equal(searchRes.videos.length, 1);
    assert.equal(searchRes.videos[0].modelId, 'DubbIndo');
    assert.equal(searchRes.videos[0].id, 'jumanji_123.html');
  } finally {
    globalThis.fetch = originalFetch;
    resetDubbIndoCaches();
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
