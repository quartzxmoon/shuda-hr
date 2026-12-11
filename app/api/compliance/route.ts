import { NextResponse, type NextRequest } from 'next/server';
import { sb } from '@/lib/supabase/server';

const safe = (v: any) => { const t = String(v ?? ''); return `"${(/^[=+\-@]/.test(t) ? "'" + t : t).replace(/"/g, '""')}"`; };
export async function GET(req: NextRequest) {
  const s = await sb();
  const from = req.nextUrl.searchParams.get('from') ?? '';
  const to = req.nextUrl.searchParams.get('to') ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return NextResponse.json({ error: 'from and to must be YYYY-MM-DD' }, { status: 400 });
  const { data, error } = await s.rpc('compliance_weeks', { p_from: from, p_to: to });
  if (error) return NextResponse.json({ error: error.message }, { status: 403 });
  const lines = ['Employee No,Name,Pay type,FLSA status,Week start (Mon),Scheduled hours,Logged hours,Leave hours,Overtime hours,Flags,OT pay status'];
  for (const r of (data as any[]) ?? []) lines.push([r.emp_no, r.full_name, r.pay_type, r.flsa_status, r.week_start, r.scheduled_hours, r.logged_hours, r.leave_hours, r.ot_hours, (r.flags ?? []).join('; '), r.ot_pay_status].map(safe).join(','));
  return new NextResponse(lines.join('\n'), { headers: { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="labor_compliance_${from}_${to}.csv"` } });
}
