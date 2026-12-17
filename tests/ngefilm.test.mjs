import test from 'node:test';
import assert from 'node:assert/strict';
import { getSources, getCategories, getVideos, getMovieDetail, getMovieSource, searchCatalog } from '../src/lib/catalog.js';
import {
  decodeHtmlEntities,
  formatEmbedServerName,
  parseNgeFilmCards,
  rankEmbedStreams,
} from '../src/lib/providers/ngefilm.js';

function resetNgeFilmCaches() {
  globalThis.__ngefilmState?.cache?.clear();
  globalThis.__ngefilmState?.inFlight?.clear();
}

test('NgeFilm21 appears in catalog sources and parses movie and TV cards cleanly', async () => {
  const originalEnabled = process.env.CINEFLOW_ENABLED;
  const originalPineDrama = process.env.PINEDRAMA_ENABLED;
  const originalDubbIndo = process.env.DUBBINDO_ENABLED;
  const originalNgeFilm = process.env.NGEFILM_ENABLED;
  const originalMoviebox = process.env.MOVIEBOX_ENABLED;
  process.env.CINEFLOW_ENABLED = '0';
  process.env.PINEDRAMA_ENABLED = '0';
  process.env.DUBBINDO_ENABLED = '0';
  delete process.env.NGEFILM_ENABLED;
  process.env.MOVIEBOX_ENABLED = '0';
  try {
    const sources = await getSources();
    assert.deepEqual(sources, [
      { id: 'NgeFilm21', name: 'NgeFilm21', contentType: 'movie_tv' },
    ]);
  } finally {
    if (originalEnabled === undefined) delete process.env.CINEFLOW_ENABLED; else process.env.CINEFLOW_ENABLED = originalEnabled;
    if (originalPineDrama === undefined) delete process.env.PINEDRAMA_ENABLED; else process.env.PINEDRAMA_ENABLED = originalPineDrama;
    if (originalDubbIndo === undefined) delete process.env.DUBBINDO_ENABLED; else process.env.DUBBINDO_ENABLED = originalDubbIndo;
    if (originalNgeFilm === undefined) delete process.env.NGEFILM_ENABLED; else process.env.NGEFILM_ENABLED = originalNgeFilm;
    if (originalMoviebox === undefined) delete process.env.MOVIEBOX_ENABLED; else process.env.MOVIEBOX_ENABLED = originalMoviebox;
  }

  assert.equal(decodeHtmlEntities('Minions &amp; Monsters &#039;2026&#039;'), "Minions & Monsters '2026'");
  assert.equal(formatEmbedServerName('Server 1', 'https://playerngefilm21.rpmlive.online/#3ghman'), 'Server 1 (RPMLive)');
  assert.equal(formatEmbedServerName('Server 2', 'https://abyssplayer.com/4wzJFjFfz'), 'Server 2 (Abyss)');

  const html = `
    <article id="post-1">
      <div class="content-thumbnail">
        <a href="https://new39.ngefilm.site/Genre/action/">Genre Action</a>
        <img src="https://new39.ngefilm.site/wp-content/uploads/jumbo-152x228.jpg"
             srcset="https://new39.ngefilm.site/wp-content/uploads/jumbo-152x228.jpg 152w, https://new39.ngefilm.site/wp-content/uploads/jumbo.jpg 300w">
      </div>
      <div class="gmr-rating-item"><span></span> 8.2</div>
      <div class="gmr-duration-item">102 min</div>
      <h2 class="entry-title"><a href="https://new39.ngefilm.site/jumbo-2025/">Jumbo &amp; Friends (2025)</a></h2>
      <div class="gmr-movie-on"><span itemprop="contentLocation"><a href="https://new39.ngefilm.site/country/indonesia/">Indonesia</a></span></div>
      <time itemprop="dateCreated" datetime="2025-03-31T00:00:00+00:00">31 Mar 2025</time>
    </article>
    <article id="post-2">
      <div class="content-thumbnail">
        <a href="https://new39.ngefilm.site/tv/founder5-2026/">
          <img src="https://new39.ngefilm.site/wp-content/uploads/founder5.jpg">
        </a>
      </div>
      <h2 class="entry-title"><a href="https://new39.ngefilm.site/tv/founder5-2026/">Founder5 (2026)</a></h2>
      <div class="gmr-movie-on"><span itemprop="contentLocation"><a href="https://new39.ngefilm.site/country/indonesia/">Indonesia</a></span></div>
    </article>
  `;

  const cards = parseNgeFilmCards(html);
  assert.equal(cards.length, 2);
  assert.deepEqual(cards[0], {
    id: 'jumbo-2025',
    title: 'Jumbo & Friends (2025)',
    poster: 'https://new39.ngefilm.site/wp-content/uploads/jumbo.jpg',
    type: 'movie',
    modelId: 'NgeFilm21',
    score: '8.2',
    duration: '102 min',
    country: 'Indonesia',
    releaseDate: '2025-03-31',
    year: '2025',
    isIndonesian: true,
  });
  assert.equal(cards[1].id, 'tv:founder5-2026');
  assert.equal(cards[1].type, 'series');
  assert.equal(cards[1].isIndonesian, true);

  assert.deepEqual(
    rankEmbedStreams([
      { stream: { name: 'Server 1', url: 'https://dead.example/1' }, status: 'down' },
      { stream: { name: 'Server 2', url: 'https://blocked.example/2' }, status: 'unknown' },
      { stream: { name: 'Server 3', url: 'https://ok.example/3' }, status: 'healthy' },
      { stream: { name: 'Server 4', url: 'https://ok2.example/4' }, status: 'healthy' },
    ]).map((s) => s.name),
    ['Server 3', 'Server 4', 'Server 2']
  );

  assert.deepEqual(
    rankEmbedStreams([
      { stream: { name: 'Server A', url: 'https://dead.example/a' }, status: 'down' },
      { stream: { name: 'Server B', url: 'https://dead.example/b' }, status: 'down' },
    ]).map((s) => s.name),
    ['Server A', 'Server B']
  );
});

