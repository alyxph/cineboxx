import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const fixture = readFileSync(new URL('../fixtures/playback.webm', import.meta.url));
const channels = ['a', 'b', 'c'].map((id) => ({ id, title: `Channel ${id.toUpperCase()}`, modelId: 'CineTv', type: 'live' }));
const watch = (id = 'a', live = true) => `/watch?${new URLSearchParams({ id, model_id: live ? 'CineTv' : 'Test', type: live ? 'live' : 'movie', title: live ? `Channel ${id.toUpperCase()}` : 'Test Movie' })}`;

async function mockApi(page, source, { channelDelay = 0, detail = { title: 'Test Movie', seasons: [], genres: [] } } = {}) {
  const requests = [];
  await page.route('**/api/catalog/**', async (route) => {
    const url = new URL(route.request().url());
    const name = url.pathname.split('/').at(-1);
    let response = { success: true };
    if (name === 'categories') response.data = [{ id: 'ID', name: 'Indonesia' }];
    if (name === 'sources') response.data = [{ id: 'CineTv', name: 'Live TV' }];
    if (name === 'videos') {
      if (channelDelay) await new Promise((resolve) => setTimeout(resolve, channelDelay));
      response.videos = channels;
      response.hasMore = false;
    }
    if (name === 'detail') response.data = detail;
    if (name === 'source') {
      const id = url.searchParams.get('id');
      requests.push(id);
      response = await source(id, requests.length, url.searchParams.get('episode_id'));
      if (response === null) return; // Deliberately leave the request pending for deadline tests.
    }
    await route.fulfill({ json: response });
  });
  return requests;
}

const playable = { success: true, data: { streams: [{ url: 'https://media.example/test.webm', format: 'webm' }] } };
const offline = { success: true, data: { streams: [] } };
async function media(page) {
  await page.route('**/api/stream?**', (route) => route.fulfill({ status: 200, contentType: 'video/webm', body: fixture }));
}

test('episode switches keep the pending download and buffered video through the finale', async ({ page }) => {
  const episodes = [1, 2, 3, 4].map((num) => ({ id: String(num), num, title: `Episode ${num}` }));
  await mockApi(page, (_, __, id) => ({
    success: true,
    data: { streams: [{ url: `https://media.example/${id}.webm`, format: 'webm' }] },
  }), { detail: { title: 'Drama', type: 'short_drama', seasons: [{ name: 'Drama', episodes }] } });
  let releaseDownload;
  const downloading = new Promise((resolve) => { releaseDownload = resolve; });
  const requests = [];
  await page.route('**/api/stream?**', async (route) => {
    const url = new URL(route.request().url()).searchParams.get('url');
    requests.push(url);
    if (url.endsWith('/2.webm')) await downloading;
    await route.fulfill({ contentType: 'video/webm', body: fixture });
  });
  await page.goto('/watch?model_id=Test&id=drama&type=short_drama');
  const active = page.locator('video:not([aria-hidden])');
  const standby = page.locator('video[aria-hidden]');
  await expect.poll(() => active.evaluate((v) => v.readyState)).toBeGreaterThanOrEqual(2);
  await page.getByTitle('Setelan (Kualitas & Kecepatan)').click();
  await expect(page.getByText('Pengaturan', { exact: true })).toBeVisible();
  await page.getByTitle('Setelan (Kualitas & Kecepatan)').click();
  for (const num of [2, 3, 4]) {
    const url = `https://media.example/${num}.webm`;
    await expect.poll(() => requests.includes(url)).toBe(true);
    if (num > 2) await expect.poll(() => standby.evaluate((v) => v.readyState)).toBeGreaterThanOrEqual(2);
    const prepared = await standby.elementHandle();
    const src = await prepared.getAttribute('src');
    await prepared.evaluate((v) => {
      v.dataset.emptied = '0';
      v.addEventListener('emptied', () => { v.dataset.emptied = '1'; }, { once: true });
    });
    if (num === 3) {
      await active.evaluate((v) => { v.currentTime = v.duration - 0.1; });
    } else {
      await page.getByTitle('Episode Berikutnya', { exact: true }).click();
    }
    await expect(page).toHaveURL(new RegExp(`episode_id=${num}`));
    await expect(active).toHaveAttribute('src', src);
    releaseDownload();
    await expect.poll(() => prepared.evaluate((v) =>
      v.isConnected && !v.hasAttribute('aria-hidden') && !v.paused && v.currentTime > 0
    )).toBe(true);
    expect(await prepared.getAttribute('data-emptied')).toBe('0');
    expect(requests.filter((value) => value === url)).toHaveLength(1);
    await prepared.dispose();
  }
});

