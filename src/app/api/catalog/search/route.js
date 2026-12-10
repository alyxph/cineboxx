import { NextResponse } from 'next/server';
import { searchCatalog } from '@/lib/catalog';
import { catalogCacheHeaders, NO_STORE_HEADERS } from '@/lib/api-cache';

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const q = searchParams.get('q');
    const page = Number(searchParams.get('page') || '1');
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
      return NextResponse.json({ success: false, error: 'Nomor halaman tidak valid.' }, { status: 400, headers: NO_STORE_HEADERS });
    }

    if (!q) {
      return NextResponse.json({ success: true, videos: [], page: 1 }, { headers: NO_STORE_HEADERS });
    }

    const data = await searchCatalog(q, page);
    return NextResponse.json(
      { success: true, ...data },
      { headers: catalogCacheHeaders({ sMaxAge: 60, staleWhileRevalidate: 300 }) }
    );
  } catch (error) {
    console.error('Error searching:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
