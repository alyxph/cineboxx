import { normalizeSources } from '../playback.js';
import { sortVideosByNewest } from '../search-filters.js';

const DEFAULT_BASE_URL = 'https://new39.ngefilm.site';
const getBaseUrl = () => (process.env.NGEFILM_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const REQUEST_TIMEOUT_MS = 12000;
const EMBED_PROBE_TIMEOUT_MS = 3500;
const DEAD_EMBED_TEXT_RE =
  /file\s+(?:not\s+found|was\s+deleted|has\s+been\s+deleted|no\s+longer\s+available|expired)|video\s+(?:not\s+found|removed|deleted|unavailable)|404\s+not\s+found|error\s*404|account\s+suspended/i;

const LIVE_STREAMING_CATEGORY_ID = 'live-streaming';

const CATEGORIES = [
  { id: 'latest', name: 'Terbaru' },
  { id: LIVE_STREAMING_CATEGORY_ID, name: 'Live Streaming' },
  { id: 'film-indo', name: 'Film Indonesia' },
  { id: 'series-indo', name: 'Series Indonesia' },
  { id: 'tv', name: 'Semua Series' },
  { id: 'drakor', name: 'Drama Korea' },
  { id: 'action', name: 'Action' },
  { id: 'horror', name: 'Horror' },
  { id: 'comedy', name: 'Comedy' },
  { id: 'drama', name: 'Drama' },
  { id: 'animation', name: 'Animation' },
  { id: 'thriller', name: 'Thriller' },
  { id: 'romance', name: 'Romance' },
];

const RESERVED_PREFIXES = new Set([
  'genre',
  'country',
  'year',
  'quality',
  'author',
  'director',
  'cast',
  'tag',
  'page',
  'cara-download',
  'pasang-iklan',
  'wp-content',
  'wp-admin',
]);

const SERIES_CATEGORY_IDS = new Set(['tv', 'series-indo', 'drakor']);

const globalState =
  globalThis.__ngefilmState ||
  (globalThis.__ngefilmState = {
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

function stripTags(html) {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' '));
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

function absUrl(raw, baseUrl = getBaseUrl()) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    return new URL(raw, `${baseUrl}/`).href;
  } catch {
    return '';
  }
}

function pickBestPoster(imgTag, baseUrl = getBaseUrl()) {
  if (!imgTag) return '';
  const attrsMatch = imgTag.match(/<img\b([^>]*)>/i);
  const attrs = parseTagAttrs(attrsMatch ? attrsMatch[1] : imgTag);

  if (attrs.srcset) {
    let bestUrl = '';
    let bestWidth = -1;
    for (const candidate of attrs.srcset.split(',')) {
      const parts = candidate.trim().split(/\s+/);
      if (!parts[0]) continue;
      const wMatch = parts[1]?.match(/^(\d+)w$/i);
      const width = wMatch ? Number(wMatch[1]) : 0;
      if (width > bestWidth) {
        bestWidth = width;
        bestUrl = parts[0];
      }
    }
    if (bestUrl) return absUrl(bestUrl, baseUrl);
  }

  return absUrl(attrs['data-src'] || attrs['data-lazy-src'] || attrs.src || '', baseUrl);
}

function extractSlugId(rawHref, baseUrl = getBaseUrl()) {
  if (!rawHref || typeof rawHref !== 'string') return '';
  let parsed;
  let baseOrigin;
  try {
    const base = new URL(`${baseUrl}/`);
    baseOrigin = base.origin;
    parsed = new URL(decodeHtmlEntities(rawHref), base);
  } catch {
    return '';
  }

  if (parsed.origin !== baseOrigin) return '';

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length === 0) return '';

  const firstLower = segments[0].toLowerCase();
  if (firstLower === 'tv' && segments[1]) {
    return `tv:${segments[1]}`;
  }
  if (firstLower === 'eps' && segments[1]) {
    return `eps:${segments[1]}`;
  }
  if (RESERVED_PREFIXES.has(firstLower) || segments.length > 1) {
    return '';
  }
  return segments[0];
}

