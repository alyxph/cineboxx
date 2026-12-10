import { normalizeSources } from '../playback.js';
import { isHlsPlaybackAvailable } from '../hls-gateway.js';
import { extractReleaseSortScore, sortVideosByNewest } from '../search-filters.js';

const BASE_URL = 'https://www.dubbindo.site';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const REQUEST_TIMEOUT_MS = 12000;

const CATEGORIES = [
  { id: 'latest', name: 'Terbaru' },
  { id: 'film-indo', name: 'Film Indonesia' },
  { id: 'trending', name: 'Trending' },
  { id: 'top', name: 'Terpopuler' },
  { id: '1', name: 'Film Movie' },
  { id: '3', name: 'TV Series' },
  { id: '4', name: 'Anime Movie' },
  { id: '5', name: 'Anime Series' },
  { id: 'other', name: 'Lainnya' },
];

const globalState =
  globalThis.__dubbindoState ||
  (globalThis.__dubbindoState = {
    cache: new Map(),
    inFlight: new Map(),
  });

const cache = globalState.cache;
const inFlight = globalState.inFlight;

function getCached(key) {
  const item = cache.get(key);
  if (!item) return null;
  if (Date.now() > item.expiry) {
    cache.delete(key);
    return null;
  }
  return item.value;
}

function setCached(key, value, ttlSeconds = 300) {
  if (cache.size >= 500 && !cache.has(key)) {
    cache.delete(cache.keys().next().value);
  }
  cache.set(key, {
    value,
    expiry: Date.now() + ttlSeconds * 1000,
  });
}

