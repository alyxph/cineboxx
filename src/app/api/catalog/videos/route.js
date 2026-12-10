import { NextResponse } from 'next/server';
import { getVideos } from '@/lib/catalog';
import { catalogCacheHeaders, NO_STORE_HEADERS } from '@/lib/api-cache';

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const modelId = searchParams.get('model_id');
    const categoryId = searchParams.get('category_id') || '';
    const page = Number(searchParams.get('page') || '1');
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
      return NextResponse.json({ success: false, error: 'Nomor halaman tidak valid.' }, { status: 400, headers: NO_STORE_HEADERS });
    }

    if (!modelId) {
      return NextResponse.json({ success: false, error: 'model_id is required' }, { status: 400, headers: NO_STORE_HEADERS });
    }

    const data = await getVideos({ modelId, categoryId, page });
    return NextResponse.json(
      { success: true, ...data },
      { headers: catalogCacheHeaders({ sMaxAge: 60, staleWhileRevalidate: 300 }) }
    );
  } catch (error) {
    console.error('Error fetching videos:', error);
    return NextResponse.json({ success: false, error: error.message }, {
      status: Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500,
      headers: NO_STORE_HEADERS,
    });
  }
}
