import { NextResponse } from 'next/server';
import { getCategories } from '@/lib/catalog';
import { catalogCacheHeaders, NO_STORE_HEADERS } from '@/lib/api-cache';

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const modelId = searchParams.get('model_id');
    if (!modelId) {
      return NextResponse.json({ success: false, error: 'model_id is required' }, { status: 400, headers: NO_STORE_HEADERS });
    }

    const categories = await getCategories(modelId);
    return NextResponse.json(
      { success: true, data: categories },
      { headers: catalogCacheHeaders({ sMaxAge: 600, staleWhileRevalidate: 1200 }) }
    );
  } catch (error) {
    console.error('Error fetching categories:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