test('offline TV shows the reason and automatically plays the next channel', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const requests = await mockApi(page, (id) => id === 'a' ? offline : playable);
  await media(page);
  await page.goto(watch());
  await expect(page).toHaveURL(/id=b/);
  await expect(page.getByRole('status')).toContainText('Beralih otomatis ke Channel B');
  await expect.poll(() => page.locator('video').evaluate((video) => video.currentTime)).toBeGreaterThan(0.1);
  expect(requests.slice(0, 2)).toEqual(['a', 'b']);
  expect(errors).toEqual([]);
});

test('all channels offline stops after one pass instead of looping', async ({ page }) => {
  const requests = await mockApi(page, () => offline);
  await page.goto(watch());
  await expect(page.getByRole('status')).toContainText('Semua saluran dalam daftar ini sudah dicoba');
  await page.waitForTimeout(1600);
  expect(requests).toEqual(['a', 'b', 'c']);
  await expect(page.getByText('Menghubungkan ke pemutar...')).toHaveCount(0);
});

test('failed source waits for the channel list before choosing the next channel', async ({ page }) => {
  await mockApi(page, (id) => id === 'a' ? offline : playable, { channelDelay: 1500 });
  await media(page);
  await page.goto(watch());
  await expect(page).toHaveURL(/id=b/);
});

test('a source request that never finishes times out and advances', async ({ page }) => {
  await mockApi(page, (id) => id === 'a' ? null : playable);
  await media(page);
  await page.goto(watch());
  await expect(page).toHaveURL(/id=b/, { timeout: 18000 });
  await expect(page.getByRole('status')).toContainText('tidak merespons tepat waktu');
});

test('buffering past the startup deadline advances to the next channel', async ({ page }) => {
  await mockApi(page, (id) => id === 'a' ? { success: true, data: { streams: [{ url: 'https://media.example/hanging.webm' }] } } : playable);
  await page.route('**/api/stream?**', (route) => {
    if (route.request().url().includes('hanging')) return;
    return route.fulfill({ contentType: 'video/webm', body: fixture });
  });
  await page.goto(watch());
  await expect(page).toHaveURL(/id=b/, { timeout: 18000 });
  await expect(page.getByRole('status')).toContainText('batas waktu');
});

test('autoplay rejection requests user input without marking TV offline', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException('Blocked', 'NotAllowedError'));
  });
  const requests = await mockApi(page, () => playable);
  await media(page);
  await page.goto(watch());
  await expect(page.getByText('Tekan Play untuk mulai menonton.')).toBeVisible();
  await page.waitForTimeout(13000);
  expect(requests).toEqual(['a']);
  await expect(page).toHaveURL(/id=a/);
  await expect(page.locator('.player-inline').getByRole('alert')).toHaveCount(0);
});

test('browser offline reports connection failure without cycling through channels', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => false }));
  const requests = await mockApi(page, () => offline);
  await page.goto(watch());
  await expect(page.locator('.player-inline').getByRole('alert')).toContainText('Koneksi internet terputus');
  await page.waitForTimeout(1200);
  expect(requests).toEqual(['a']);
});

test('video source fallback plays a second URL and speed changes do not refetch it', async ({ page }) => {
  const requests = await mockApi(page, () => ({ success: true, data: { streams: [
    { name: 'Broken', url: 'https://media.example/broken.webm' },
    { name: 'Working', url: 'https://media.example/test.webm' },
  ] } }));
  let mediaRequests = 0;
  await page.route('**/api/stream?**', (route) => {
    mediaRequests++;
    return route.request().url().includes('broken') ? route.fulfill({ status: 404, body: 'Offline' }) : route.fulfill({ contentType: 'video/webm', body: fixture });
  });
  await page.goto(watch('movie', false));
  await expect.poll(() => page.locator('video').evaluate((video) => video.currentTime)).toBeGreaterThan(0.1);
  await page.getByTitle('Setelan (Kualitas & Kecepatan)').click();
  await page.getByText('Kecepatan Putar', { exact: true }).click();
  await page.getByText('1.5x', { exact: true }).click();
  await expect.poll(() => page.locator('video').evaluate((video) => video.playbackRate)).toBe(1.5);
  expect(requests).toEqual(['movie']);
  expect(mediaRequests).toBe(2);
});

