import { normalizeSources } from '../playback.js';
import { isHlsPlaybackAvailable } from '../hls-gateway.js';
import { isSearchTitleRelevant } from '../search-filters.js';

const BASE_URL = 'https://pinedrama.com';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const REQUEST_TIMEOUT_MS = 12000;

const LANG_LABELS = {
  en: 'Inggris',
  id: 'Indonesia',
  ru: 'Rusia',
  pt: 'Portugis',
  th: 'Thailand',
  es: 'Spanyol',
};
const SUPPORTED_LANGS = new Set(Object.keys(LANG_LABELS));

function langLabel(lang) {
  return LANG_LABELS[lang] || String(lang || '').toUpperCase();
}

function langPathPrefix(lang) {
  return lang === 'en' ? '' : `/${lang}`;
}

function langEditionId(slug, lang) {
  return lang === 'en' ? slug : `${lang}:${slug}`;
}

const DEFAULT_CATEGORIES = [
  { id: 'latest', name: 'Terbaru' },
  { id: 'id_latest', name: 'Indonesia' },
  { id: 'video_id', name: 'Video Bahasa Indonesia' },
  { id: 'romance', name: 'Romance' },
  { id: 'ceo', name: 'CEO' },
  { id: 'billionaire', name: 'Billionaire' },
  { id: 'revenge', name: 'Revenge' },
  { id: 'counterattack', name: 'Counterattack' },
  { id: 'rebirth', name: 'Rebirth' },
  { id: 'urban', name: 'Urban' },
  { id: 'fantasy', name: 'Fantasy' },
  { id: 'suspense', name: 'Suspense' },
  { id: 'thriller', name: 'Thriller' },
];

const globalState =
  globalThis.__pinedramaState ||
  (globalThis.__pinedramaState = {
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
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function parseSlugAndLang(rawId) {
  const value = String(rawId || '').trim();
  const match = value.match(/^([a-z]{2}):(.+)$/i);
  if (match && SUPPORTED_LANGS.has(match[1].toLowerCase())) {
    return { slug: match[2], lang: match[1].toLowerCase() };
  }
  return { slug: value, lang: 'en' };
}

function parseEpisodeRef(episodeId, defaultLang = 'en') {
  const value = String(episodeId || '').trim();
  if (!value) return { lang: defaultLang, num: 1 };
  const match = value.match(/^([a-z]{2}):(\d+)$/i);
  if (match && SUPPORTED_LANGS.has(match[1].toLowerCase())) {
    return { lang: match[1].toLowerCase(), num: Number(match[2]) || 1 };
  }
  const num = Number(value);
  return { lang: defaultLang, num: Number.isFinite(num) && num > 0 ? Math.floor(num) : 1 };
}

async function fetchText(url, extraHeaders = {}) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
      ...extraHeaders,
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await res.text();
  return { status: res.status, ok: res.ok, text };
}

async function fetchJson(url, extraHeaders = {}) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'application/json',
      Referer: `${BASE_URL}/`,
      ...extraHeaders,
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const data = await res.json();
  return { status: res.status, ok: res.ok, data };
}

export function decodeNextPayload(html) {
  const chunks = [];
  const re = /self\.__next_f\.push\(\[1,"((?:\\.|[^"\\])*)"\]\)/g;
  let match;
  while ((match = re.exec(html)) !== null) {
    try {
      chunks.push(JSON.parse(`"${match[1]}"`));
    } catch {
      // Ignore malformed RSC chunks
    }
  }
  return chunks.join('\n');
}

