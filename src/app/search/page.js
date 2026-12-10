'use client';

import { Suspense, useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { fetchJson } from '@/lib/http';
import {
  SEARCH_CATEGORY_FILTERS,
  filterSearchVideos,
  getSearchFilterStats,
} from '@/lib/search-filters';
import Navbar from '@/components/Navbar';
import MovieCard from '@/components/MovieCard';
import { Film, AlertCircle } from 'lucide-react';

function defaultSortForFilter(filter) {
  return filter === 'film-indo' ? 'newest' : 'relevance';
}

function SearchContent({
  initialQuery,
  initialFilter = 'all',
  initialSource = 'all',
  initialSort = 'relevance',
}) {
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(Boolean(initialQuery.trim()));
  const hasSearched = Boolean(initialQuery.trim());
  const [error, setError] = useState(null);
  const [activeFilter, setActiveFilter] = useState(initialFilter);
  const [activeSource, setActiveSource] = useState(initialSource);
  const [activeSort, setActiveSort] = useState(initialSort);

  const syncUrl = useCallback((nextFilter, nextSource, nextSort) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (nextFilter && nextFilter !== 'all') url.searchParams.set('filter', nextFilter);
    else url.searchParams.delete('filter');
    if (nextSource && nextSource !== 'all') url.searchParams.set('server', nextSource);
    else url.searchParams.delete('server');
    if (nextSort && nextSort !== defaultSortForFilter(nextFilter)) url.searchParams.set('sort', nextSort);
    else url.searchParams.delete('sort');
    const nextUrl = url.pathname + url.search;
    const currentUrl = window.location.pathname + window.location.search;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  }, []);

  useEffect(() => {
    const q = initialQuery.trim();
    if (!q) return;

    let active = true;
    const controller = new AbortController();
    fetchJson(`/api/catalog/search?q=${encodeURIComponent(q)}`, { signal: controller.signal, timeoutMs: 45000 })
      .then((json) => {
        if (!active) return;
        if (json.success && Array.isArray(json.videos)) {
          setResults(json.videos);
        } else {
          setResults([]);
          if (json.error) setError(json.error);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message || 'Gagal mencari video.');
        setResults([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [initialQuery]);

  const effectiveSource = useMemo(() => {
    if (activeSource === 'all' || results.length === 0) return 'all';
    const hasSource = results.some((v) => String(v?.modelId || '') === activeSource);
    return hasSource ? activeSource : 'all';
  }, [activeSource, results]);

  const stats = useMemo(
    () => getSearchFilterStats(results, { filter: activeFilter, source: effectiveSource }),
    [results, activeFilter, effectiveSource]
  );

  const filteredResults = useMemo(
    () => filterSearchVideos(results, { filter: activeFilter, source: effectiveSource, sort: activeSort }),
    [results, activeFilter, effectiveSource, activeSort]
  );

  const handleSelectFilter = (nextFilter) => {
    const nextSort = nextFilter === 'film-indo' ? 'newest' : activeSort;
    setActiveFilter(nextFilter);
    if (nextSort !== activeSort) setActiveSort(nextSort);
    syncUrl(nextFilter, effectiveSource, nextSort);
  };

  const handleSelectSource = (nextSource) => {
    setActiveSource(nextSource);
    syncUrl(activeFilter, nextSource, activeSort);
  };

  const handleSelectSort = (nextSort) => {
    setActiveSort(nextSort);
    syncUrl(activeFilter, effectiveSource, nextSort);
  };

  const handleResetFilters = () => {
    setActiveFilter('all');
    setActiveSource('all');
    setActiveSort('relevance');
    syncUrl('all', 'all', 'relevance');
  };

  const isFiltered = activeFilter !== 'all' || effectiveSource !== 'all';

  return (
    <div className="min-h-screen flex flex-col bg-[#090a0f] text-white">
      <Navbar initialQuery={initialQuery} />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">

        {/* Results Area */}
        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4 pt-4">
            {Array.from({ length: 12 }).map((_, idx) => (
              <div
                key={idx}
                className="aspect-[2/3] rounded-lg bg-[#131622] animate-shimmer"
              />
            ))}
          </div>
        ) : error ? (
          <div className="min-h-[250px] flex flex-col items-center justify-center text-center p-6 bg-[#131622] border border-white/5 rounded-xl">
            <AlertCircle className="w-10 h-10 text-red-500 mb-3" />
            <h3 className="text-base font-bold text-white mb-1">Gagal Mencari Film</h3>
            <p className="text-xs text-gray-400 max-w-sm">{error}</p>
          </div>
        ) : hasSearched && results.length === 0 ? (
          <div className="min-h-[250px] flex flex-col items-center justify-center text-center p-6 bg-[#131622] border border-white/5 rounded-xl">
            <Film className="w-12 h-12 text-gray-600 mb-3" />
            <h3 className="text-base font-bold text-white mb-1">Tidak Ditemukan</h3>
            <p className="text-xs text-gray-400">
              Tidak ada hasil untuk kata kunci &ldquo;{initialQuery}&rdquo;. Coba kata kunci yang lain.
            </p>
          </div>
        ) : results.length > 0 ? (
          <div className="space-y-4">
            {/* Search Category & Server Filter Bar */}
            <div className="space-y-2 pb-2 border-b border-white/5">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                {SEARCH_CATEGORY_FILTERS.map((cat) => {
                  const count = stats.categoryCounts[cat.id] ?? 0;
                  const active = activeFilter === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      disabled={active}
                      onClick={() => handleSelectFilter(cat.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs whitespace-nowrap transition-colors shrink-0 ${
                        active
                          ? 'bg-white text-[#090a0f] font-semibold cursor-default'
                          : 'bg-[#131622] text-white/90 hover:text-white hover:bg-white/10 font-medium'
                      }`}
                    >
                      {cat.label} ({count})
                    </button>
                  );
                })}
              </div>

              {stats.sources.length > 1 && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                  <span className="text-xs font-medium text-gray-500 mr-1 shrink-0">
                    Server:
                  </span>
                  <button
                    type="button"
                    disabled={effectiveSource === 'all'}
                    onClick={() => handleSelectSource('all')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors border shrink-0 ${
                      effectiveSource === 'all'
                        ? 'bg-[#e50914] text-white border-[#e50914] cursor-default'
                        : 'bg-[#131622] text-white/90 hover:text-white border-white/10 hover:border-white/25'
                    }`}
                  >
                    Semua Server
                  </button>
                  {stats.sources.map((src) => {
                    const active = effectiveSource === src.id;
                    return (
                      <button
                        key={src.id}
                        type="button"
                        disabled={active}
                        onClick={() => handleSelectSource(src.id)}
                        className={`px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors border shrink-0 ${
                          active
                            ? 'bg-[#e50914] text-white border-[#e50914] cursor-default'
                            : 'bg-[#131622] text-white/90 hover:text-white border-white/10 hover:border-white/25'
                        }`}
                      >
                        {src.id} ({src.count})
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-gray-400">
                {isFiltered ? (
                  <>
                    Menampilkan <span className="text-white font-semibold">{filteredResults.length}</span> dari{' '}
                    <span className="text-white font-semibold">{results.length}</span> hasil pencarian:
                  </>
                ) : (
                  <>
                    Ditemukan <span className="text-white font-semibold">{results.length}</span> hasil pencarian:
                  </>
                )}
              </p>

              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-gray-500 mr-0.5">Urut:</span>
                {[
                  { id: 'newest', label: 'Terbaru' },
                  { id: 'relevance', label: 'Relevansi' },
                ].map((opt) => {
                  const active = activeSort === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={active}
                      onClick={() => handleSelectSort(opt.id)}
                      className={`px-2.5 py-1 rounded-md text-[11px] transition-colors ${
                        active
                          ? 'bg-white text-[#090a0f] font-semibold cursor-default'
                          : 'bg-[#131622] text-gray-300 hover:text-white hover:bg-white/10 font-medium'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {filteredResults.length === 0 ? (
              <div className="min-h-[220px] flex flex-col items-center justify-center text-center p-6 bg-[#131622] border border-white/5 rounded-xl">
                <Film className="w-10 h-10 text-gray-600 mb-3" />
                <h3 className="text-base font-bold text-white mb-1">Tidak Ada Hasil pada Filter Ini</h3>
                <p className="text-xs text-gray-400 mb-4">
                  Tidak ada judul yang cocok dengan filter yang dipilih untuk &ldquo;{initialQuery}&rdquo;.
                </p>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="px-4 py-2 rounded-lg bg-[#e50914] text-white text-xs font-semibold hover:bg-[#ff2b3e] transition-colors"
                >
                  Tampilkan Semua Hasil
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4">
                {filteredResults.map((vid) => (
                  <MovieCard
                    key={`${vid.modelId || 'unknown'}_${vid.id}`}
                    video={vid}
                  />
                ))}
              </div>
            )}
          </div>
        ) : null}
      </main>
    </div>
  );
}

function SearchRoute() {
  const searchParams = useSearchParams();
  const q = searchParams.get('q') || '';
  const rawFilter = searchParams.get('filter') || 'all';
  const validFilter = SEARCH_CATEGORY_FILTERS.some((f) => f.id === rawFilter) ? rawFilter : 'all';
  const rawServer = searchParams.get('server') || 'all';
  const rawSort = searchParams.get('sort');
  const validSort = rawSort === 'newest' || rawSort === 'relevance'
    ? rawSort
    : defaultSortForFilter(validFilter);
  return (
    <SearchContent
      key={q}
      initialQuery={q}
      initialFilter={validFilter}
      initialSource={rawServer}
      initialSort={validSort}
    />
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#090a0f]" />}>
      <SearchRoute />
    </Suspense>
  );
}
