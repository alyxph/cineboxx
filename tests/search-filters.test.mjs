import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractReleaseSortScore,
  filterSearchVideos,
  getSearchFilterStats,
  isIndonesianSearchVideo,
  isSearchTitleRelevant,
  normalizeSearchText,
  sortVideosByNewest,
} from '../src/lib/search-filters.js';

test('search filters distinguish Indonesian films cleanly across NgeFilm21, DubbIndo, and PineDrama', () => {
  const videos = [
    {
      id: 'mb-dilan-1990',
      title: 'Dilan 1990',
      canonicalTitle: 'Dilan 1990',
      modelId: 'NgeFilm21',
      type: 'movie',
      country: 'Indonesia',
      language: 'Indonesian',
      isIndonesian: true,
    },
    {
      id: 'mb-dilan-1992',
      title: 'dilan 1992',
      canonicalTitle: 'dilan 1992',
      modelId: 'NgeFilm21',
      type: 'movie',
      country: 'Nigeria',
      language: 'English',
    },
    {
      id: 'mb-boxing',
      title: 'Dilan Arteaga vs. Jorge Balmaceda',
      canonicalTitle: 'Dilan Arteaga vs. Jorge Balmaceda',
      modelId: 'NgeFilm21',
      type: 'movie',
    },
    {
      id: 'mb-series-indo',
      title: 'Layangan Putus',
      canonicalTitle: 'Layangan Putus',
      modelId: 'NgeFilm21',
      type: 'tv',
      country: 'Indonesia',
      language: 'Indonesian',
      isIndonesian: true,
    },
    {
      id: 'db-dilan-1990.html',
      title: 'Dilan 1990 (2018) 1080p',
      modelId: 'DubbIndo',
      type: 'movie',
    },
    {
      id: 'db-hantu.html',
      title: 'Hantu Ambulance (2008)',
      modelId: 'DubbIndo',
      type: 'movie',
    },
    {
      id: 'db-spider.html',
      title: 'Spiderman (2002) Dubbing Indonesia',
      modelId: 'DubbIndo',
      type: 'movie',
    },
    {
      id: 'db-podcast.html',
      title: 'PODCAST SPIDERMAN PART 1',
      modelId: 'DubbIndo',
      type: 'movie',
    },
    {
      id: 'id:short-drama',
      title: 'Takdir Cinta Sang CEO',
      modelId: 'PineDrama',
      type: 'short_drama',
      language: 'Indonesian',
    },
  ];

  assert.equal(isIndonesianSearchVideo(videos[0], videos), true);
  assert.equal(isIndonesianSearchVideo(videos[1], videos), false);
  assert.equal(isIndonesianSearchVideo(videos[2], videos), false);
  assert.equal(isIndonesianSearchVideo(videos[4], videos), true);
  assert.equal(isIndonesianSearchVideo(videos[5], videos), true);
  assert.equal(isIndonesianSearchVideo(videos[6], videos), false);
  assert.equal(isIndonesianSearchVideo(videos[7], videos), false);
  assert.equal(isIndonesianSearchVideo(videos[8], videos), false);

  const indoOnly = filterSearchVideos(videos, { filter: 'film-indo', source: 'all' });
  assert.deepEqual(
    indoOnly.map((v) => v.id),
    ['db-dilan-1990.html', 'db-hantu.html', 'mb-dilan-1990', 'mb-series-indo']
  );

  // Cross-matching still finds DubbIndo's Indonesian match even when source is filtered to DubbIndo
  const dubbIndoOnly = filterSearchVideos(videos, { filter: 'film-indo', source: 'DubbIndo' });
  assert.deepEqual(
    dubbIndoOnly.map((v) => v.id),
    ['db-dilan-1990.html', 'db-hantu.html']
  );

  const seriesOnly = filterSearchVideos(videos, { filter: 'series', source: 'all' });
  assert.deepEqual(seriesOnly.map((v) => v.id), ['mb-series-indo', 'id:short-drama']);

  const stats = getSearchFilterStats(videos, { filter: 'film-indo', source: 'all' });
  assert.deepEqual(stats.categoryCounts, {
    all: 9,
    'film-indo': 4,
    movie: 7,
    series: 2,
  });
  assert.deepEqual(stats.sources, [
    { id: 'NgeFilm21', count: 2 },
    { id: 'DubbIndo', count: 2 },
    { id: 'PineDrama', count: 0 },
  ]);
});

test('isSearchTitleRelevant keeps only titles containing every searched keyword', () => {
  assert.equal(normalizeSearchText("  The Driver's Ascent (2024) "), 'the driver ascent 2024');

  assert.equal(isSearchTitleRelevant('Taxi Driver', 'taxi driver'), true);
  assert.equal(isSearchTitleRelevant('The Driver in the Crosshairs', 'taxi driver'), false);
  assert.equal(isSearchTitleRelevant('The Driver in the Crosshairs', 'driver'), true);
  assert.equal(isSearchTitleRelevant("The Driver's Ascent", 'driver ascent'), true);
  assert.equal(isSearchTitleRelevant('Takdir Cinta Sang CEO', 'cinta ceo'), true);
  assert.equal(isSearchTitleRelevant('Dilan 1990', 'dilan 1991'), false);
  assert.equal(isSearchTitleRelevant('Café de Flore', 'cafe'), true);
  assert.equal(isSearchTitleRelevant('Любовь и ненависть', 'любовь'), true);
  assert.equal(isSearchTitleRelevant('รักสุดท้าย', 'รัก'), true);
  assert.equal(isSearchTitleRelevant('The Driver', ''), false);
});

test('extractReleaseSortScore and sortVideosByNewest prioritize releaseDate then year then title year', () => {
  const items = [
    { id: 'dilan-1991', title: 'Dilan 1991', releaseDate: '2019-02-28', year: '2019', modelId: 'NgeFilm21', isIndonesian: true },
    { id: 'dilan-1983', title: 'Dilan 1983', releaseDate: '2024-06-13', year: '2024', modelId: 'NgeFilm21', isIndonesian: true },
    { id: 'dilan-1990-dubbindo', title: 'Dilan 1990 (2018) 1080p', modelId: 'DubbIndo', isIndonesian: true },
    { id: 'ratu-kidul', title: 'Lukisan Ratu Kidul ( 2025 )', modelId: 'DubbIndo', isIndonesian: true },
    { id: 'undated', title: 'Film Tanpa Tahun', modelId: 'DubbIndo', isIndonesian: true },
  ];

  assert.equal(extractReleaseSortScore(items[1]), 20240613);
  assert.equal(extractReleaseSortScore(items[2]), 20180000);
  assert.equal(extractReleaseSortScore(items[3]), 20250000);
  assert.equal(extractReleaseSortScore(items[4]), 0);

  const sorted = sortVideosByNewest(items);
  assert.deepEqual(
    sorted.map((v) => v.id),
    ['ratu-kidul', 'dilan-1983', 'dilan-1991', 'dilan-1990-dubbindo', 'undated']
  );

  const autoSorted = filterSearchVideos(items, { filter: 'film-indo' });
  assert.deepEqual(
    autoSorted.map((v) => v.id),
    ['ratu-kidul', 'dilan-1983', 'dilan-1991', 'dilan-1990-dubbindo', 'undated']
  );
});