export function extractBalancedJson(text, marker) {
  const markerIdx = text.indexOf(marker);
  if (markerIdx < 0) return null;

  const startIdx = text.indexOf('{', markerIdx + marker.length);
  if (startIdx < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIdx; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(startIdx, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export function parseDramaCards(html, localePrefix = '') {
  const videos = [];
  const seen = new Set();
  const re =
    /<a[^>]+href="(?:https:\/\/pinedrama\.com)?(?:\/id)?\/dramas\/([a-z0-9-]+)"[^>]*>\s*<img[^>]+alt="([^"]*)"[^>]*src="([^"]+)"/gi;

  let match;
  while ((match = re.exec(html)) !== null) {
    const slug = match[1];
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);

    videos.push({
      id: localePrefix ? `${localePrefix}:${slug}` : slug,
      title: decodeHtmlEntities(match[2]) || slug,
      poster: decodeHtmlEntities(match[3]),
      type: 'short_drama',
      modelId: 'PineDrama',
    });
  }

  return videos;
}

function hasNextPageLink(html) {
  return /<link[^>]+rel="next"/i.test(html);
}

export async function getPineDramaCategories() {
  return dedupe('categories', async () => {
    try {
      const { ok, text } = await fetchText(`${BASE_URL}/genres`);
      if (!ok || !text) return DEFAULT_CATEGORIES;

      const discovered = new Map(DEFAULT_CATEGORIES.map((c) => [c.id, c]));
      const re = /href="(?:https:\/\/pinedrama\.com)?\/genres\/([a-z-]+)"[^>]*>([^<]+)</gi;
      let match;
      while ((match = re.exec(text)) !== null) {
        const slug = match[1].trim().toLowerCase();
        const label = decodeHtmlEntities(match[2]);
        if (!slug || /^\d+$/.test(slug) || !label || label === '...') continue;
        if (!discovered.has(slug)) {
          discovered.set(slug, { id: slug, name: label });
        }
      }
      return Array.from(discovered.values());
    } catch {
      return DEFAULT_CATEGORIES;
    }
  });
}

function buildGenrePageUrl(categoryId, upstreamPage) {
  if (categoryId === 'id_latest') {
    return upstreamPage <= 1 ? `${BASE_URL}/id/genres` : `${BASE_URL}/id/genres/${upstreamPage}`;
  }
  if (!categoryId || categoryId === 'latest') {
    return upstreamPage <= 1 ? `${BASE_URL}/genres` : `${BASE_URL}/genres/${upstreamPage}`;
  }
  const cleanCat = encodeURIComponent(categoryId);
  return upstreamPage <= 1 ? `${BASE_URL}/genres/${cleanCat}` : `${BASE_URL}/genres/${cleanCat}/${upstreamPage}`;
}

export async function getPineDramaVideos({ categoryId = 'latest', page = 1 } = {}) {
  const safeCategory = String(categoryId || 'latest').trim() || 'latest';
  const safePage = Math.max(1, Number(page) || 1);
  const cacheKey = `videos:${safeCategory}:${safePage}`;

  return dedupe(cacheKey, async () => {
    if (safeCategory === 'video_id') {
      const catalog = await getPineDramaVideos({ categoryId: 'id_latest', page: safePage });
      const videos = [];
      for (let index = 0; index < catalog.videos.length; index += 4) {
        const batch = catalog.videos.slice(index, index + 4);
        const urls = await Promise.all(batch.map((video) =>
          requestEpisodePlayUrl(parseSlugAndLang(video.id).slug, 'id', 1)
        ));
        videos.push(...batch.filter((_, i) => urls[i]).map((video) => ({ ...video, language: 'id' })));
      }
      const result = { ...catalog, videos };
      setCached(cacheKey, result, 180);
      return result;
    }

    const localePrefix = safeCategory === 'id_latest' ? 'id' : '';
    const firstUpstreamPage = (safePage - 1) * 2 + 1;
    const secondUpstreamPage = firstUpstreamPage + 1;

    const [firstRes, secondRes] = await Promise.all([
      fetchText(buildGenrePageUrl(safeCategory, firstUpstreamPage)),
      fetchText(buildGenrePageUrl(safeCategory, secondUpstreamPage)).catch(() => ({ ok: false, text: '' })),
    ]);

    if (!firstRes.ok) {
      throw new Error(`PineDrama gagal dimuat (HTTP ${firstRes.status}).`);
    }

    const videos = [];
    const seen = new Set();
    for (const item of [
      ...parseDramaCards(firstRes.text, localePrefix),
      ...(secondRes.ok ? parseDramaCards(secondRes.text, localePrefix) : []),
    ]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      videos.push(item);
    }

    const hasMore = secondRes.ok
      ? hasNextPageLink(secondRes.text)
      : hasNextPageLink(firstRes.text);

    const result = {
      videos,
      currentPage: safePage,
      lastPage: hasMore ? safePage + 1 : safePage,
      hasMore: videos.length > 0 && hasMore,
    };

    if (videos.length > 0) {
      setCached(cacheKey, result, safePage === 1 ? 300 : 180);
    }

    return result;
  });
}

function buildDetailUrls(slug, preferredLang) {
  const encodedSlug = encodeURIComponent(slug);
  const fallbackLang = preferredLang === 'en' ? 'id' : 'en';
  return [
    `${BASE_URL}${langPathPrefix(preferredLang)}/dramas/${encodedSlug}`,
    `${BASE_URL}${langPathPrefix(fallbackLang)}/dramas/${encodedSlug}`,
    fallbackLang,
  ];
}

function parseMetaContent(html, attrName, attrValue) {
  const re = new RegExp(
    `<meta[^>]+${attrName}=["']${attrValue}["'][^>]+content=["']([^"']+)["']`,
    'i'
  );
  const match = html.match(re);
  if (match) return decodeHtmlEntities(match[1]);

  const reverseRe = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+${attrName}=["']${attrValue}["']`,
    'i'
  );
  const reverseMatch = html.match(reverseRe);
  return reverseMatch ? decodeHtmlEntities(reverseMatch[1]) : '';
}

const DUB_TAG_TEXT_RE =
  /^(?:dub|dubbing|dubbed(?:\s+version)?|eng\s+dub|english[- ]dubbed|sulih\s+suara|dublad[oa]|vers[aã]o\s+dublada|doblado|doblaje|озвучка|дубляж|พากย์ไทย)$/iu;

function normalizeDubTagText(text) {
  return String(text || '')
    .trim()
    .replace(/^versi\s+suara\s+/i, '')
    .replace(/^versi\s+/i, '')
    .replace(/\s+/g, ' ');
}

function findDubTag(title) {
  const normalized = String(title || '').normalize('NFKC');
  const re = /[\[(（]([^\])）]{1,60})[\])）]/gu;
  let match;
  while ((match = re.exec(normalized)) !== null) {
    const inner = match[1].trim();
    if (DUB_TAG_TEXT_RE.test(normalizeDubTagText(inner))) {
      return { tag: match[0], inner };
    }
  }
  return null;
}

