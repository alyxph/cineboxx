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

function parseEpisodeTitle(title, seriesCategory = false) {
  const explicit = /\b(?:(?:season|musim|s)\s*(\d{1,2})\s*(?:\(\d{4}\)\s*)?[-:–]?\s*)?(?:episodes?\.?\s*|eps?\.?\s*|e)(\d{1,4}[ab]?)(?:\s*[-–&]\s*(\d{1,4}[ab]?))?\b/i;
  const numbered = /\b(?:season|musim)\s*(\d{1,2})\s*[-–]\s*(\d{1,4})\b/i;
  const marker = title.match(explicit) || title.match(numbered);
  const match = marker || (seriesCategory && title.match(/\s[-–]\s+(\d{1,3})\s*$/));
  if (!match) return null;
  const name = title.slice(0, match.index).replace(/[\s:|(\[–-]+$/u, '').trim();
  if (!name) return null;
  const start = (marker ? marker[2] : match[1]).replace(/^0+(?=\d)/, '').toLowerCase();
  const end = match[3]?.replace(/^0+(?=\d)/, '').toLowerCase();
  return { name, season: Number(marker?.[1] || 1), num: parseInt(start, 10), label: end ? start + '–' + end : start };
}

function isSeriesEntry(title, categoryId = '') {
  if (categoryId === '3' || categoryId === '5') return true;
  return Boolean(parseEpisodeTitle(title)) || /\bseason\s*\d+\b/i.test(title);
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

async function fetchText(url, options = {}) {
  const res = await fetch(url, {
    ...options,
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
  const playable = new Array(videos.length);
  let cursor = 0;

  const worker = async () => {
    while (cursor < videos.length) {
      const idx = cursor++;
      const video = videos[idx];
      if (!video?.id) continue;
      try {
        const parsed = await fetchDubbIndoWatchPage(video.id);
        if (!parsed.requiresSubscription && parsed.source?.streams?.length > 0) {
          const genres = parsed.detail.genres;
          const category = genres.includes('Anime Series') ? '5' : genres.includes('TV Series') ? '3' : '';
          const episode = parseEpisodeTitle(video.title, Boolean(category));
          playable[idx] = episode ? {
            ...video,
            episode,
            typeLabel: category === '5' ? 'Anime' : category === '3' ? 'Serial TV' : 'Serial',
            seriesId: `series:${category}:${episode.name.toLowerCase()}`,
          } : video;
        }
      } catch {
        // Skip unreachable or removed cards without failing the whole page
      }
    }
  };

  const workerCount = Math.min(Math.max(1, concurrency), videos.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return playable.filter(Boolean);
}

function groupSeriesCards(videos) {
  const cards = new Map();
  for (const video of videos) {
    const id = video.seriesId || video.id;
    if (cards.has(id)) continue;
    cards.set(id, video.episode ? {
      id, title: video.episode.name, poster: video.poster, modelId: 'DubbIndo', type: 'series',
      typeLabel: video.typeLabel,
    } : video);
  }
  return [...cards.values()];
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
        : groupSeriesCards(playable);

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
  if (id.startsWith('series:')) return getSeriesDetail(id);
  const { detail } = await fetchDubbIndoWatchPage(id);
  return detail;
}

async function getSeriesDetail(id) {
  const key = `detail:${id}`;
  return dedupe(key, async () => {
    const match = id.match(/^series:([35]?):(.+)$/u);
    if (!match) throw new Error('ID serial DubbIndo tidak valid.');
    const [, category, name] = match;
    const uploads = [];
    const seen = new Set();
    for (let page = 1; ; page++) {
      const res = await fetchSearchPage(name, page, category);
      const cards = parseDubbIndoCards(res.text, category);
      const fresh = cards.filter((card) => !seen.has(card.id));
      for (const card of fresh) {
        seen.add(card.id);
        if (parseEpisodeTitle(card.title, Boolean(category))?.name.toLowerCase() === name) {
          uploads.push(card);
        }
      }
      if (!fresh.length || !hasNextSearchPage(res.text, page, cards.length)) break;
    }
    const playable = await filterPlayableDubbIndoVideos(uploads);
    const episodes = playable.filter((video) => video.seriesId === id).sort((a, b) =>
      a.episode.season - b.episode.season || a.episode.num - b.episode.num ||
      a.episode.label.localeCompare(b.episode.label));
    if (!episodes.length) throw new Error('Episode serial DubbIndo tidak tersedia.');
    const seasons = new Map();
    for (const video of episodes) {
      const { season, label, num } = video.episode;
      if (!seasons.has(season)) seasons.set(season, new Map());
      const items = seasons.get(season);
      if (!items.has(label)) items.set(label, {
        id: video.id, num, title: `Episode ${label}`, thumbnail: video.poster,
      });
    }
    const first = episodes[0];
    const { detail } = await fetchDubbIndoWatchPage(first.id);
    const result = {
      ...detail, id, title: first.episode.name, type: 'series', playId: first.id,
      versions: detail.versions.map((version) => ({ ...version, id })),
      seasons: [...seasons].map(([num, items]) => ({
        id: String(num), num, name: `Season ${num}`, episodes: [...items.values()],
      })),
    };
    setCached(key, result, 300);
    return result;
  });
}

export async function getDubbIndoSource(id, episodeId = '') {
  let uploadId = id;
  if (id.startsWith('series:')) {
    const detail = await getSeriesDetail(id);
    uploadId = episodeId || detail.playId;
    if (!detail.seasons.some((season) => season.episodes.some((episode) => episode.id === uploadId))) {
      throw new Error('Episode tidak ditemukan dalam serial DubbIndo ini.');
    }
  }
  const { source, requiresSubscription } = await fetchDubbIndoWatchPage(uploadId);
  if (requiresSubscription) {
    throw new Error('Video ini memerlukan langganan di DubbIndo.');
  }
  if (!source.streams.length) {
    throw new Error('Sumber video DubbIndo tidak tersedia.');
  }
  return source;
}

async function fetchSearchPage(query, page, category = '') {
  const url = `${BASE_URL}/search?keyword=${encodeURIComponent(query)}&page_id=${page}`;
  const res = await fetchText(url, category ? {
    method: 'POST', body: new URLSearchParams({ 'category[]': category }),
  } : {});
  if (!res.ok) throw new Error(`Pencarian DubbIndo gagal (HTTP ${res.status}).`);
  return res;
}

function hasNextSearchPage(html, page, count) {
  return count >= 20 || html.includes(`GoToPage(${page + 1})`) || html.includes(`page_id=${page + 1}`);
}

export async function searchDubbIndo(query, page = 1) {
  const cleanQuery = String(query || '').trim();
  if (cleanQuery.length < 2) {
    return { videos: [], currentPage: Number(page) || 1 };
  }

  const safePage = Math.max(1, Number(page) || 1);
  const cacheKey = `search:${cleanQuery.toLowerCase()}:${safePage}`;

  return dedupe(cacheKey, async () => {
    const res = await fetchSearchPage(cleanQuery, safePage);
    const rawVideos = parseDubbIndoCards(res.text);
    const candidates = new Map(rawVideos.map((video) => [video.id, video]));
    // A full page can contain only episodes of one adaptation.
    if (hasNextSearchPage(res.text, safePage, rawVideos.length)) {
      const terms = cleanQuery.toLowerCase().split(/\s+/);
      const categories = ['3', '5'];
      const pages = await Promise.allSettled(categories.map(async (category) => {
        const page = await fetchSearchPage(cleanQuery, safePage, category);
        return parseDubbIndoCards(page.text, category);
      }));
      for (const page of pages) {
        if (page.status !== 'fulfilled') continue;
        for (const video of page.value) {
          const title = video.title.toLowerCase();
          if (!candidates.has(video.id) && terms.every((term) => title.includes(term))) {
            candidates.set(video.id, video);
          }
        }
      }
    }
    const videos = groupSeriesCards(await filterPlayableDubbIndoVideos([...candidates.values()]));
    const result = { videos, currentPage: safePage };
    if (videos.length > 0) {
      setCached(cacheKey, result, 180);
    } else if (rawVideos.length > 0) {
      setCached(cacheKey, result, 60);
    } else {
      setCached(cacheKey, result, 45);
    }
    return result;
  });
}