test('NgeFilm21 routes categories, newest-first film-indo, movie/series details, iframe servers, and search cleanly', async () => {
  resetNgeFilmCaches();
  const originalFetch = globalThis.fetch;
  const originalEnabled = process.env.CINEFLOW_ENABLED;
  const originalPineDrama = process.env.PINEDRAMA_ENABLED;
  const originalDubbIndo = process.env.DUBBINDO_ENABLED;
  const originalNgeFilm = process.env.NGEFILM_ENABLED;

  process.env.CINEFLOW_ENABLED = '0';
  process.env.PINEDRAMA_ENABLED = '0';
  process.env.DUBBINDO_ENABLED = '0';
  delete process.env.NGEFILM_ENABLED;

  const moviePage1 = `
    <html>
      <head>
        <meta property="og:image" content="https://new39.ngefilm.site/wp-content/uploads/jumbo.jpg">
      </head>
      <body>
        <iframe src="https://www.googletagmanager.com/ns.html?id=GTM-M76SJL3B" height="0" width="0"></iframe>
        <h1>Nonton Jumbo (2025)</h1>
        <div class="gmr-embed-responsive">
          <iframe src="https://dead.example/embed/1" allowfullscreen></iframe>
        </div>
        <ul>
          <li><a href="/jumbo-2025/?player=2">Server 2</a></li>
          <li><a href="/jumbo-2025/?player=3">Server 3</a></li>
        </ul>
        <div class="gmr-meta-rating"><span itemprop="ratingValue">8.4</span></div>
        <div class="gmr-moviedata"><strong>Genre:</strong> <a href="/Genre/animation/">Animation</a>, <a href="/Genre/highlight/">Highlight</a></div>
        <div class="gmr-moviedata"><strong>Tahun:</strong> 2025</div>
        <div class="gmr-moviedata"><strong>Durasi:</strong> 102 Min</div>
        <div class="gmr-moviedata"><strong>Negara:</strong> Indonesia</div>
        <div class="entry-content entry-content-single" itemprop="description">
          <p>Kisah Don ingin membuktikan kemampuannya.</p>
        </div>
      </body>
    </html>
  `;

  const moviePage2 = `
    <html>
      <body>
        <iframe src="https://www.googletagmanager.com/ns.html?id=GTM-M76SJL3B" height="0" width="0"></iframe>
        <div class="gmr-embed-responsive">
          <iframe src="https://playerngefilm21.rpmlive.online/#3ghman" allowfullscreen></iframe>
        </div>
      </body>
    </html>
  `;

  const moviePage3 = `
    <html>
      <body>
        <div class="gmr-embed-responsive">
          <iframe src="https://abyssplayer.com/4wzJFjFfz" allowfullscreen></iframe>
        </div>
      </body>
    </html>
  `;

  const seriesHtml = `
    <html>
      <body>
        <h1>The Founder5 II (2026)</h1>
        <div class="gmr-moviedata"><strong>Tahun:</strong> 2026</div>
        <div class="gmr-moviedata"><strong>Negara:</strong> Indonesia</div>
        <div class="gmr-listseries">
          <a href="https://new39.ngefilm.site/tv/founder5-2026/">Pilih Episode</a>
          <a href="https://new39.ngefilm.site/eps/founder5-ep-2/">Eps2</a>
          <a href="https://new39.ngefilm.site/eps/founder5-ep-1/">Eps1</a>
        </div>
        <div class="entry-content entry-content-single"><p>Serial komedi Indonesia.</p></div>
      </body>
    </html>
  `;

  const episodeHtml = `
    <html>
      <body>
        <h1>The Founder5 II Episode 1</h1>
        <div class="gmr-embed-responsive">
          <iframe src="https://playerngefilm21.rpmlive.online/#ep1abc" allowfullscreen></iframe>
        </div>
      </body>
    </html>
  `;

  globalThis.fetch = async (url) => {
    const u = new URL(url);
    if (u.hostname === 'dead.example') {
      return new Response('File not found', { status: 200 });
    }
    if (u.hostname === 'playerngefilm21.rpmlive.online') {
      return new Response('<html><body>Player ready</body></html>', { status: 200 });
    }
    if (u.hostname === 'abyssplayer.com') {
      return new Response('Forbidden', { status: 403 });
    }
    assert.equal(u.hostname, 'new39.ngefilm.site');

    if (u.pathname === '/country/indonesia/') {
      return new Response(
        `
          <article><img src="https://new39.ngefilm.site/old.jpg"><h2 class="entry-title"><a href="https://new39.ngefilm.site/film-2020/">Film Lawas (2020)</a></h2><div class="gmr-movie-on"><span itemprop="contentLocation"><a href="/country/indonesia/">Indonesia</a></span></div></article>
          <article><img src="https://new39.ngefilm.site/new.jpg"><h2 class="entry-title"><a href="https://new39.ngefilm.site/secrets-2026/">Secrets (2026)</a></h2><div class="gmr-movie-on"><span itemprop="contentLocation"><a href="/country/indonesia/">Indonesia</a></span></div></article>
          <article><img src="https://new39.ngefilm.site/mid.jpg"><h2 class="entry-title"><a href="https://new39.ngefilm.site/jumbo-2025/">Jumbo (2025)</a></h2><div class="gmr-movie-on"><span itemprop="contentLocation"><a href="/country/indonesia/">Indonesia</a></span></div></article>
          <a href="https://new39.ngefilm.site/country/indonesia/page/2/" rel="next">Next</a>
        `,
        { status: 200 }
      );
    }
    if (u.pathname === '/Genre/live-streaming/') {
      return new Response(
        `
          <article><img src="https://new39.ngefilm.site/wp-content/uploads/2025/02/rcti.jpg"><h2 class="entry-title"><a href="https://new39.ngefilm.site/rcti/">RCTI</a></h2></article>
          <article><img src="https://new39.ngefilm.site/wp-content/uploads/2025/02/sctv.jpg"><h2 class="entry-title"><a href="https://new39.ngefilm.site/sctv/">SCTV</a></h2></article>
        `,
        { status: 200 }
      );
    }
    if (u.pathname === '/rcti/') {
      return new Response(
        `
          <html>
            <body>
              <h1>RCTI</h1>
              <div class="gmr-embed-responsive">
                <iframe src="https://embed.rctiplus.com/live/rcti/inewsid" allowfullscreen></iframe>
              </div>
            </body>
          </html>
        `,
        { status: 200 }
      );
    }
    if (u.pathname === '/jumbo-2025/' && u.searchParams.get('player') === '2') {
      return new Response(moviePage2, { status: 200 });
    }
    if (u.pathname === '/jumbo-2025/' && u.searchParams.get('player') === '3') {
      return new Response(moviePage3, { status: 200 });
    }
    if (u.pathname === '/jumbo-2025/') {
      return new Response(moviePage1, { status: 200 });
    }
    if (u.pathname === '/tv/founder5-2026/') {
      return new Response(seriesHtml, { status: 200 });
    }
    if (u.pathname === '/eps/founder5-ep-1/' || u.pathname === '/eps/founder5-ep-2/') {
      return new Response(episodeHtml, { status: 200 });
    }
    if (u.pathname === '/' && u.searchParams.get('s') === 'jumbo') {
      return new Response(
        `<article><img src="https://new39.ngefilm.site/jumbo.jpg"><h2 class="entry-title"><a href="https://new39.ngefilm.site/jumbo-2025/">Jumbo (2025)</a></h2><div class="gmr-movie-on"><span itemprop="contentLocation"><a href="/country/indonesia/">Indonesia</a></span></div></article>`,
        { status: 200 }
      );
    }
    return new Response('Not found', { status: 404 });
  };

  try {
    const categories = await getCategories('NgeFilm21');
    assert.ok(categories.some((c) => c.id === 'latest'));
    assert.ok(categories.some((c) => c.id === 'live-streaming' && c.name === 'Live Streaming'));
    assert.ok(categories.some((c) => c.id === 'film-indo' && c.name === 'Film Indonesia'));
    assert.ok(categories.some((c) => c.id === 'series-indo' && c.name === 'Series Indonesia'));
    assert.ok(categories.some((c) => c.id === 'drakor'));

    const indoRes = await getVideos({ modelId: 'NgeFilm21', categoryId: 'film-indo', page: 1 });
    assert.deepEqual(
      indoRes.videos.map((v) => v.id),
      ['secrets-2026', 'jumbo-2025', 'film-2020']
    );
    assert.equal(indoRes.hasMore, true);

    const liveRes = await getVideos({ modelId: 'NgeFilm21', categoryId: 'live-streaming', page: 1 });
    assert.deepEqual(
      liveRes.videos.map((v) => [v.id, v.title, v.type]),
      [
        ['rcti', 'RCTI', 'live'],
        ['sctv', 'SCTV', 'live'],
      ]
    );

    const liveSource = await getMovieSource('NgeFilm21', 'rcti');
    assert.deepEqual(
      liveSource.streams.map((s) => [s.name, s.format, s.url]),
      [['Server 1 (embed.rctiplus.com)', 'iframe', 'https://embed.rctiplus.com/live/rcti/inewsid']]
    );

    const movieDetail = await getMovieDetail('NgeFilm21', 'jumbo-2025');
    assert.equal(movieDetail.title, 'Jumbo (2025)');
    assert.equal(movieDetail.year, '2025');
    assert.equal(movieDetail.duration, '102 Min');
    assert.equal(movieDetail.country, 'Indonesia');
    assert.deepEqual(movieDetail.genres, ['Animation']);
    assert.equal(movieDetail.rating, '8.4');

    const movieSource = await getMovieSource('NgeFilm21', 'jumbo-2025');
    assert.deepEqual(
      movieSource.streams.map((s) => [s.name, s.format, s.url]),
      [
        ['Server 2 (RPMLive)', 'iframe', 'https://playerngefilm21.rpmlive.online/#3ghman'],
        ['Server 3 (Abyss)', 'iframe', 'https://abyssplayer.com/4wzJFjFfz'],
      ]
    );

    const seriesDetail = await getMovieDetail('NgeFilm21', 'tv:founder5-2026');
    assert.equal(seriesDetail.type, 'series');
    assert.equal(seriesDetail.seasons.length, 1);
    assert.deepEqual(
      seriesDetail.seasons[0].episodes.map((e) => [e.id, e.num]),
      [
        ['eps:founder5-ep-1', 1],
        ['eps:founder5-ep-2', 2],
      ]
    );

    const epSource = await getMovieSource('NgeFilm21', 'tv:founder5-2026');
    assert.equal(epSource.streams[0].url, 'https://playerngefilm21.rpmlive.online/#ep1abc');

    const searchRes = await searchCatalog('jumbo', 1);
    assert.equal(searchRes.videos.length, 1);
    assert.equal(searchRes.videos[0].modelId, 'NgeFilm21');
    assert.equal(searchRes.videos[0].isIndonesian, true);
  } finally {
    globalThis.fetch = originalFetch;
    resetNgeFilmCaches();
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