test('HTTP source errors can be retried without leaving stale media state', async ({ page }) => {
  const requests = await mockApi(page, (_, count) => count === 1 ? { success: false, error: 'Server sementara gagal' } : playable);
  await media(page);
  await page.goto(watch('movie', false));
  await expect(page.locator('.player-inline').getByRole('alert')).toContainText('Server sementara gagal');
  await page.getByRole('button', { name: 'Coba Lagi', exact: true }).click();
  await expect.poll(() => page.locator('video').evaluate((video) => video.currentTime)).toBeGreaterThan(0.1);
  expect(requests).toEqual(['movie', 'movie']);
  await expect(page.locator('.player-inline').getByRole('alert')).toHaveCount(0);
});

test('a movie that disconnects after presenting video reconnects at the same position', async ({ page }) => {
  await mockApi(page, () => playable);
  let mediaRequests = 0;
  await page.route('**/api/stream?**', (route) => {
    mediaRequests++;
    return route.fulfill({ contentType: 'video/webm', body: fixture });
  });
  await page.goto(watch('midstream-recovery', false));
  const video = page.locator('video');
  await expect.poll(() => video.evaluate((element) => element.currentTime)).toBeGreaterThan(0.5);
  const before = await video.evaluate((element) => element.currentTime);
  await video.evaluate((element) => element.dispatchEvent(new Event('error')));
  await expect.poll(() => mediaRequests).toBe(2);
  await expect.poll(() => video.evaluate((element) => element.currentTime)).toBeGreaterThan(before);
  await expect(page.locator('.player-inline').getByRole('alert')).toHaveCount(0);
});

test('blocked local storage does not prevent home navigation', async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.getItem = () => { throw new DOMException('Blocked', 'SecurityError'); };
    Storage.prototype.setItem = () => { throw new DOMException('Blocked', 'SecurityError'); };
  });
  await mockApi(page, () => playable);
  await media(page);
  await page.goto('/');
  await page.getByTitle('Channel A', { exact: true }).click();
  await expect(page).toHaveURL(/\/watch\?/);
});

test('a loaded external player is not falsely reported as unresponsive', async ({ page }) => {
  await mockApi(page, () => ({ success: true, data: { streams: [{ format: 'iframe', url: 'https://media.example/embed/test' }] } }));
  await page.route('https://media.example/embed/test', (route) => route.fulfill({ contentType: 'text/html', body: '<p>External player loaded</p>' }));
  await page.goto(watch('movie', false));
  await expect(page.frameLocator('iframe').getByText('External player loaded')).toBeVisible();
  await page.waitForTimeout(13000);
  await expect(page.getByText(/Pemutar eksternal belum merespons/)).toHaveCount(0);
});

test.describe('NgeFilm touch playback', () => {
  test.use({ hasTouch: true });

  test('RCTI+ embeds load without a referrer that triggers their 404 page', async ({ page }) => {
    await mockApi(page, () => ({ success: true, data: { streams: [
      { format: 'iframe', url: 'https://embed.rctiplus.com/live/gtv/inewsid' },
    ] } }));
    await page.route('https://embed.rctiplus.com/live/gtv/inewsid', (route) => {
      const blocked = Boolean(route.request().headers().referer);
      return route.fulfill({
        status: blocked ? 404 : 200,
        contentType: 'text/html',
        body: blocked ? '<h1>404</h1>' : '<p>GTV player loaded</p>',
      });
    });
    await page.goto('/watch?model_id=NgeFilm21&id=gtv&type=live');
    await expect(page.frameLocator('iframe').getByText('GTV player loaded')).toBeVisible();
  });

  for (const action of ['device close', 'home link']) {
    test(`${action} returns to NgeFilm after the embed adds history`, async ({ page }) => {
      if (action === 'home link') await page.addInitScript(() => { delete window.CloseWatcher; });
      await mockApi(page, () => ({ success: true, data: { streams: [
        { format: 'iframe', url: 'https://media.example/embed/movie' },
      ] } }));
      await page.route('**/api/catalog/sources', (route) => route.fulfill({
        json: { success: true, data: [{ id: 'NgeFilm21', name: 'NgeFilm21' }] },
      }));
      await page.route('https://media.example/embed/movie', (route) => route.fulfill({
        contentType: 'text/html',
        body: '<button onclick="history.pushState(null,\'\',\'#play\'); this.textContent=\'Playing\'">Play</button>',
      }));
      await page.goto('/watch?model_id=NgeFilm21&id=movie&type=movie');
      const play = page.frameLocator('iframe').getByRole('button');
      await play.tap();
      await expect(play).toHaveText('Playing');
      const link = page.getByRole('link', { name: 'Kembali ke beranda' });
      if (action === 'device close') {
        await link.focus();
        await page.keyboard.press('Escape');
      } else {
        await link.tap();
      }
      await expect(page).toHaveURL(/\/\?server=NgeFilm21(?:&|$)/);
      await expect(page.locator('iframe')).toHaveCount(0);
    });
  }

  test('tapping play blocks popups and redirects on both servers', async ({ page, context }) => {
    const streams = [1, 2].map((n) => ({
      format: 'iframe', url: `https://media.example/embed/${n}`, name: `Server ${n}`,
    }));
    await mockApi(page, () => ({ success: true, data: { streams } }));
    await context.route('https://ads.example/**', (route) => route.fulfill({ body: '' }));
    await page.route('https://media.example/movie.webm', (route) =>
      route.fulfill({ contentType: 'video/webm', body: fixture }));
    await page.route('https://media.example/embed/*', (route) => route.fulfill({
      contentType: 'text/html',
      body: `<body style="display:grid;place-items:center;height:90vh">
        <video src="/movie.webm" muted playsinline hidden></video>
        <button>Putar</button>
        <script>
          document.querySelector('button').onclick = function () {
            this.dataset.popup = window.open('https://ads.example/popup') ? 'opened' : 'blocked';
            try { top.location.href = 'https://ads.example/redirect'; } catch {}
            document.querySelector('video').play();
          };
        </script></body>`,
    }));

    const path = '/watch?model_id=NgeFilm21&id=movie&type=movie';
    await page.goto(path);
    for (const stream of streams) {
      if (stream !== streams[0]) await page.getByRole('button', { name: stream.name, exact: true }).tap();
      await expect(page.locator('iframe')).toHaveAttribute('src', stream.url);
      const frame = page.frameLocator('iframe');
      const play = frame.getByRole('button', { name: 'Putar' });
      await play.tap();
      await expect(play).toHaveAttribute('data-popup', 'blocked');
      await expect.poll(() => frame.locator('video').evaluate((v) => v.currentTime)).toBeGreaterThan(0);
      await expect(page).toHaveURL(path);
      expect(context.pages()).toHaveLength(1);
    }
  });
});

