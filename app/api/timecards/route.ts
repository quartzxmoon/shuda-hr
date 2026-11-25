import { NextResponse, type NextRequest } from 'next/server';
import { sb } from '@/lib/supabase/server';
import { TZ } from '@/lib/util';

const fmt = (t: string | null) => (t ? new Date(t).toLocaleString('en-US', { timeZone: TZ, hour12: false }) : '');
export async function GET(req: NextRequest) {
  const s = await sb();
  const from = req.nextUrl.searchParams.get('from') ?? '1970-01-01';
  const to = req.nextUrl.searchParams.get('to') ?? '2999-12-31';
  const emp = req.nextUrl.searchParams.get('emp');
  let q = s.from('time_entries').select('*,employees(emp_no,first_name,last_name)').gte('clock_in', from + 'T00:00:00-05:00').lte('clock_in', to + 'T23:59:59-04:00').order('clock_in');
  if (emp) q = q.eq('employee_id', emp);
  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = ['Employee No,Name,Clock in (ET),Clock out (ET),Hours,Source,Note'];
  for (const r of data ?? []) {
    const e: any = (r as any).employees; const hrs = r.clock_out ? ((new Date(r.clock_out).getTime() - new Date(r.clock_in).getTime()) / 3600000).toFixed(2) : '';
    lines.push([e?.emp_no, `${e?.first_name} ${e?.last_name}`, fmt(r.clock_in), fmt(r.clock_out), hrs, r.source, r.note].map(esc).join(','));
  }
  return new NextResponse(lines.join('\n'), { headers: { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="timecards_${from}_${to}.csv"` } });
}