// Localized PineDrama pages mark genuinely dubbed editions in their title
// (e.g. "[Versi Dub]", "(Sulih Suara)", "(Dublado)", "(พากย์ไทย)"), while
// subtitle-only localizations keep the original audio and have no tag.
function dubEdition(title) {
  const normalized = String(title || '').normalize('NFKC').trim();
  const tag = findDubTag(normalized);
  if (!tag) return { base: normalized, label: '' };
  return {
    base: normalized.replace(tag.tag, '').replace(/\s{2,}/g, ' ').trim(),
    label: tag.inner.replace(/^versi\s+/i, '').trim(),
  };
}

export async function getPineDramaDetail(id) {
  const { slug, lang: preferredLang } = parseSlugAndLang(id);
  const cacheKey = `detail:${id}`;

  return dedupe(cacheKey, async () => {
    const [primaryUrl, secondaryUrl, fallbackLang] = buildDetailUrls(slug, preferredLang);
    let activeLang = preferredLang;
    let res = await fetchText(primaryUrl);

    if (!res.ok) {
      const fallback = await fetchText(secondaryUrl);
      if (fallback.ok) {
        res = fallback;
        activeLang = fallbackLang;
      }
    }

    if (!res.ok) {
      throw new Error(`Detail drama PineDrama tidak ditemukan (HTTP ${res.status}).`);
    }

    const rscPayload = decodeNextPayload(res.text);
    const seriesObj = extractBalancedJson(rscPayload, '"Obj":');

    const title =
      decodeHtmlEntities(seriesObj?.name) ||
      decodeHtmlEntities(res.text.match(/<h1[^>]*>([^<]+)<\/h1>/i)?.[1]) ||
      slug;
    const synopsis =
      decodeHtmlEntities(seriesObj?.desc) ||
      parseMetaContent(res.text, 'name', 'description') ||
      'Tidak ada sinopsis.';
    const poster = seriesObj?.cover_url || parseMetaContent(res.text, 'property', 'og:image') || '';

    const genres = Array.isArray(seriesObj?.genre_list)
      ? seriesObj.genre_list.map((g) => decodeHtmlEntities(g?.name)).filter(Boolean)
      : [];

    const langsList = [...new Set(Array.isArray(seriesObj?.langs_list) ? seriesObj.langs_list : [])]
      .filter((lang) => SUPPORTED_LANGS.has(lang));
    const episodeLang = langsList.includes(activeLang) ? activeLang : langsList[0] || activeLang;
    const isDubbed = Boolean(findDubTag(title));
    const episodeCount = Number(seriesObj?.episode_num) || 0;

    const rawEpisodes = Array.isArray(seriesObj?.episode_list)
      ? seriesObj.episode_list.filter((ep) => ep && ep.can_play !== false)
      : [];

    const episodes = (rawEpisodes.length > 0 ? rawEpisodes : [{ episode_id: 1 }]).map((ep, idx) => {
      const num = Number(ep.episode_id) || idx + 1;
      return {
        id: `${episodeLang}:${num}`,
        num,
        title: `Episode ${num}`,
        thumbnail: poster,
        duration: '',
      };
    });

    const yearMatch = String(seriesObj?.create_time || seriesObj?.release_date || '').match(/\b(20\d{2})\b/);

    const detail = {
      id: String(id),
      modelId: 'PineDrama',
      title,
      synopsis,
      poster,
      type: 'short_drama',
      rating: seriesObj?.rating ? String(seriesObj.rating) : null,
      year: yearMatch ? yearMatch[1] : null,
      duration: seriesObj?.episode_num ? `${seriesObj.episode_num} Ep` : null,
      genres,
      languages: langsList,
      dubbed: isDubbed,
      episodeCount,
      versions: [{
        id: String(id),
        language: episodeLang,
        name: isDubbed ? `${langLabel(episodeLang)} (Dub)` : 'Audio bawaan',
        ...(isDubbed ? { dub: true } : {}),
      }],
      subtitleVersions: langsList.map((lang) => ({
        id: lang === episodeLang ? String(id) : `${lang}:${slug}`,
        language: lang,
        name: langLabel(lang),
      })),
      seasons: [
        {
          id: '1',
          name: 'Episode',
          episodes,
        },
      ],
      playId: episodes[0]?.id || `${episodeLang}:1`,
    };

    setCached(cacheKey, detail, 180);
    return detail;
  });
}

