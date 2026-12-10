export const SEARCH_CATEGORY_FILTERS = [
  { id: 'all', label: 'Semua' },
  { id: 'film-indo', label: 'Film Indonesia' },
  { id: 'movie', label: 'Film' },
  { id: 'series', label: 'Serial' },
];

const INDONESIAN_FILM_KEYWORDS_RE =
  /\b(?:hantu|pocong|kuntilanak|pesugihan|pamali|tumbal|setan|setannya|iblis|siksa|kkn|warkop|dilan|pengabdi|keramat|saranjana|sujud|almarhum|mertua|tanah|sekawan|pengantin|ratu\s+kidul|mayit|sengkolo|khanzab|sumala|ivanna|danur|sewu\s+dino|agak\s+laen|gundala|habibie|jahanam|menjemput|kandungan|jakarta|bandung|jogja|surga|neraka|berdosa|kumenangis|lukisan|pencabut\s+nyawa|jeruk\s+purut|serangan\s+balik|ikatan\s+darah|cowok\s+jagoan)\b/i;

export function normalizeSearchText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]s\b/gi, '')
    .replace(/['’]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isSearchTitleRelevant(title, query) {
  const queryText = normalizeSearchText(query);
  if (!queryText) return false;
  const titleText = normalizeSearchText(title);
  if (!titleText) return false;
  const tokens = queryText.split(' ').filter(Boolean);
  return tokens.length > 0 && tokens.every((token) => titleText.includes(token));
}

export function isDubOrSubForeignTitle(title) {
  return /\b(?:dub(?:bing)?\s*indo(?:nesia)?|indo(?:nesian)?\s*dub|sulih\s*suara(?:\s*indo(?:nesia)?)?|sub(?:title)?\s*indo(?:nesia)?)\b/i.test(
    String(title || '')
  );
}

export function normalizeSearchTitleKey(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/\[\[+/g, ' ')
    .replace(/\((?:19|20)\d{2}\)|\b(?:19|20)\d{2}\b/g, ' ')
    .replace(/\b(?:2160p|1440p|1080p|720p|480p|360p|240p|hd|cam|remastered)\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isSeriesVideo(video) {
  return video?.type === 'tv' || video?.type === 'series' || video?.type === 'short_drama';
}

export function isMovieVideo(video) {
  return Boolean(video) && !isSeriesVideo(video) && video.type !== 'live' && video.type !== 'live_tv';
}

function getConfirmedIndonesianTitleKeys(allVideos = []) {
  const keys = [];
  for (const item of allVideos) {
    if (!item) continue;
    const country = String(item.country || '').toLowerCase();
    const language = String(item.language || '').toLowerCase();
    const confirmed =
      item.isIndonesian === true ||
      country.includes('indonesia') ||
      (item.modelId !== 'PineDrama' && language.includes('indonesian'));
    if (!confirmed) continue;
    const key = normalizeSearchTitleKey(item.canonicalTitle || item.title);
    if (key.length >= 4 && !keys.includes(key)) {
      keys.push(key);
    }
  }
  return keys;
}

export function isIndonesianSearchVideo(video, allVideos = []) {
  if (!video) return false;
  if (video.isIndonesian === true) return true;

  const country = String(video.country || '').toLowerCase();
  if (country.includes('indonesia')) return true;

  const language = String(video.language || '').toLowerCase();
  if (video.modelId !== 'PineDrama' && language.includes('indonesian')) return true;

  const title = String(video.title || '');
  if (/\bfilm\s+indo(?:nesia)?\b/i.test(title)) return true;

  if (String(video.modelId || '').toLowerCase() === 'dubbindo') {
    if (isDubOrSubForeignTitle(title) || video.type === 'series') return false;
    if (/\b(?:podcast|trailer)\b/i.test(title)) return false;

    const normalizedTitle = normalizeSearchTitleKey(title);
    if (normalizedTitle.length >= 4) {
      const confirmedKeys = getConfirmedIndonesianTitleKeys(allVideos);
      const matched = confirmedKeys.some(
        (key) => normalizedTitle === key || normalizedTitle.startsWith(key) || key.startsWith(normalizedTitle)
      );
      if (matched) return true;
    }

    if (INDONESIAN_FILM_KEYWORDS_RE.test(title)) return true;
  }

  return false;
}

function matchesCategoryFilter(video, filter, allVideos) {
  if (filter === 'film-indo') return isIndonesianSearchVideo(video, allVideos);
  if (filter === 'movie') return isMovieVideo(video);
  if (filter === 'series') return isSeriesVideo(video);
  return true;
}

export function extractReleaseSortScore(video) {
  if (!video) return 0;

  const releaseDate = String(video.releaseDate || '').trim();
  const dateMatch = releaseDate.match(/^(19\d{2}|20\d{2})(?:-(\d{2})(?:-(\d{2}))?)?/);
  if (dateMatch) {
    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2] || 0);
    const day = Number(dateMatch[3] || 0);
    return year * 10000 + month * 100 + day;
  }

  const explicitYear = String(video.year || '').trim().match(/^(19\d{2}|20\d{2})$/);
  if (explicitYear) {
    return Number(explicitYear[1]) * 10000;
  }

  const title = String(video.title || '');
  const parenYears = [...title.matchAll(/\(\s*(19\d{2}|20\d{2})\s*\)/g)];
  if (parenYears.length > 0) {
    return Number(parenYears[parenYears.length - 1][1]) * 10000;
  }

  const plainYears = [...title.matchAll(/\b(19\d{2}|20\d{2})\b/g)];
  if (plainYears.length > 0) {
    return Number(plainYears[plainYears.length - 1][1]) * 10000;
  }

  return 0;
}

export function sortVideosByNewest(videos) {
  if (!Array.isArray(videos)) return [];
  return [...videos].sort((a, b) => extractReleaseSortScore(b) - extractReleaseSortScore(a));
}

export function filterSearchVideos(videos, { filter = 'all', source = 'all', sort = 'auto' } = {}) {
  const list = Array.isArray(videos) ? videos : [];
  const activeSource = source || 'all';
  const activeFilter = filter || 'all';

  const filtered = list.filter((video) => {
    if (activeSource !== 'all' && String(video?.modelId || '') !== activeSource) {
      return false;
    }
    return matchesCategoryFilter(video, activeFilter, list);
  });

  const effectiveSort = sort === 'auto'
    ? (activeFilter === 'film-indo' ? 'newest' : 'relevance')
    : sort;

  if (effectiveSort === 'newest') {
    return sortVideosByNewest(filtered);
  }
  return filtered;
}

export function getSearchFilterStats(videos, { filter = 'all', source = 'all' } = {}) {
  const list = Array.isArray(videos) ? videos : [];
  const activeSource = source || 'all';
  const activeFilter = filter || 'all';

  const sourceScoped =
    activeSource === 'all' ? list : list.filter((v) => String(v?.modelId || '') === activeSource);

  const categoryCounts = {
    all: sourceScoped.length,
    'film-indo': sourceScoped.filter((v) => isIndonesianSearchVideo(v, list)).length,
    movie: sourceScoped.filter((v) => isMovieVideo(v)).length,
    series: sourceScoped.filter((v) => isSeriesVideo(v)).length,
  };

  const sourceOrder = [];
  const sourceCounts = new Map();
  for (const video of list) {
    const id = String(video?.modelId || '');
    if (!id) continue;
    if (!sourceCounts.has(id)) {
      sourceOrder.push(id);
      sourceCounts.set(id, 0);
    }
    if (matchesCategoryFilter(video, activeFilter, list)) {
      sourceCounts.set(id, sourceCounts.get(id) + 1);
    }
  }

  const sources = sourceOrder.map((id) => ({
    id,
    count: sourceCounts.get(id) || 0,
  }));

  return { categoryCounts, sources };
}
