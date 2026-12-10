import { initialQuality } from './adaptive-quality.js';
import { fetchJson } from './http.js';
import { normalizeSources, streamKind } from './playback.js';
import { playbackSource, sourceResolution } from './transcode-sources.js';

const STREAM_KIND_RANK = { file: 0, hls: 1, dash: 2, iframe: 3 };

/**
 * Build a stable cache key for an episode source lookup.
 */
export function episodeCacheKey(modelId, videoId, episodeId) {
  return `${modelId || ''}:${videoId || ''}:${episodeId ?? ''}`;
}

/**
 * Sort normalized streams so direct progressive files and HLS precede DASH and iframes.
 */
export function orderStreams(streams = []) {
  return [...streams].sort((a, b) => (STREAM_KIND_RANK[streamKind(a)] ?? 99) - (STREAM_KIND_RANK[streamKind(b)] ?? 99));
}

/**
 * Pick the initial stream using the same preference and adaptive rules as VideoPlayer.
 */
export function pickInitialStream(
  orderedStreams = [],
  { preference = null, hevcSupported = false, connection = null, isLive = false } = {}
) {
  if (!Array.isArray(orderedStreams) || orderedStreams.length === 0) return null;
  const manual =
    preference?.mode === 'manual' &&
    orderedStreams.find((stream) =>
      preference.height ? sourceResolution(stream) === preference.height :
        (preference.name ? stream.name === preference.name : stream.url === preference.url)
    );
  const chosen = manual || (isLive ? orderedStreams[0] : initialQuality(orderedStreams, connection, hevcSupported));
  if (!chosen) return null;
  return {
    stream: playbackSource(chosen, hevcSupported),
    usedManual: Boolean(manual),
  };
}

export function lowerQualityStream(stream, size, width, height) {
  const shortEdge = Math.min(width, height);
  if (!stream?.allowLowerQualities || ![360, 480, 720].includes(size) || size >= shortEdge) return null;
  const outputHeight = 2 * Math.round(size * height / shortEdge / 2);
  return { ...stream, resolution: size, name: `${size}p`, format: 'hls',
    headers: { ...stream.headers, 'x-transcode': 'h264', 'x-transcode-format': 'hls',
      'x-transcode-height': String(outputHeight) } };
}

/**
 * Progressive file streams (without separate audio, DRM, or server transcode) can be pre-buffered
 * in an off-DOM <video> element so Chromium caches the initial media chunks.
 */
export function shouldPreloadVideoMedia(stream) {
  if (!stream) return false;
  if (streamKind(stream) !== 'file') return false;
  if (stream.audioUrl || stream.isDrm || stream.drm) return false;
  if (stream.headers?.['x-transcode'] === 'h264') return false;
  if (stream.headers?.['x-transcode-format'] === 'hls') return false;
  return true;
}

/**
 * Non-transcoded HLS playlists can have their manifest warmed via fetch without creating extra Hls instances.
 */
export function shouldWarmHlsManifest(stream) {
  if (!stream) return false;
  if (streamKind(stream) !== 'hls') return false;
  return stream.headers?.['x-transcode-format'] !== 'hls';
}

/**
 * Bounded LRU + TTL store for preloaded episode sources, in-flight requests, and subtitle text.
 */
export function createEpisodePreloadStore({ ttlMs = 180000, maxEntries = 12 } = {}) {
  const entries = new Map();
  const inFlight = new Map();
  const subtitles = new Map();

  function get(key, now = Date.now()) {
    const entry = entries.get(key);
    if (!entry) return null;
    if (now - entry.fetchedAt > ttlMs) {
      entries.delete(key);
      return null;
    }
    // Refresh LRU order on read
    entries.delete(key);
    entries.set(key, entry);
    return entry;
  }

  function set(key, data, now = Date.now()) {
    if (!data || !Array.isArray(data.streams) || data.streams.length === 0) return;
    entries.delete(key);
    while (entries.size >= maxEntries) {
      const oldestKey = entries.keys().next().value;
      entries.delete(oldestKey);
    }
    entries.set(key, { data, fetchedAt: now });
  }

  function getInFlight(key) {
    return inFlight.get(key) || null;
  }

  async function fetchOrGet(key, fetcher) {
    const cached = get(key);
    if (cached) return cached.data;

    const pending = inFlight.get(key);
    if (pending) return pending;

    const promise = (async () => {
      try {
        const data = await fetcher();
        set(key, data);
        return data;
      } finally {
        if (inFlight.get(key) === promise) {
          inFlight.delete(key);
        }
      }
    })();

    inFlight.set(key, promise);
    return promise;
  }

  function invalidate(key) {
    entries.delete(key);
    inFlight.delete(key);
  }

  function getSubtitle(url, now = Date.now()) {
    const entry = subtitles.get(url);
    if (!entry) return null;
    if (now - entry.fetchedAt > ttlMs) {
      subtitles.delete(url);
      return null;
    }
    subtitles.delete(url);
    subtitles.set(url, entry);
    return entry.text;
  }

  function setSubtitle(url, text, now = Date.now()) {
    if (!url || typeof text !== 'string') return;
    subtitles.delete(url);
    while (subtitles.size >= maxEntries) {
      const oldestKey = subtitles.keys().next().value;
      subtitles.delete(oldestKey);
    }
    subtitles.set(url, { text, fetchedAt: now });
  }

  function clear() {
    entries.clear();
    inFlight.clear();
    subtitles.clear();
  }

  return {
    get,
    set,
    getInFlight,
    fetchOrGet,
    invalidate,
    getSubtitle,
    setSubtitle,
    clear,
  };
}

export const episodePreloadStore = createEpisodePreloadStore();

/**
 * Prefetch and normalize `/api/catalog/source` for an episode into the preload store.
 * Speculative callers can pass `{ swallowErrors: true }` or ignore the promise rejection.
 */
export async function prefetchEpisodeCatalogSource(
  video,
  episode,
  { store = episodePreloadStore, signal, timeoutMs = 30000 } = {}
) {
  if (!video?.modelId || !video?.id) return null;
  const key = episodeCacheKey(video.modelId, video.id, episode?.id);
  return store.fetchOrGet(key, async () => {
    const params = new URLSearchParams({ model_id: video.modelId, id: video.id });
    if (episode?.id != null) params.set('episode_id', episode.id);
    const json = await fetchJson(`/api/catalog/source?${params}`, {
      signal,
      timeoutMs,
    });
    return normalizeSources(json.data);
  });
}