async function requestEpisodePlayUrl(slug, language, episodeNum) {
  const params = new URLSearchParams({
    series_slug: slug,
    language,
    episode_id: String(episodeNum),
  });
  const { ok, data } = await fetchJson(`${BASE_URL}/api/episode/getEpisodePlayUrl?${params}`, {
    Referer: `${BASE_URL}/dramas/${encodeURIComponent(slug)}/ep${episodeNum}`,
  });
  if (ok && data?.code === 200 && data?.data?.url) {
    return data.data.url;
  }
  return '';
}

export async function getPineDramaSource(id, episodeId = '') {
  const { slug, lang: defaultLang } = parseSlugAndLang(id);
  const { lang: epLang, num: epNum } = parseEpisodeRef(episodeId, defaultLang);
  const idPrefix = String(id).match(/^([a-z]{2}):/i);
  const explicitLanguage = Boolean(idPrefix && idPrefix[1].toLowerCase() === epLang);
  const cacheKey = `source:${slug}:${epLang}:${epNum}:${explicitLanguage}`;

  return dedupe(cacheKey, async () => {
    const primaryUrl = await requestEpisodePlayUrl(slug, epLang, epNum);
    let resolvedUrl = primaryUrl;
    if (!resolvedUrl && !explicitLanguage) {
      for (const fallbackLang of ['en', 'id']) {
        if (fallbackLang === epLang) continue;
        resolvedUrl = await requestEpisodePlayUrl(slug, fallbackLang, epNum);
        if (resolvedUrl) break;
      }
    }

    if (!resolvedUrl) {
      throw new Error('Video episode ini belum tersedia di PineDrama.');
    }

    const normalized = normalizeSources({
      streams: [
        {
          url: resolvedUrl,
          name: 'Normal (MP4)',
          format: 'mp4',
          allowLowerQualities: isHlsPlaybackAvailable(),
          headers: {
            Referer: `${BASE_URL}/`,
            'User-Agent': BROWSER_UA,
          },
        },
      ],
    });

    if (normalized.streams.length > 0) {
      setCached(cacheKey, normalized, 180);
    }
    return normalized;
  });
}