test('home link returns to the current source', async ({ page }) => {
  await mockApi(page, () => playable);
  await page.goto('/watch?model_id=PineDrama&id=movie&type=movie');
  const link = page.getByRole('link', { name: 'Kembali ke beranda' });
  await expect(link).toHaveAttribute('href', '/?server=PineDrama');
});

test('subtitle sync can be delayed and remains saved for the movie', async ({ page }) => {
  await mockApi(page, () => ({ success: true, data: {
    streams: [{ url: 'https://media.example/test.webm', format: 'webm' }],
    subtitles: [{ name: 'Indonesia', url: 'https://media.example/id.vtt' }],
  } }));
  await page.route('**/api/stream?**', (route) => {
    const target = new URL(route.request().url()).searchParams.get('url');
    return target?.endsWith('/id.vtt')
      ? route.fulfill({ contentType: 'text/vtt', body: 'WEBVTT\n\n00:00.000 --> 00:30.000\nHalo' })
      : route.fulfill({ contentType: 'video/webm', body: fixture });
  });
  await page.goto(watch('subtitle-sync', false));
  await expect(page.getByText('Halo', { exact: true })).toBeVisible();
  await page.getByTitle('Subtitle (CC)').click();
  await page.getByRole('button', { name: 'Lebih lambat +0,5' }).click();
  await page.getByRole('button', { name: 'Lebih lambat +0,5' }).click();
  await expect(page.getByRole('button', { name: /\+1\.0 dtk · Reset/ })).toBeVisible();
  await page.reload();
  await page.getByTitle('Subtitle (CC)').click();
  await expect(page.getByRole('button', { name: /\+1\.0 dtk · Reset/ })).toBeVisible();
});

test('a movie with dubbed versions keeps the audio sidebar without fake episodes', async ({ page }) => {
  await mockApi(page, () => playable, { detail: {
    title: 'Street Fighter', type: 'movie', seasons: [], genres: ['Action'],
    versions: [
      { id: 'street', name: 'Original Audio', original: true },
      { id: 'street-hi', name: 'Hindi dub', language: 'hi' },
      { id: 'street-es', name: 'esla dub', language: 'esla' },
    ],
  } });
  await media(page);
  await page.goto(watch('street', false));
  await expect(page.getByText('Audio', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Original' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hindi' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'esla' })).toBeVisible();
  await expect(page.getByText('Daftar Episode', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Film', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Hindi' }).click();
  await expect(page).toHaveURL(/id=street-hi/);
  await expect(page.getByRole('button', { name: 'Hindi' })).toBeDisabled();
});
