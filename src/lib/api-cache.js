export function catalogCacheHeaders({ sMaxAge = 60, staleWhileRevalidate = 300 } = {}) {
  return {
    'Cache-Control': `public, s-maxage=${sMaxAge}, stale-while-revalidate=${staleWhileRevalidate}`,
    // Netlify's Next.js adapter otherwise varies only on internal Next query
    // keys, mixing providers, categories, pagination, searches and details.
    'Netlify-Vary': 'query',
    ...(process.env.VERCEL_GIT_COMMIT_SHA
      ? { 'X-App-Revision': process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 12) }
      : {}),
  };
}

export const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store',
  'Netlify-Vary': 'query',
};
