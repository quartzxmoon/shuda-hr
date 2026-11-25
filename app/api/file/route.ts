import { NextResponse, type NextRequest } from 'next/server';
import { sb } from '@/lib/supabase/server';

const BUCKETS = new Set(['employee-docs', 'absence-notes']);
export async function GET(req: NextRequest) {
  const bucket = req.nextUrl.searchParams.get('bucket') ?? '';
  const path = req.nextUrl.searchParams.get('path') ?? '';
  if (!BUCKETS.has(bucket) || !path || path.includes('..')) return NextResponse.json({ error: 'bad request' }, { status: 400 });
  const s = await sb();
  const { data, error } = await s.storage.from(bucket).createSignedUrl(path, 60);
  if (error || !data) return NextResponse.json({ error: 'not found' }, { status: 404 });
  return NextResponse.redirect(data.signedUrl);
}
