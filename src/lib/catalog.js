const isMoviebox = (id) => String(id || '').toLowerCase() === 'moviebox';
const isPineDrama = (id) => String(id || '').toLowerCase() === 'pinedrama';
const isDubbIndo = (id) => String(id || '').toLowerCase() === 'dubbindo';
const isNgeFilm = (id) => String(id || '').toLowerCase() === 'ngefilm21';
const cineflowEnabled = () => process.env.CINEFLOW_ENABLED !== '0' && Boolean(
  process.env.CINEFLOW_ENABLED === '1' || process.env.CINEFLOW_REFRESH_TOKEN?.trim() || process.env.CINEFLOW_INSTANCE_ID?.trim()
);
const movieboxEnabled = () => process.env.MOVIEBOX_ENABLED !== '0';
const pinedramaEnabled = () => process.env.PINEDRAMA_ENABLED !== '0';
const dubbindoEnabled = () => process.env.DUBBINDO_ENABLED !== '0';
const ngefilmEnabled = () => process.env.NGEFILM_ENABLED !== '0';
const cineflow = () => import('./providers/cineflow.js');
const moviebox = () => import('./moviebox.js');
const pinedrama = () => import('./providers/pinedrama.js');
const dubbindo = () => import('./providers/dubbindo.js');
const ngefilm = () => import('./providers/ngefilm.js');

const MOVIEBOX_SOURCE = { id: 'Moviebox', name: 'Moviebox', contentType: 'movie_tv' };
const PINEDRAMA_SOURCE = { id: 'PineDrama', name: 'PineDrama', contentType: 'short_drama' };
const DUBBINDO_SOURCE = { id: 'DubbIndo', name: 'DubbIndo', contentType: 'movie_tv' };
const NGEFILM_SOURCE = { id: 'NgeFilm21', name: 'NgeFilm21', contentType: 'movie_tv' };

export async function getSources() {
  const sources = cineflowEnabled() ? await (await cineflow()).getSources() : [];
  const extra = [];
  if (movieboxEnabled() && !sources.some((s) => isMoviebox(s?.id))) {
    extra.push(MOVIEBOX_SOURCE);
  }
  if (ngefilmEnabled() && !sources.some((s) => isNgeFilm(s?.id))) {
    extra.push(NGEFILM_SOURCE);
  }
  if (dubbindoEnabled() && !sources.some((s) => isDubbIndo(s?.id))) {
    extra.push(DUBBINDO_SOURCE);
  }
  if (pinedramaEnabled() && !sources.some((s) => isPineDrama(s?.id))) {
    extra.push(PINEDRAMA_SOURCE);
  }
  return extra.length > 0 ? [...sources, ...extra] : sources;
}

export async function getCategories(modelId) {
  if (isMoviebox(modelId)) return (await moviebox()).getMovieboxCategories();
  if (isPineDrama(modelId)) return (await pinedrama()).getPineDramaCategories();
  if (isDubbIndo(modelId)) return (await dubbindo()).getDubbIndoCategories();
  if (isNgeFilm(modelId)) return (await ngefilm()).getNgeFilmCategories();
  return (await cineflow()).getCategories(modelId);
}

export async function getVideos(options) {
  if (isMoviebox(options.modelId)) return (await moviebox()).getMovieboxVideos(options);
  if (isPineDrama(options.modelId)) return (await pinedrama()).getPineDramaVideos(options);
  if (isDubbIndo(options.modelId)) return (await dubbindo()).getDubbIndoVideos(options);
  if (isNgeFilm(options.modelId)) return (await ngefilm()).getNgeFilmVideos(options);
  return (await cineflow()).getVideos(options);
}

export async function getMovieDetail(modelId, id) {
  if (isMoviebox(modelId)) return (await moviebox()).getMovieboxDetail(id);
  if (isPineDrama(modelId)) return (await pinedrama()).getPineDramaDetail(id);
  if (isDubbIndo(modelId)) return (await dubbindo()).getDubbIndoDetail(id);
  if (isNgeFilm(modelId)) return (await ngefilm()).getNgeFilmDetail(id);
  return (await cineflow()).getMovieDetail(modelId, id);
}

export async function getMovieSource(modelId, id, episodeId) {
  if (isMoviebox(modelId)) return (await moviebox()).getMovieboxSource(id, episodeId);
  if (isPineDrama(modelId)) return (await pinedrama()).getPineDramaSource(id, episodeId);
  if (isDubbIndo(modelId)) return (await dubbindo()).getDubbIndoSource(id, episodeId);
  if (isNgeFilm(modelId)) return (await ngefilm()).getNgeFilmSource(id, episodeId);
  return (await cineflow()).getMovieSource(modelId, id, episodeId);
}

export async function searchCatalog(query, page = 1) {
  const tasks = [];
  if (cineflowEnabled()) {
    tasks.push((async () => (await cineflow()).searchCineflow(query, page))());
  }
  if (movieboxEnabled()) {
    tasks.push((async () => (await moviebox()).searchMoviebox(query, page))());
  }
  if (pinedramaEnabled()) {
    tasks.push((async () => (await pinedrama()).searchPineDrama(query, page))());
  }
  if (dubbindoEnabled()) {
    tasks.push((async () => (await dubbindo()).searchDubbIndo(query, page))());
  }
  if (ngefilmEnabled()) {
    tasks.push((async () => (await ngefilm()).searchNgeFilm(query, page))());
  }

  const settled = await Promise.allSettled(tasks);
  if (settled.length === 0) {
    throw new Error('Tidak ada sumber katalog yang aktif.');
  }
  if (settled.every((res) => res.status === 'rejected')) {
    throw settled[0].reason;
  }

  const videos = [];
  const seen = new Set();
  for (const res of settled) {
    const list = res.status === 'fulfilled' ? res.value?.videos : [];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const key = `${item?.modelId || ''}:${item?.id || ''}`;
      if (!item?.id || seen.has(key)) continue;
      seen.add(key);
      videos.push(item);
    }
  }

  return { videos, currentPage: Number(page) };
}
