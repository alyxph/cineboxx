import { NextResponse } from 'next/server';
import { getSources } from '@/lib/catalog';
import { catalogCacheHeaders, NO_STORE_HEADERS } from '@/lib/api-cache';

export async function GET() {
  try {
    const sources = await getSources();
    return NextResponse.json(
      { success: true, data: sources },
      { headers: catalogCacheHeaders({ sMaxAge: 300, staleWhileRevalidate: 600 }) }
    );
  } catch (error) {
    console.error('Error fetching sources:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