function idToPath(rawId) {
  const value = String(rawId || '').trim();
  if (value.startsWith('tv:')) {
    return `/tv/${encodeURIComponent(value.slice(3))}/`;
  }
  if (value.startsWith('eps:')) {
    return `/eps/${encodeURIComponent(value.slice(4))}/`;
  }
  return `/${encodeURIComponent(value)}/`;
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

export function parseNgeFilmCards(html, categoryId = '') {
  const baseUrl = getBaseUrl();
  const videos = [];
  const seen = new Set();
  const articleRe = /<article\b[\s\S]*?<\/article>/gi;
  let match;

  while ((match = articleRe.exec(html)) !== null) {
    const block = match[0];

    const titleAnchor =
      block.match(/<h2\b[^>]*class=["'][^"']*entry-title[^"']*["'][^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/i) ||
      block.match(/<div\b[^>]*class=["'][^"']*content-thumbnail[^"']*["'][^>]*>[\s\S]*?<a\b([^>]*)>/i);
    if (!titleAnchor) continue;

    const anchorAttrs = parseTagAttrs(titleAnchor[1]);
    const id = extractSlugId(anchorAttrs.href, baseUrl);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const imgMatch = block.match(/<img\b[^>]*>/i);
    const imgAttrs = imgMatch ? parseTagAttrs(imgMatch[0].slice(4, -1)) : {};
    const titleFromAnchor = stripTags(titleAnchor[2] || '')
      .replace(/^Nonton\s+/i, '')
      .trim();
    const titleFromAttr = String(anchorAttrs.title || imgAttrs.title || '')
      .replace(/^(?:Permalink\s+ke:\s*|Nonton\s+)/i, '')
      .trim();
    const title = titleFromAnchor || titleFromAttr || id;
    const poster = pickBestPoster(imgMatch?.[0] || '', baseUrl);

    const isSeries = id.startsWith('tv:') || SERIES_CATEGORY_IDS.has(categoryId);
    const isLiveStreaming = categoryId === LIVE_STREAMING_CATEGORY_ID;
    const scoreMatch = block.match(/class=["'][^"']*gmr-rating-item[^"']*["'][^>]*>[\s\S]*?(\d+(?:\.\d+)?)/i);
    const durMatch = block.match(/class=["'][^"']*gmr-duration-item[^"']*["'][^>]*>[\s\S]*?(\d+\s*min)/i);
    const countryMatch = block.match(/itemprop=["']contentLocation["'][\s\S]*?<a\b[^>]*>([^<]+)<\/a>/i);
    const dateMatch = block.match(/itemprop=["']dateCreated["'][^>]*datetime=["'](\d{4}-\d{2}-\d{2})/i);

    const rawCountry = countryMatch
      ? decodeHtmlEntities(countryMatch[1])
      : categoryId === 'film-indo' || categoryId === 'series-indo'
        ? 'Indonesia'
        : '';
    const releaseDate = dateMatch ? dateMatch[1] : '';
    const year =
      (releaseDate ? releaseDate.slice(0, 4) : '') ||
      title.match(/\(\s*(19\d{2}|20\d{2})\s*\)/)?.[1] ||
      '';
    const isIndonesian = rawCountry.toLowerCase().includes('indonesia');

    const card = {
      id,
      title,
      poster,
      type: isLiveStreaming ? 'live' : isSeries ? 'series' : 'movie',
      modelId: 'NgeFilm21',
    };
    if (scoreMatch) card.score = scoreMatch[1];
    if (durMatch) card.duration = durMatch[1].replace(/\s+/g, ' ').trim();
    if (rawCountry) card.country = rawCountry;
    if (releaseDate) card.releaseDate = releaseDate;
    if (year) card.year = year;
    if (isIndonesian) card.isIndonesian = true;

    videos.push(card);
  }

  return videos;
}

function extractEmbedIframeUrl(html, baseUrl = getBaseUrl()) {
  const embedMatch = html.match(/<div\b[^>]*class=["'][^"']*gmr-embed-responsive[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  if (!embedMatch) return '';
  const iframeMatch = embedMatch[1].match(/<iframe\b([^>]*)>/i);
  if (!iframeMatch) return '';
  const attrs = parseTagAttrs(iframeMatch[1]);
  const url = absUrl(attrs.src || attrs['data-src'] || '', baseUrl);
  if (!url || /googletagmanager\.com/i.test(url)) return '';
  return url;
}

const HOST_LABELS = [
  ['rpmlive', 'RPMLive'],
  ['abyssplayer', 'Abyss'],
  ['hglink', 'HGLink'],
  ['krakenfiles', 'Krakenfiles'],
  ['xshotcok', 'XShotcok'],
];

export function formatEmbedServerName(label, url) {
  const baseLabel = decodeHtmlEntities(label || 'Server') || 'Server';
  let hostLabel = '';
  try {
    const hostname = new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
    const matched = HOST_LABELS.find(([needle]) => hostname.includes(needle));
    hostLabel = matched ? matched[1] : hostname;
  } catch {
    hostLabel = '';
  }
  return hostLabel ? `${baseLabel} (${hostLabel})` : baseLabel;
}

function parseEpisodeEntries(html, baseUrl, fallbackPoster) {
  const listMatch = html.match(/<div\b[^>]*class=["'][^"']*gmr-listseries[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  if (!listMatch) return [];

  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  const seasonMap = new Map();
  const seenIds = new Set();
  let match;

  while ((match = anchorRe.exec(listMatch[1])) !== null) {
    const attrs = parseTagAttrs(match[1]);
    const epId = extractSlugId(attrs.href, baseUrl);
    if (!epId || !epId.startsWith('eps:') || seenIds.has(epId)) continue;
    seenIds.add(epId);

    const rawLabel = stripTags(match[2]);
    const seasonFromLabel = rawLabel.match(/\bS(\d{1,2})\b/i)?.[1];
    const seasonFromSlug = epId.match(/season-(\d{1,2})/i)?.[1];
    const seasonNum = Number(seasonFromLabel || seasonFromSlug || 1) || 1;

    const numFromLabel = rawLabel.match(/\bEps?\s*(\d{1,4})\b/i)?.[1];
    const numFromSlug = epId.match(/episode-(\d{1,4})/i)?.[1];
    const epNum = Number(numFromLabel || numFromSlug || (seasonMap.get(seasonNum)?.length || 0) + 1);

    if (!seasonMap.has(seasonNum)) {
      seasonMap.set(seasonNum, []);
    }
    seasonMap.get(seasonNum).push({
      id: epId,
      num: epNum,
      title: `Episode ${epNum}`,
      thumbnail: fallbackPoster,
      duration: '',
    });
  }

  return Array.from(seasonMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([seasonNum, episodes]) => ({
      id: String(seasonNum),
      name: `Season ${seasonNum}`,
      episodes: episodes.sort((a, b) => a.num - b.num),
    }));
}

export function parseNgeFilmWatchPage(html, id) {
  const baseUrl = getBaseUrl();
  const cleanId = String(id || '').trim();

  const rawH1 = stripTags(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]);
  const title = (
    rawH1.replace(/^Nonton\s+/i, '').trim() ||
    parseMetaContent(html, 'property', 'og:title') ||
    stripTags(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1]) ||
    cleanId
  );

  const entryContentMatch = html.match(
    /<div\b[^>]*class=["'][^"']*entry-content\s+entry-content-single[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
  );
  let synopsis = '';
  if (entryContentMatch) {
    const paragraphs = [...entryContentMatch[1].matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
      .map((m) => stripTags(m[1]))
      .filter(Boolean);
    synopsis = paragraphs.join(' ');
  }
  if (!synopsis) {
    synopsis = parseMetaContent(html, 'name', 'description') || 'Tidak ada sinopsis.';
  }

  const poster =
    absUrl(parseMetaContent(html, 'property', 'og:image'), baseUrl) ||
    pickBestPoster(
      html.match(/<div\b[^>]*class=["'][^"']*gmr-movie-data[^"']*["'][^>]*>[\s\S]*?(<img\b[^>]*>)/i)?.[1] ||
        html.match(/<div\b[^>]*class=["'][^"']*content-thumbnail[^"']*["'][^>]*>[\s\S]*?(<img\b[^>]*>)/i)?.[1] ||
        '',
      baseUrl
    );

  const fieldMap = new Map();
  const dataRe = /<div\b[^>]*class=["'][^"']*gmr-moviedata[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi;
  let dataMatch;
  while ((dataMatch = dataRe.exec(html)) !== null) {
    const text = stripTags(dataMatch[1]);
    const colonIdx = text.indexOf(':');
    if (colonIdx > 0) {
      const key = text.slice(0, colonIdx).trim().toLowerCase();
      const val = text.slice(colonIdx + 1).trim();
      if (key && val) fieldMap.set(key, val);
    }
  }

  const genres = [];
  for (const part of String(fieldMap.get('genre') || '').split(',')) {
    const label = decodeHtmlEntities(part);
    if (label && label.toLowerCase() !== 'highlight' && !genres.includes(label)) {
      genres.push(label);
    }
  }

  const year =
    fieldMap.get('tahun')?.match(/\b(19\d{2}|20\d{2})\b/)?.[1] ||
    title.match(/\(\s*(19\d{2}|20\d{2})\s*\)/)?.[1] ||
    null;
  const duration = fieldMap.get('durasi') || null;
  const country = fieldMap.get('negara') || null;
  const rating =
    html.match(/itemprop=["']ratingValue["'][^>]*>([^<]+)</i)?.[1]?.trim() ||
    html.match(/class=["'][^"']*gmr-meta-rating[^"']*["'][^>]*>[\s\S]*?(\d+(?:\.\d+)?)/i)?.[1] ||
    null;

  const seasons = parseEpisodeEntries(html, baseUrl, poster);
  const isSeries = cleanId.startsWith('tv:') || cleanId.startsWith('eps:') || seasons.length > 0;
  const primaryIframe = extractEmbedIframeUrl(html, baseUrl);

  const playerTabs = [];
  const seenTabUrls = new Set();
  const tabRe = /<a\b([^>]*href=["'][^"']*\?player=(\d+)[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let tabMatch;
  while ((tabMatch = tabRe.exec(html)) !== null) {
    const attrs = parseTagAttrs(tabMatch[1]);
    const num = Number(tabMatch[2]);
    const tabUrl = absUrl(attrs.href, baseUrl);
    if (!tabUrl || num <= 1 || seenTabUrls.has(tabUrl)) continue;
    seenTabUrls.add(tabUrl);
    playerTabs.push({
      num,
      label: stripTags(tabMatch[3]) || `Server ${num}`,
      url: tabUrl,
    });
  }
  playerTabs.sort((a, b) => a.num - b.num);

  const firstEpId = seasons[0]?.episodes?.[0]?.id || null;

  const detail = {
    id: cleanId,
    modelId: 'NgeFilm21',
    title,
    synopsis,
    poster,
    type: isSeries ? 'series' : 'movie',
    rating,
    year,
    duration,
    genres,
    ...(country ? { country } : {}),
    seasons,
    playId: firstEpId || cleanId,
  };

  return { detail, primaryIframe, playerTabs };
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

export async function getNgeFilmCategories() {
  return CATEGORIES;
}

function buildListingUrl(categoryId, page) {
  const baseUrl = getBaseUrl();
  const cleanCat = String(categoryId || 'latest').trim() || 'latest';
  const pageSegment = page > 1 ? `page/${page}/` : '';

  if (cleanCat === 'latest') {
    return page > 1 ? `${baseUrl}/page/${page}/` : `${baseUrl}/`;
  }
  if (cleanCat === 'film-indo') {
    return `${baseUrl}/country/indonesia/${pageSegment}`;
  }
  if (cleanCat === 'series-indo') {
    return `${baseUrl}/${pageSegment}?s=&search=advanced&post_type=tv&index=&orderby=&genre=&movieyear=&country=indonesia&quality=`;
  }
  if (cleanCat === 'tv') {
    return `${baseUrl}/${pageSegment}?s=&search=advanced&post_type=tv&index=&orderby=&genre=&movieyear=&country=&quality=`;
  }
  if (cleanCat === 'drakor') {
    return `${baseUrl}/${pageSegment}?s=&search=advanced&post_type=tv&index=&orderby=&genre=drama&movieyear=&country=korea&quality=`;
  }
  return `${baseUrl}/Genre/${encodeURIComponent(cleanCat)}/${pageSegment}`;
}

export async function getNgeFilmVideos({ categoryId = 'latest', page = 1 } = {}) {
  const safeCategory = String(categoryId || 'latest').trim() || 'latest';
  const safePage = Math.max(1, Number(page) || 1);
  const cacheKey = `videos:${safeCategory}:${safePage}`;

  return dedupe(cacheKey, async () => {
    const res = await fetchText(buildListingUrl(safeCategory, safePage));
    if (!res.ok) {
      throw new Error(`NgeFilm21 gagal dimuat (HTTP ${res.status}).`);
    }

    const parsed = parseNgeFilmCards(res.text, safeCategory);
    const videos =
      safeCategory === 'film-indo' || safeCategory === 'series-indo'
        ? sortVideosByNewest(parsed)
        : parsed;

    const hasMore =
      parsed.length > 0 &&
      (/rel=["']next["']/i.test(res.text) ||
        res.text.includes(`/page/${safePage + 1}/`) ||
        parsed.length >= 20);

    const result = {
      videos,
      currentPage: safePage,
      lastPage: hasMore ? safePage + 1 : safePage,
      hasMore,
    };

    if (videos.length > 0) {
      setCached(cacheKey, result, safePage === 1 ? 300 : 180);
    }
    return result;
  });
}

async function fetchNgeFilmWatchPage(id) {
  const cleanId = String(id || '').replace(/^\/+|\/+$/g, '').trim();
  if (!cleanId) {
    throw new Error('ID video NgeFilm21 tidak valid.');
  }
  const cacheKey = `watch:${cleanId}`;

  return dedupe(cacheKey, async () => {
    const watchUrl = `${getBaseUrl()}${idToPath(cleanId)}`;
    const res = await fetchText(watchUrl);
    if (!res.ok) {
      throw new Error(`Detail video NgeFilm21 tidak ditemukan (HTTP ${res.status}).`);
    }
    const parsed = parseNgeFilmWatchPage(res.text, cleanId);
    setCached(cacheKey, parsed, 300);
    return parsed;
  });
}

export async function getNgeFilmDetail(id) {
  const { detail } = await fetchNgeFilmWatchPage(id);
  return detail;
}

export function rankEmbedStreams(entries = []) {
  const rank = { healthy: 0, unknown: 1, down: 2 };
  const active = entries.filter((entry) => entry?.status !== 'down');
  const pool = active.length > 0 ? active : entries;
  return [...pool]
    .sort((a, b) => (rank[a?.status] ?? 1) - (rank[b?.status] ?? 1))
    .map((entry) => entry.stream);
}

async function readEmbedHeadSnippet(res, maxBytes = 4096) {
  if (!res.body?.getReader) {
    try {
      return (await res.text()).slice(0, maxBytes);
    } catch {
      return '';
    }
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  try {
    while (text.length < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    // Ignore stream read errors after partial snippet
  } finally {
    reader.cancel().catch(() => {});
  }
  return text.slice(0, maxBytes);
}

async function probeEmbedServerHealth(url) {
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': BROWSER_UA,
        Referer: `${getBaseUrl()}/`,
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(EMBED_PROBE_TIMEOUT_MS),
    });

    const xfo = res.headers.get('x-frame-options');
    if (xfo && /^(?:deny|sameorigin)$/i.test(xfo.trim())) {
      res.body?.cancel?.().catch(() => {});
      return 'down';
    }

    if (res.status === 404 || res.status === 410 || res.status >= 500) {
      res.body?.cancel?.().catch(() => {});
      return 'down';
    }

    if (res.status === 401 || res.status === 403 || res.status === 429) {
      res.body?.cancel?.().catch(() => {});
      return 'unknown';
    }

    const snippet = await readEmbedHeadSnippet(res);
    return DEAD_EMBED_TEXT_RE.test(snippet) ? 'down' : 'healthy';
  } catch {
    return 'down';
  }
}

export async function getNgeFilmSource(id, episodeId = '') {
  const cleanId = String(id || '').replace(/^\/+|\/+$/g, '').trim();
  const cleanEp = String(episodeId || '').replace(/^\/+|\/+$/g, '').trim();

  let targetId = cleanEp.startsWith('eps:') ? cleanEp : cleanId;
  if (!cleanEp.startsWith('eps:') && cleanId.startsWith('tv:')) {
    const detail = await getNgeFilmDetail(cleanId);
    if (detail?.playId) {
      targetId = detail.playId;
    }
  }

  const cacheKey = `source:${targetId}`;
  return dedupe(cacheKey, async () => {
    const baseUrl = getBaseUrl();
    const { primaryIframe, playerTabs } = await fetchNgeFilmWatchPage(targetId);

    const rawStreams = [];
    const seenUrls = new Set();

    const pushIframe = (url, label) => {
      if (!url || seenUrls.has(url) || !/^https?:\/\//i.test(url)) return;
      if (/googletagmanager\.com/i.test(url)) return;
      seenUrls.add(url);
      rawStreams.push({
        url,
        name: formatEmbedServerName(label, url),
        format: 'iframe',
      });
    };

    if (primaryIframe) {
      pushIframe(primaryIframe, 'Server 1');
    }

    const extraTabs = playerTabs.slice(0, 4);
    if (extraTabs.length > 0) {
      const settled = await Promise.allSettled(
        extraTabs.map(async (tab) => {
          const res = await fetchText(tab.url);
          if (!res.ok) return null;
          const url = extractEmbedIframeUrl(res.text, baseUrl);
          return url ? { url, label: tab.label } : null;
        })
      );

      for (const item of settled) {
        if (item.status === 'fulfilled' && item.value) {
          pushIframe(item.value.url, item.value.label);
        }
      }
    }

    if (rawStreams.length === 0) {
      throw new Error('Sumber video NgeFilm21 tidak tersedia.');
    }

    let orderedStreams = rawStreams;
    if (rawStreams.length > 1 && process.env.NGEFILM_PROBE_EMBEDS !== '0') {
      const probed = await Promise.all(
        rawStreams.map(async (stream) => ({
          stream,
          status: await probeEmbedServerHealth(stream.url),
        }))
      );
      orderedStreams = rankEmbedStreams(probed);
    }

    const normalized = normalizeSources({ streams: orderedStreams });
    if (normalized.streams.length > 0) {
      setCached(cacheKey, normalized, 180);
    }
    return normalized;
  });
}

export async function searchNgeFilm(query, page = 1) {
  const cleanQuery = String(query || '').trim();
  if (cleanQuery.length < 2) {
    return { videos: [], currentPage: Number(page) || 1 };
  }

  const safePage = Math.max(1, Number(page) || 1);
  const cacheKey = `search:${cleanQuery.toLowerCase()}:${safePage}`;

  return dedupe(cacheKey, async () => {
    const baseUrl = getBaseUrl();
    const pagePrefix = safePage > 1 ? `/page/${safePage}/` : '/';
    const url = `${baseUrl}${pagePrefix}?s=${encodeURIComponent(cleanQuery)}&post_type[]=post&post_type[]=tv`;
    const res = await fetchText(url);
    if (!res.ok) {
      throw new Error(`Pencarian NgeFilm21 gagal (HTTP ${res.status}).`);
    }

    const videos = parseNgeFilmCards(res.text);
    const result = { videos, currentPage: safePage };
    if (videos.length > 0) {
      setCached(cacheKey, result, 180);
    }
    return result;
  });
}