async function queryPineDramaSearch(query, language, page) {
  const params = new URLSearchParams({
    language,
    query,
    type: 'series',
    page: String(page),
    page_size: '12',
  });
  const { ok, data } = await fetchJson(`${BASE_URL}/api/novels/searchNovelsByQuery?${params}`);
  if (!ok || data?.code !== 200 || !Array.isArray(data?.data?.page_data)) {
    return [];
  }
  return data.data.page_data
    .filter((item) => item && item.series_slug)
    .map((item) => ({
      id: language === 'en' ? item.series_slug : `${language}:${item.series_slug}`,
      slug: item.series_slug,
      episodeCount: Number(item.episode_num),
      title: decodeHtmlEntities(item.name) || item.series_slug,
      poster: item.cover_url || '',
      type: 'short_drama',
      modelId: 'PineDrama',
    }));
}

async function fetchSeriesPageInfo(slug, lang) {
  const cacheKey = `series-page:${lang}:${slug}`;
  return dedupe(cacheKey, async () => {
    try {
      const { ok, text } = await fetchText(
        `${BASE_URL}${langPathPrefix(lang)}/dramas/${encodeURIComponent(slug)}`
      );
      if (!ok || !text) return null;
      const seriesObj = extractBalancedJson(decodeNextPayload(text), '"Obj":');
      if (!seriesObj) return null;
      const info = {
        lang,
        title: decodeHtmlEntities(seriesObj.name) || '',
        languages: [...new Set(Array.isArray(seriesObj.langs_list) ? seriesObj.langs_list : [])]
          .filter((item) => SUPPORTED_LANGS.has(item)),
        episodeCount: Number(seriesObj.episode_num) || 0,
        dubbed: Boolean(findDubTag(seriesObj.name)),
      };
      setCached(cacheKey, info, 300);
      return info;
    } catch {
      return null;
    }
  });
}

