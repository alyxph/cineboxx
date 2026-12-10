export function catalogCacheHeaders({ sMaxAge = 60, staleWhileRevalidate = 300 } = {}) {
  return {
    'Cache-Control': `public, s-maxage=${sMaxAge}, stale-while-revalidate=${staleWhileRevalidate}`,
    ...(process.env.VERCEL_GIT_COMMIT_SHA
      ? { 'X-App-Revision': process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 12) }
      : {}),
  };
}

export const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };
