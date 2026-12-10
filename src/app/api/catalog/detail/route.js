import { NextResponse } from 'next/server';
import { getMovieDetail } from '@/lib/catalog';
import { getPineDramaAudioVersions } from '@/lib/providers/pinedrama';
import { catalogCacheHeaders, NO_STORE_HEADERS } from '@/lib/api-cache';

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const modelId = searchParams.get('model_id');
    const id = searchParams.get('id');

    if (!modelId || !id) {
      return NextResponse.json({ success: false, error: 'model_id and id are required' }, { status: 400, headers: NO_STORE_HEADERS });
    }

    const detail = modelId.toLowerCase() === 'pinedrama' && searchParams.get('view') === 'audio'
      ? await getPineDramaAudioVersions(id) : await getMovieDetail(modelId, id);
    return NextResponse.json(
      { success: true, data: detail },
      { headers: catalogCacheHeaders({ sMaxAge: 300, staleWhileRevalidate: 600 }) }
    );
  } catch (error) {
    console.error('Error fetching detail:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
