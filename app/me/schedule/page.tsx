import { revalidatePath } from 'next/cache';
import { requireEmployee } from '@/lib/auth';
import { Msg, Pill, go } from '@/components/ui';
import { CountUp, ProgressBar } from '@/components/viz';
import { addDays, daysBetween, dowLabel, fmtDate, hm, str, todayET, weekStart } from '@/lib/util';

export default async function MySchedule({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s, emp } = await requireEmployee(); const q = await searchParams; const today = todayET();
  const weeks = [1, 2, 4].includes(Number(q.weeks)) ? Number(q.weeks) : 2;
  const start = weekStart(/^\d{4}-\d{2}-\d{2}$/.test(q.w ?? '') ? q.w : today);
  const end = addDays(start, weeks * 7 - 1);
  const [{ data: shifts }, { data: cal }, { data: tor }, { data: mk }] = await Promise.all([
    s.from('shifts').select('*').eq('status', 'published').gte('shift_date', start).lte('shift_date', end).order('start_time'),
    s.from('calendar_days').select('*').gte('day', start).lte('day', end),
    s.from('time_off_requests').select('start_date,end_date,leave_type,status').eq('status', 'approved').lte('start_date', end).gte('end_date', start),
    s.from('makeup_obligations').select('*').in('status', ['open', 'needs_attention', 'employee_proposed', 'planned']).order('closure_date'),
  ]);
  const openMk = (mk ?? []).filter((m: any) => m.status !== 'planned');
  const opts: Record<string, any[]> = {};
  await Promise.all(openMk.slice(0, 6).map(async (m: any) => { const { data } = await s.rpc('makeup_options', { p_ob: m.id, p_ignore_notice: false }); opts[m.id] = (data as any[]) ?? []; }));
  const here = `/me/schedule?w=${start}&weeks=${weeks}`;
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
  const total = (shifts ?? []).reduce((a: number, x: any) => a + Number(x.hours), 0);
  const leave = (d: string) => (tor ?? []).find((t: any) => d >= t.start_date && d <= t.end_date);

  async function choose(fd: FormData) { 'use server'; const { s } = await requireEmployee();
    const { error } = await s.rpc('propose_makeup', { p_ob: str(fd, 'id'), p_key: str(fd, 'key') }); revalidatePath('/me/schedule');
    if (error) go(here, 'e', error.message); go(here, 'm', 'Choice sent. Management can approve or change it, and it applies automatically on the date shown if no one acts.'); }

  return (<>
    <div className="topbar"><h1>My schedule</h1>
      {[1, 2, 4].map((n) => <a key={n} className={`btn sm ${n === weeks ? '' : 'alt'}`} href={`/me/schedule?w=${start}&weeks=${n}`}>{n} wk</a>)}</div>
    <p className="sub">{fmtDate(start)} to {fmtDate(end)} - <strong><CountUp to={total} decimals={1} /></strong> scheduled hours. Only published shifts are shown. Changes to published shifts notify you.</p><Msg q={q} />
    <div className="row noprint" style={{ marginBottom: 12 }}><a className="btn alt sm" href={`/me/schedule?w=${addDays(start, -7 * weeks)}&weeks=${weeks}`}>Earlier</a><a className="btn alt sm" href={`/me/schedule?weeks=${weeks}`}>Today</a><a className="btn alt sm" href={`/me/schedule?w=${addDays(start, 7 * weeks)}&weeks=${weeks}`}>Later</a></div>

    {openMk.length > 0 && <div className="card"><h2>Make-up hours to schedule</h2>
      {openMk.map((m: any) => { const left = daysBetween(today, m.autofill_on); return (
        <div key={m.id} style={{ marginBottom: 14 }}><div className="row"><strong style={{ flex: 1 }}>{m.hours_owed}h for {m.closure_name} ({fmtDate(m.closure_date)})</strong>
          <Pill c={m.status === 'employee_proposed' ? 'violet' : left <= 2 ? 'red' : 'yellow'}>{m.status === 'employee_proposed' ? 'Your choice is waiting for approval' : left > 0 ? `${left} days until it is assigned for you` : 'Being assigned now'}</Pill></div>
          <ProgressBar frac={Math.max(0, Math.min(1, 1 - left / 28))} color="var(--violet)" />
          <p className="small muted">Pick one. If management does not change it, it is applied on {fmtDate(m.autofill_on)}. If you do not pick, the company default is assigned. Window {fmtDate(m.window_start)} to {fmtDate(m.window_end)}.{m.proposed_option ? ' You already chose an option; you can change it.' : ''}</p>
          {(opts[m.id] ?? []).map((p: any) => (<form action={choose} key={p.key} className="row" style={{ alignItems: 'center', borderTop: '1px solid var(--line)', padding: '7px 0' }}>
            <input type="hidden" name="id" value={m.id} /><input type="hidden" name="key" value={p.key} />
            <div style={{ flex: 3 }}>{p.label}<div className="small muted">{p.valid ? (p.segments ?? []).map((g: any) => `${dowLabel(g.date)} ${hm(g.start)}-${hm(g.end)}`).join('; ') : `Not available: ${p.reason}`}</div></div>
            <button className="sm" disabled={!p.valid}>{m.proposed_option === p.key ? 'Chosen' : 'Choose'}</button></form>))}</div>); })}</div>}

    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(210px,1fr))' }}>
      {days.map((d) => { const c: any = (cal ?? []).find((x: any) => x.day === d); const L = leave(d); const mine = (shifts ?? []).filter((x: any) => x.shift_date === d); const wknd = [0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay());
        return (<div key={d} className="card" style={{ padding: 12, opacity: d < today ? 0.65 : 1, outline: d === today ? '2px solid var(--accent)' : undefined }}>
          <div className="small muted" style={{ fontWeight: 700 }}>{dowLabel(d)}{d === today && ' - today'}</div>
          {c && <div style={{ margin: '4px 0' }}><Pill c={Number(c.open_hours) === 0 ? 'red' : 'yellow'}>{c.name}{Number(c.open_hours) > 0 ? ` (open ${c.open_hours}h)` : ' (closed)'}</Pill></div>}
          {L && <div style={{ margin: '4px 0' }}><Pill c="blue">Approved time off</Pill></div>}
          {mine.map((x: any) => (<div key={x.id} className={`shift ${x.kind}`}>{hm(x.start_time)} - {hm(x.end_time)} <span style={{ opacity: .7 }}>({Number(x.hours)}h)</span>{x.kind === 'makeup' && <div className="small">make-up</div>}</div>))}
          {!c && !L && mine.length === 0 && <div className="small muted">{wknd ? 'Off' : 'No shift'}</div>}</div>); })}
    </div>
    <p className="small muted" style={{ marginTop: 12 }}>Need a shift changed? Shift swap and pickup requests are coming next. For now, message management or submit a time off request.</p>
  </>);
}
