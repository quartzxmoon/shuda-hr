import { requireAdmin } from '@/lib/auth';
import { Msg, go } from '@/components/ui';
import { fmtHours, fmtTime, hoursBetween, str, todayET, weekStart } from '@/lib/util';

export default async function TimeClock({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireAdmin(); const q = await searchParams;
  const ws = q.week ? weekStart(q.week) : weekStart(todayET());
  const we = new Date(new Date(ws + 'T00:00:00Z').getTime() + 6 * 86400000).toISOString().slice(0, 10);
  const [{ data: ent }, { data: emps }, { data: open }] = await Promise.all([
    s.from('time_entries').select('*').gte('clock_in', ws + 'T00:00:00-05:00').lte('clock_in', we + 'T23:59:59-04:00').order('clock_in', { ascending: false }),
    s.from('employees').select('id,first_name,last_name,emp_no').order('last_name'),
    s.from('time_entries').select('*').is('clock_out', null),
  ]);
  const nm = (id: string) => { const e: any = (emps ?? []).find((x: any) => x.id === id); return e ? `${e.first_name} ${e.last_name}` : '-'; };
  const totals = new Map<string, number>();
  for (const e of ent ?? []) totals.set(e.employee_id, (totals.get(e.employee_id) ?? 0) + hoursBetween(e.clock_in, e.clock_out));

  async function manual(fd: FormData) { 'use server'; const { s, user } = await requireAdmin();
    const mk = (d: string, t: string) => new Date(`${d}T${t}:00${easternOffset(d)}`).toISOString();
    const cin = mk(str(fd, 'date'), str(fd, 'in')); const cout = mk(str(fd, 'date'), str(fd, 'out'));
    const { error } = await s.from('time_entries').insert({ employee_id: str(fd, 'emp'), clock_in: cin, clock_out: cout, source: 'manual', note: str(fd, 'note') || 'Manual entry by owner', edited_by: user.id, edited_at: new Date().toISOString() });
    if (error) go('/admin/timeclock', 'e', error.message); go('/admin/timeclock', 'm', 'Manual entry added.'); }
  async function closeOut(fd: FormData) { 'use server'; const { s, user } = await requireAdmin();
    const { error } = await s.from('time_entries').update({ clock_out: new Date().toISOString(), edited_by: user.id, edited_at: new Date().toISOString(), note: 'Clocked out by owner' }).eq('id', str(fd, 'id'));
    if (error) go('/admin/timeclock', 'e', error.message); go('/admin/timeclock', 'm', 'Clocked out.'); }

  return (<>
    <h1>Time clock and timecards</h1><p className="sub">Week of {ws} to {we} (Eastern time). Personal work-hours logs are separate and are not affected by this system.</p><Msg q={q} />
    <div className="card"><h2>Clocked in now</h2>{(open ?? []).length === 0 ? <p className="muted">Nobody is clocked in.</p> :
      <table><tbody>{(open ?? []).map((o: any) => (<tr key={o.id}><td>{nm(o.employee_id)}</td><td>since {fmtTime(o.clock_in)}</td><td>{fmtHours(hoursBetween(o.clock_in))} h</td>
        <td><form action={closeOut}><input type="hidden" name="id" value={o.id} /><button className="alt sm">Clock out</button></form></td></tr>))}</tbody></table>}</div>
    <div className="card"><div className="row"><h2 style={{ flex: 1 }}>Weekly totals</h2><form method="get" className="row"><input type="date" name="week" defaultValue={ws} style={{ width: 160 }} /><button className="alt sm">Go</button></form>
      <a className="btn alt sm" href={`/api/timecards?from=${ws}&to=${we}`}>Export CSV</a></div>
      <table><thead><tr><th>Employee</th><th style={{ textAlign: 'right' }}>Hours</th></tr></thead><tbody>
        {[...totals.entries()].map(([id, h]) => (<tr key={id}><td>{nm(id)}</td><td style={{ textAlign: 'right' }}><strong>{fmtHours(h)}</strong></td></tr>))}
        {totals.size === 0 && <tr><td colSpan={2} className="muted">No time recorded this week.</td></tr>}</tbody></table></div>
    <div className="card"><h2>Entries</h2><table><thead><tr><th>Employee</th><th>In</th><th>Out</th><th>Hours</th><th>Source</th></tr></thead><tbody>
      {(ent ?? []).map((e: any) => (<tr key={e.id}><td>{nm(e.employee_id)}</td><td>{fmtTime(e.clock_in)}</td><td>{fmtTime(e.clock_out)}</td><td>{fmtHours(hoursBetween(e.clock_in, e.clock_out))}</td><td>{e.source}</td></tr>))}</tbody></table></div>
    <div className="card"><h2>Add a manual entry</h2><form action={manual}><div className="row">
      <div><label>Employee</label><select name="emp">{(emps ?? []).map((e: any) => <option key={e.id} value={e.id}>{e.first_name} {e.last_name}</option>)}</select></div>
      <div><label>Date</label><input type="date" name="date" defaultValue={todayET()} required /></div><div><label>In</label><input type="time" name="in" required /></div><div><label>Out</label><input type="time" name="out" required /></div>
      <div><label>Note</label><input name="note" /></div><div><button>Add</button></div></div></form></div>
  </>);
}

// Eastern offset for a given calendar date (handles daylight saving time)
function easternOffset(d: string) {
  const probe = new Date(`${d}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'shortOffset' }).formatToParts(probe);
  const off = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT-5';
  const m = off.match(/GMT([+-]\d+)/); const h = m ? Number(m[1]) : -5;
  return `${h < 0 ? '-' : '+'}${String(Math.abs(h)).padStart(2, '0')}:00`;
}
