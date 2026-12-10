import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEpisodePreloadStore,
  episodeCacheKey,
  orderStreams,
  pickInitialStream,
  shouldPreloadVideoMedia,
  shouldWarmHlsManifest,
} from '../src/lib/episode-preload.js';

test('createEpisodePreloadStore deduplicates in-flight calls, respects TTL, LRU eviction and invalidation', async () => {
  const store = createEpisodePreloadStore({ ttlMs: 5000, maxEntries: 2 });
  let fetchCount = 0;
  let resolvePending;
  const pendingPromise = new Promise((resolve) => {
    resolvePending = resolve;
  });

  const key1 = episodeCacheKey('PineDrama', 'drama-1', 'en:1');
  const firstCall = store.fetchOrGet(key1, () => {
    fetchCount++;
    return pendingPromise;
  });
  const secondCall = store.fetchOrGet(key1, () => {
    fetchCount++;
    return Promise.resolve({ streams: [{ url: 'https://example.com/other.mp4' }] });
  });

  assert.ok(store.getInFlight(key1));
  assert.equal(fetchCount, 1);

  resolvePending({ streams: [{ url: 'https://example.com/ep1.mp4', format: 'mp4' }], subtitles: [] });
  const [res1, res2] = await Promise.all([firstCall, secondCall]);
  assert.equal(res1.streams[0].url, 'https://example.com/ep1.mp4');
  assert.equal(res2.streams[0].url, 'https://example.com/ep1.mp4');
  assert.equal(store.getInFlight(key1), null);

  // Cache hit within TTL does not invoke fetcher
  await store.fetchOrGet(key1, () => {
    fetchCount++;
    return Promise.resolve({ streams: [] });
  });
  assert.equal(fetchCount, 1);

  // Empty streams are not cached
  const emptyKey = episodeCacheKey('PineDrama', 'drama-1', 'en:empty');
  await store.fetchOrGet(emptyKey, async () => ({ streams: [], subtitles: [] }));
  assert.equal(store.get(emptyKey), null);

  // LRU eviction keeps maxEntries=2; reading key1 refreshes it before inserting key2 & key3
  const key2 = episodeCacheKey('PineDrama', 'drama-1', 'en:2');
  const key3 = episodeCacheKey('PineDrama', 'drama-1', 'en:3');
  store.set(key2, { streams: [{ url: 'https://example.com/ep2.mp4' }] });
  assert.ok(store.get(key1)); // Refresh key1
  store.set(key3, { streams: [{ url: 'https://example.com/ep3.mp4' }] });
  assert.ok(store.get(key1));
  assert.equal(store.get(key2), null);
  assert.ok(store.get(key3));

  // Explicit TTL expiry
  const now = Date.now();
  store.set('ttl-key', { streams: [{ url: 'https://example.com/ttl.mp4' }] }, now);
  assert.ok(store.get('ttl-key', now + 4000));
  assert.equal(store.get('ttl-key', now + 6000), null);

  // Invalidation forces fresh fetch
  store.invalidate(key1);
  assert.equal(store.get(key1), null);

  // Subtitle cache bounds & get/set
  store.setSubtitle('/api/stream?url=sub1', 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.000\nHalo');
  assert.ok(store.getSubtitle('/api/stream?url=sub1').includes('Halo'));
  store.setSubtitle('/api/stream?url=sub2', 'sub2');
  store.setSubtitle('/api/stream?url=sub3', 'sub3');
  assert.equal(store.getSubtitle('/api/stream?url=sub1'), null);
  assert.equal(store.getSubtitle('/api/stream?url=sub3'), 'sub3');
});

test('stream ordering, initial stream selection and preload eligibility match playback constraints', () => {
  const ordered = orderStreams([
    { url: 'https://example.com/embed', format: 'iframe' },
    { url: 'https://example.com/master.m3u8', format: 'hls', name: '720p' },
    { url: 'https://example.com/video.mp4', format: 'mp4', name: '480p' },
  ]);
  assert.deepEqual(ordered.map((s) => s.format), ['mp4', 'hls', 'iframe']);

  const picked = pickInitialStream(ordered, {
    preference: { mode: 'manual', height: 720, url: 'https://example.com/master.m3u8' },
    hevcSupported: true,
    isLive: false,
  });
  assert.equal(picked.usedManual, true);
  assert.equal(picked.stream.url, 'https://example.com/master.m3u8');

  assert.equal(shouldPreloadVideoMedia({ url: 'https://v.pinedrama.com/ep1.mp4', format: 'mp4' }), true);
  assert.equal(shouldPreloadVideoMedia({ url: 'https://cdn.example/v.mp4', audioUrl: 'https://cdn.example/a.mp4' }), false);
  assert.equal(shouldPreloadVideoMedia({ url: 'https://cdn.example/v.mp4', isDrm: true }), false);
  assert.equal(shouldPreloadVideoMedia({ url: 'https://cdn.example/v.mp4', headers: { 'x-transcode': 'h264' } }), false);
  assert.equal(shouldPreloadVideoMedia({ url: 'https://cdn.example/master.m3u8', format: 'hls' }), false);

  assert.equal(shouldWarmHlsManifest({ url: 'https://cdn.example/master.m3u8', format: 'hls' }), true);
  assert.equal(shouldWarmHlsManifest({ url: 'https://cdn.example/master.m3u8', format: 'hls', headers: { 'x-transcode-format': 'hls' } }), false);
  assert.equal(shouldWarmHlsManifest({ url: 'https://v.pinedrama.com/ep1.mp4', format: 'mp4' }), false);
});