async function dedupe(key, fn) {
  const cached = getCached(key);
  if (cached !== null) return cached;
  if (inFlight.has(key)) return inFlight.get(key);

  const promise = (async () => {
    try {
      return await fn();
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, promise);
  return promise;
}

export function decodeHtmlEntities(text) {
  return String(text || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/[\u200b\u200c\u200d\u2063\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseIsoVideoDuration(raw) {
  const match = String(raw || '').match(/T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
  if (!match) return null;
  const hours = Number(match[1] || 0);
  const minutes = Number(match[2] || 0);
  const seconds = Number(match[3] || 0);
  if (!hours && !minutes && !seconds) return null;
  if (hours > 0 && minutes > 0) return `${hours}j ${minutes}m`;
  if (hours > 0) return `${hours}j`;
  if (minutes > 0) return `${minutes}m`;
  return `${seconds}d`;
}

function parseTagAttrs(attrText) {
  const attrs = {};
  const re = /([a-z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  let match;
  while ((match = re.exec(attrText)) !== null) {
    attrs[match[1].toLowerCase()] = decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

function parseMetaContent(html, attrName, attrValue) {
  const re = new RegExp(
    `<meta[^>]+${attrName}=["']${attrValue}["'][^>]+content=["']([^"']*)["']`,
    'i'
  );
  const match = html.match(re);
  if (match) return decodeHtmlEntities(match[1]);

  const reverseRe = new RegExp(
    `<meta[^>]+content=["']([^"']*)["'][^>]+${attrName}=["']${attrValue}["']`,
    'i'
  );
  const reverseMatch = html.match(reverseRe);
  return reverseMatch ? decodeHtmlEntities(reverseMatch[1]) : '';
}

function absUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    return new URL(raw, BASE_URL).href;
  } catch {
    return '';
  }
}

function isSeriesEntry(title, categoryId = '') {
  if (categoryId === '3' || categoryId === '5') return true;
  return /\b(?:ep(?:isode|s)?\.?\s*\d+|s\d{1,2}\s*e\d{1,2}|e\d{1,3}\s*[-–]\s*\d{1,3}|season\s*\d+)\b/i.test(String(title || ''));
}

export function isDubbIndoDubTag(title) {
  return /\b(?:dub(?:bing)?\s*indo(?:nesia)?|indo(?:nesian)?\s*dub|sulih\s*suara(?:\s*indo(?:nesia)?)?|sub(?:title)?\s*indo(?:nesia)?)\b/i.test(
    String(title || '')
  );
}

export function isDubbIndoIndonesianFilmCard(video) {
  if (!video?.title) return false;
  if (video.type === 'series') return false;
  if (isDubbIndoDubTag(video.title)) return false;
  if (/\bofficial\s+trailer\b/i.test(video.title)) return false;
  return true;
}

export function parseDubbIndoCards(html, categoryId = '') {
  const videos = [];
  const seen = new Set();

  const pushCard = (slug, title, poster, duration = '') => {
    const cleanSlug = decodeHtmlEntities(slug).replace(/^\/+|\/+$/g, '');
    if (!cleanSlug || seen.has(cleanSlug)) return;
    seen.add(cleanSlug);
    const cleanTitle = decodeHtmlEntities(title) || cleanSlug;
    const item = {
      id: cleanSlug,
      title: cleanTitle,
      poster: absUrl(poster),
      type: isSeriesEntry(cleanTitle, categoryId) ? 'series' : 'movie',
      modelId: 'DubbIndo',
    };
    if (duration) item.duration = duration;
    videos.push(item);
  };

  const thumbBlockRe = /<div\b[^>]*class=["'][^"']*video-thumb[^"']*["'][^>]*>([\s\S]*?)(?=<div\b[^>]*class=["'][^"']*video-title[^"']*["']|<div\b[^>]*class=["'][^"']*video-thumb[^"']*["']|$)/gi;
  let blockMatch;
  while ((blockMatch = thumbBlockRe.exec(html)) !== null) {
    const block = blockMatch[1];
    const linkMatch = block.match(/<a\b[^>]+href=["'](?:https?:\/\/www\.dubbindo\.site)?\/watch\/([^"/?#]+)["'][^>]*>/i);
    if (!linkMatch) continue;
    const imgMatch = block.match(/<img\b([^>]*)>/i);
    const imgAttrs = imgMatch ? parseTagAttrs(imgMatch[1]) : {};
    const durMatch = block.match(/<div\b[^>]*class=["'][^"']*video-duration[^"']*["'][^>]*>([^<]+)<\/div>/i);
    pushCard(linkMatch[1], imgAttrs.alt || '', imgAttrs.src || '', durMatch ? decodeHtmlEntities(durMatch[1]) : '');
  }

  if (videos.length === 0) {
    const fallbackRe = /<a\b[^>]+href=["'](?:https?:\/\/www\.dubbindo\.site)?\/watch\/([^"/?#]+)["'][^>]*>\s*<img\b([^>]*)>/gi;
    let match;
    while ((match = fallbackRe.exec(html)) !== null) {
      const imgAttrs = parseTagAttrs(match[2]);
      pushCard(match[1], imgAttrs.alt || '', imgAttrs.src || '');
    }
  }

  return videos;
}

function parseJsonLdVideo(html) {
  const re = /<script\b[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (parsed && (parsed.subjectOf || parsed.name)) return parsed;
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return null;
}

function parseResolutionNumber(attrs, url) {
  for (const candidate of [attrs.label, attrs['data-quality'], attrs.title, attrs.res, attrs.size]) {
    const m = String(candidate || '').match(/(\d{3,4})p?/i);
    if (m) return Number(m[1]);
  }
  const urlMatch = String(url || '').match(/_(2160|1440|1080|720|480|360|240)p_/i);
  return urlMatch ? Number(urlMatch[1]) : 0;
}

export function parseDubbIndoWatchPage(html, id) {
  const ld = parseJsonLdVideo(html);
  const title =
    decodeHtmlEntities(ld?.name) ||
    decodeHtmlEntities(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]) ||
    parseMetaContent(html, 'property', 'og:title') ||
    parseMetaContent(html, 'name', 'title') ||
    decodeHtmlEntities(html.match(/<title>([^<]+)<\/title>/i)?.[1]) ||
    String(id);

  const bodyDescMatch = html.match(/<div\b[^>]*class=["'][^"']*watch-video-description[^"']*["'][^>]*>\s*<p[^>]*>([\s\S]*?)<\/p>/i);
  const synopsis =
    decodeHtmlEntities(ld?.subjectOf?.description) ||
    decodeHtmlEntities(bodyDescMatch?.[1]?.replace(/<[^>]+>/g, ' ')) ||
    parseMetaContent(html, 'name', 'description') ||
    'Tidak ada sinopsis.';

  const ldImage = Array.isArray(ld?.image) ? ld.image[0] : ld?.image;
  const poster = absUrl(ldImage || parseMetaContent(html, 'property', 'og:image') || '');

  const titleYear = title.match(/\b(19\d{2}|20\d{2})\b/)?.[1] || null;
  const uploadYear = String(ld?.subjectOf?.uploadDate || '').match(/\b(19\d{2}|20\d{2})\b/)?.[1] || null;
  const year = titleYear || uploadYear;
  const duration = parseIsoVideoDuration(ld?.subjectOf?.duration);

  const genres = [];
  const descIdx = html.indexOf('watch-video-description');
  if (descIdx > 0) {
    const catSlice = html.slice(Math.max(0, descIdx - 700), descIdx);
    const catRe = /href=["'](?:https?:\/\/www\.dubbindo\.site)?\/videos\/category\/[^"']+["'][^>]*>([^<]+)<\/a>/gi;
    let catMatch;
    while ((catMatch = catRe.exec(catSlice)) !== null) {
      const label = decodeHtmlEntities(catMatch[1]);
      if (label && !genres.includes(label)) genres.push(label);
    }
  }
  if (genres.length === 0) genres.push('Dubbing Indonesia');

  const rawStreams = [];
  const seenUrls = new Set();
  const subtitles = [];

  const videoBlockMatch = html.match(/<video\b[^>]*>([\s\S]*?)<\/video>/i);
  if (videoBlockMatch) {
    const videoInner = videoBlockMatch[1];
    const sourceRe = /<source\b([^>]*)>/gi;
    let srcMatch;
    while ((srcMatch = sourceRe.exec(videoInner)) !== null) {
      const attrs = parseTagAttrs(srcMatch[1]);
      const url = absUrl(attrs.src);
      if (!url || seenUrls.has(url)) continue;
      seenUrls.add(url);

      const resolution = parseResolutionNumber(attrs, url);
      const isHls = /\.m3u8($|\?)/i.test(url) || /mpegurl/i.test(attrs.type || '');
      const label = attrs.label || attrs['data-quality'] || attrs.title || (resolution ? `${resolution}p` : 'Normal (MP4)');
      rawStreams.push({
        url,
        name: resolution && !/\d+p/i.test(label) ? `${label} (${resolution}p)` : label,
        format: isHls ? 'hls' : 'mp4',
        ...(resolution ? { resolution } : {}),
        headers: {
          Referer: `${BASE_URL}/`,
          'User-Agent': BROWSER_UA,
        },
      });
    }

    const trackRe = /<track\b([^>]*)>/gi;
    let trackMatch;
    while ((trackMatch = trackRe.exec(videoInner)) !== null) {
      const attrs = parseTagAttrs(trackMatch[1]);
      const url = absUrl(attrs.src);
      if (!url) continue;
      subtitles.push({
        url,
        name: attrs.label || attrs.srclang || 'Indonesia',
        headers: {
          Referer: `${BASE_URL}/`,
          'User-Agent': BROWSER_UA,
        },
      });
    }
  }

  let requiresSubscription = false;
  if (rawStreams.length === 0) {
    const playerIdx = html.indexOf('player-video');
    if (playerIdx >= 0) {
      const playerSlice = html.slice(playerIdx, playerIdx + 2500);
      const iframeMatch = playerSlice.match(/<iframe\b[^>]+src=["'](https?:\/\/[^"']+)["']/i);
      if (iframeMatch) {
        rawStreams.push({
          url: decodeHtmlEntities(iframeMatch[1]),
          name: 'Embed',
          format: 'iframe',
        });
      } else if (/(?:please\s+subscribe|subscribe\s+to\s+watch|login\s+to\s+watch|purchase|rent)/i.test(playerSlice)) {
        requiresSubscription = true;
      }
    }
  }

  rawStreams.sort((a, b) => (Number(b.resolution) || 0) - (Number(a.resolution) || 0));

  if (rawStreams.length === 1 && rawStreams[0].format !== 'iframe') {
    rawStreams[0].allowLowerQualities = isHlsPlaybackAvailable();
  }

  const isSeries =
    genres.some((g) => /\bseries\b/i.test(g)) ||
    isSeriesEntry(title);

  const detail = {
    id: String(id),
    modelId: 'DubbIndo',
    title,
    synopsis,
    poster,
    type: isSeries ? 'series' : 'movie',
    rating: null,
    year,
    duration,
    genres,
    versions: [
      {
        id: String(id),
        language: 'id',
        name: 'Indonesia (Dub)',
        dub: true,
      },
    ],
    seasons: [],
    playId: String(id),
  };

  const source = normalizeSources({
    streams: rawStreams,
    subtitles,
  });

  return { detail, source, requiresSubscription };
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await res.text();
  return { status: res.status, ok: res.ok, text };
}

export async function getDubbIndoCategories() {
  return CATEGORIES;
}

function buildListingUrl(categoryId, page) {
  const cleanCat = String(categoryId || 'latest').trim() || 'latest';
  if (cleanCat === 'film-indo') {
    return `${BASE_URL}/videos/category/1/sub__701?page_id=${page}`;
  }
  if (cleanCat === 'latest' || cleanCat === 'trending' || cleanCat === 'top') {
    return `${BASE_URL}/videos/${cleanCat}?page_id=${page}`;
  }
  return `${BASE_URL}/videos/category/${encodeURIComponent(cleanCat)}?page_id=${page}`;
}

async function filterPlayableDubbIndoVideos(videos, concurrency = 8) {
  if (!Array.isArray(videos) || videos.length === 0) return [];
  const keep = new Array(videos.length).fill(false);
  let cursor = 0;

  const worker = async () => {
    while (cursor < videos.length) {
      const idx = cursor++;
      const video = videos[idx];
      if (!video?.id) continue;
      try {
        const parsed = await fetchDubbIndoWatchPage(video.id);
        if (!parsed.requiresSubscription && parsed.source?.streams?.length > 0) {
          keep[idx] = true;
        }
      } catch {
        // Skip unreachable or removed cards without failing the whole page
      }
    }
  };

  const workerCount = Math.min(Math.max(1, concurrency), videos.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return videos.filter((_, idx) => keep[idx]);
}

export async function getDubbIndoVideos({ categoryId = 'latest', page = 1 } = {}) {
  const safeCategory = String(categoryId || 'latest').trim() || 'latest';
  const safePage = Math.max(1, Number(page) || 1);
  const cacheKey = `videos:${safeCategory}:${safePage}`;

  return dedupe(cacheKey, async () => {
    const res = await fetchText(buildListingUrl(safeCategory, safePage));
    if (!res.ok) {
      throw new Error(`DubbIndo gagal dimuat (HTTP ${res.status}).`);
    }

    const rawVideos = parseDubbIndoCards(res.text, safeCategory);
    const hasMore =
      rawVideos.length > 0 &&
      (res.text.includes(`page_id=${safePage + 1}`) || rawVideos.length >= 20);

    const candidates =
      safeCategory === 'film-indo'
        ? rawVideos.filter(isDubbIndoIndonesianFilmCard)
        : rawVideos;

    const playable = await filterPlayableDubbIndoVideos(candidates);

    const videos =
      safeCategory === 'film-indo'
        ? sortVideosByNewest(
            playable.map((video) => {
              const score = extractReleaseSortScore(video);
              const year = score > 0 ? String(Math.floor(score / 10000)) : '';
              return {
                ...video,
                country: 'Indonesia',
                language: 'Indonesian',
                isIndonesian: true,
                ...(year ? { year } : {}),
              };
            })
          )
        : playable;

    const result = {
      videos,
      currentPage: safePage,
      lastPage: hasMore ? safePage + 1 : safePage,
      hasMore,
    };

    if (videos.length > 0) {
      setCached(cacheKey, result, safePage === 1 ? 300 : 180);
    } else if (rawVideos.length > 0) {
      setCached(cacheKey, result, 60);
    }
    return result;
  });
}

async function fetchDubbIndoWatchPage(id) {
  const cleanId = String(id || '').replace(/^\/+|\/+$/g, '').trim();
  if (!cleanId) {
    throw new Error('ID video DubbIndo tidak valid.');
  }
  const cacheKey = `watch:${cleanId}`;

  return dedupe(cacheKey, async () => {
    const watchUrl = `${BASE_URL}/watch/${encodeURIComponent(cleanId).replace(/%2F/g, '/')}`;
    const res = await fetchText(watchUrl);
    if (!res.ok) {
      throw new Error(`Detail video DubbIndo tidak ditemukan (HTTP ${res.status}).`);
    }
    const parsed = parseDubbIndoWatchPage(res.text, cleanId);
    setCached(cacheKey, parsed, 300);
    return parsed;
  });
}

export async function getDubbIndoDetail(id) {
  const { detail } = await fetchDubbIndoWatchPage(id);
  return detail;
}

export async function getDubbIndoSource(id) {
  const { source, requiresSubscription } = await fetchDubbIndoWatchPage(id);
  if (requiresSubscription) {
    throw new Error('Video ini memerlukan langganan di DubbIndo.');
  }
  if (!source.streams.length) {
    throw new Error('Sumber video DubbIndo tidak tersedia.');
  }
  return source;
}

export async function searchDubbIndo(query, page = 1) {
  const cleanQuery = String(query || '').trim();
  if (cleanQuery.length < 2) {
    return { videos: [], currentPage: Number(page) || 1 };
  }

  const safePage = Math.max(1, Number(page) || 1);
  const cacheKey = `search:${cleanQuery.toLowerCase()}:${safePage}`;

  return dedupe(cacheKey, async () => {
    const url = `${BASE_URL}/search?keyword=${encodeURIComponent(cleanQuery)}&page_id=${safePage}`;
    const res = await fetchText(url);
    if (!res.ok) {
      throw new Error(`Pencarian DubbIndo gagal (HTTP ${res.status}).`);
    }
    const rawVideos = parseDubbIndoCards(res.text);
    const videos = await filterPlayableDubbIndoVideos(rawVideos.slice(0, 24));
    const result = { videos, currentPage: safePage };
    if (videos.length > 0) {
      setCached(cacheKey, result, 180);
    } else if (rawVideos.length > 0) {
      setCached(cacheKey, result, 60);
    }
    return result;
  });
}