export async function getPineDramaAudioVersions(id) {
  const key = `audio-editions:${id}`;
  return dedupe(key, async () => {
    const { slug, lang } = parseSlugAndLang(id);
    const current = await getPineDramaDetail(id);
    const currentLang = current.versions?.[0]?.language || lang;
    const currentInfo = {
      lang: currentLang,
      title: current.title,
      languages: current.languages || [],
      episodeCount: current.episodeCount || parseInt(current.duration, 10) || 0,
      dubbed: Boolean(current.dubbed),
    };
    const langs = [...new Set([currentLang, ...(current.languages || []), 'en'])]
      .filter((item) => SUPPORTED_LANGS.has(item));

    const { base } = dubEdition(current.title);
    const [settledPages, searches] = await Promise.all([
      Promise.allSettled(
        langs.filter((item) => item !== currentLang).map((item) => fetchSeriesPageInfo(slug, item))
      ),
      base
        ? Promise.allSettled([
            queryPineDramaSearch(base, 'id', 1),
            queryPineDramaSearch(base, 'en', 1),
          ])
        : Promise.resolve([]),
    ]);

    const infos = new Map([[currentLang, currentInfo]]);
    for (const result of settledPages) {
      if (result.status === 'fulfilled' && result.value) {
        infos.set(result.value.lang, result.value);
      }
    }

    const versions = [];
    const seenIds = new Set();
    const pushVersion = (version) => {
      const versionId = String(version?.id || '');
      if (!versionId || seenIds.has(versionId)) return;
      seenIds.add(versionId);
      versions.push(version);
    };

    pushVersion(current.versions?.[0] || { id: String(id), language: currentLang, name: 'Audio bawaan' });

    if (currentInfo.dubbed) {
      const originalLang = ['en', ...langs].find(
        (item) => item !== currentLang && infos.get(item) && !infos.get(item).dubbed
      );
      if (originalLang) {
        pushVersion({
          id: langEditionId(slug, originalLang),
          language: originalLang,
          name: 'Audio asli',
          original: true,
        });
      }
    }

    for (const [infoLang, info] of infos) {
      if (infoLang === currentLang || !info.dubbed) continue;
      pushVersion({
        id: langEditionId(slug, infoLang),
        language: infoLang,
        name: `${langLabel(infoLang)} (Dub)`,
        dub: true,
      });
    }

    if (base) {
      const searchLangs = ['id', 'en'];
      const seenSlugs = new Set([slug]);
      for (let index = 0; index < searches.length; index++) {
        const result = searches[index];
        if (result.status !== 'fulfilled') continue;
        for (const item of result.value) {
          if (seenSlugs.has(item.slug)) continue;
          const candidate = dubEdition(item.title);
          if (!candidate.label) continue;
          if (candidate.base.toLowerCase() !== base.toLowerCase()) continue;
          if (!item.episodeCount || !currentInfo.episodeCount ||
              item.episodeCount !== currentInfo.episodeCount) continue;
          seenSlugs.add(item.slug);
          pushVersion({
            id: item.id,
            language: searchLangs[index],
            name: candidate.label,
            dub: true,
          });
        }
      }
    }

    setCached(key, versions, 180);
    return versions;
  });
}

export async function searchPineDrama(query, page = 1) {
  const cleanQuery = String(query || '').trim();
  if (cleanQuery.length < 2) {
    return { videos: [], currentPage: Number(page) || 1 };
  }

  const safePage = Math.max(1, Number(page) || 1);
  const cacheKey = `search:${cleanQuery.toLowerCase()}:${safePage}`;

  return dedupe(cacheKey, async () => {
    const [idRes, enRes] = await Promise.allSettled([
      queryPineDramaSearch(cleanQuery, 'id', safePage),
      queryPineDramaSearch(cleanQuery, 'en', safePage),
    ]);

    const combined = [
      ...(idRes.status === 'fulfilled' ? idRes.value : []),
      ...(enRes.status === 'fulfilled' ? enRes.value : []),
    ];

    if (idRes.status === 'rejected' && enRes.status === 'rejected') {
      throw idRes.reason || enRes.reason;
    }

    const seenSlugs = new Set();
    const videos = [];
    for (const item of combined) {
      if (!isSearchTitleRelevant(item.title, cleanQuery)) continue;
      if (seenSlugs.has(item.slug)) continue;
      seenSlugs.add(item.slug);
      const { slug: _slug, ...video } = item;
      videos.push(video);
    }

    const result = { videos, currentPage: safePage };
    if (videos.length > 0) {
      setCached(cacheKey, result, 180);
    }
    return result;
  });
}
