import { test, expect } from '@playwright/test';

const sources = ['NgeFilm21', 'DubbIndo', 'PineDrama'].map((id) => ({ id, name: id }));
const categories = (id) => [{ id: 'latest', name: 'Terbaru' }, { id: `${id}-other`, name: `${id} lainnya` }];
const videos = (id, category = 'latest', page = 1) => Array.from({ length: 12 }, (_, index) => ({
  id: `${category}-${page}-${index}`, modelId: id, title: `${id} ${category} ${page} film ${index}`, type: 'movie',
}));

async function mockCatalog(page, handler = () => undefined) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/catalog/**', async (route) => {
    const url = new URL(route.request().url());
    const custom = await handler(route, url);
    if (custom === true) return;
    const id = url.searchParams.get('model_id');
    const name = url.pathname.split('/').at(-1);
    const json = { success: true };
    if (name === 'sources') json.data = sources;
    if (name === 'categories') json.data = categories(id);
    if (name === 'videos') {
      json.videos = videos(id, url.searchParams.get('category_id'), Number(url.searchParams.get('page')));
      json.hasMore = true;
    }
    await route.fulfill({ json });
  });
}

test('opening the homepage without a server selection defaults to NgeFilm', async ({ page }) => {
  await mockCatalog(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'NgeFilm21 latest 1 film 0', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'NgeFilm21', exact: true })).toBeDisabled();
  await expect(page).toHaveURL(/server=NgeFilm21/);
});

test('a source-specific homepage URL opens that source', async ({ page }) => {
  await mockCatalog(page);
  await page.goto('/?server=PineDrama');
  await expect(page.getByRole('heading', { name: 'PineDrama latest 1 film 0', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'PineDrama', exact: true })).toBeDisabled();
});

test('switching servers and categories replaces cards and resets pagination', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCatalog(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'NgeFilm21 latest 1 film 0', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'DubbIndo', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'DubbIndo latest 1 film 0', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^NgeFilm21/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'DubbIndo lainnya', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'DubbIndo DubbIndo-other 1 film 0', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Muat Lebih Banyak', exact: true }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('heading', { name: 'DubbIndo DubbIndo-other 2 film 0', exact: true })).toBeAttached();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: 'Terbaru', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'DubbIndo latest 1 film 0', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'DubbIndo DubbIndo-other 2 film 0', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a newer server selection wins while the previous categories are pending', async ({ page }) => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  let started;
  const requested = new Promise((resolve) => { started = resolve; });
  await mockCatalog(page, async (_, url) => {
    if (url.pathname.endsWith('/categories') && url.searchParams.get('model_id') === 'DubbIndo') {
      started();
      await pending;
    }
  });
  await page.goto('/');
  await expect(page.getByRole('heading').first()).toBeVisible();
  await page.getByRole('button', { name: 'DubbIndo', exact: true }).click();
  await requested;
  await page.getByRole('button', { name: 'PineDrama', exact: true }).click();
  release();
  await expect(page.getByRole('button', { name: 'PineDrama', exact: true })).toBeDisabled();
  await expect(page.getByRole('heading', { name: 'PineDrama latest 1 film 0', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'PineDrama lainnya', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/server=PineDrama/);
});

test('failed pagination preserves existing cards and retries the same next page', async ({ page }) => {
  let attempts = 0;
  await mockCatalog(page, async (route, url) => {
    if (url.pathname.endsWith('/videos') && url.searchParams.get('page') === '2') {
      attempts++;
      if (attempts === 1) {
        await route.fulfill({ status: 503, json: { success: false, error: 'Koneksi sementara gagal' } });
        return true;
      }
    }
  });
  await page.goto('/');
  const first = page.getByRole('heading', { name: 'NgeFilm21 latest 1 film 0', exact: true });
  await expect(first).toBeVisible();
  await page.getByRole('button', { name: 'Muat Lebih Banyak', exact: true }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Koneksi sementara gagal');
  await expect(first).toBeAttached();
  await page.getByRole('button', { name: 'Coba Muat Lagi', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'NgeFilm21 latest 2 film 0', exact: true })).toBeAttached();
  expect(attempts).toBe(2);
  await expect(first).toBeAttached();
});

test('catalog routes send query-aware CDN headers on success and validation errors', async ({ request }) => {
  const ngefilm = await request.get('/api/catalog/categories?model_id=NgeFilm21');
  const dubbindo = await request.get('/api/catalog/categories?model_id=DubbIndo');
  expect(ngefilm.ok()).toBe(true);
  expect(dubbindo.ok()).toBe(true);
  expect(ngefilm.headers()['netlify-vary']).toBe('query');
  expect(dubbindo.headers()['netlify-vary']).toBe('query');
  expect((await ngefilm.json()).data).not.toEqual((await dubbindo.json()).data);
  for (const path of [
    '/api/catalog/categories', '/api/catalog/videos?model_id=DubbIndo&page=0',
    '/api/catalog/detail?model_id=PineDrama', '/api/catalog/search?q=test&page=0',
    '/api/cineflow/categories',
  ]) {
    const response = await request.get(path);
    expect(response.status()).toBe(400);
    expect(response.headers()['cache-control']).toBe('no-store');
    expect(response.headers()['netlify-vary']).toBe('query');
  }
});
