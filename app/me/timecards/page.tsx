import { revalidatePath } from 'next/cache';
import { requireEmployee } from '@/lib/auth';
import { fmtHours, fmtTime, hoursBetween, todayET, weekStart } from '@/lib/util';

export default async function Timecards() {
  const { s, emp } = await requireEmployee();
  const { data: ent } = await s.from('time_entries').select('*').order('clock_in', { ascending: false }).limit(200);
  const open = (ent ?? []).find((e: any) => !e.clock_out);
  const byWeek = new Map<string, any[]>();
  for (const e of ent ?? []) { const d = new Date(e.clock_in).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); const w = weekStart(d); byWeek.set(w, [...(byWeek.get(w) ?? []), e]); }
  async function clock(fd: FormData) { 'use server'; const { s } = await requireEmployee(); await s.rpc(String(fd.get('a')) === 'in' ? 'clock_in' : 'clock_out'); revalidatePath('/me/timecards'); }
  const wk = weekStart(todayET());
  return (<><h1>Time clock and timecards</h1><p className="sub">Hours recorded for {emp.first_name} {emp.last_name}. Times shown in Eastern time. If something looks wrong, ask management to correct it.</p>
    <div className="card"><h2>Clock</h2>{open ? <><p>Clocked in since <strong>{fmtTime(open.clock_in)}</strong> ({fmtHours(hoursBetween(open.clock_in))} h so far)</p><form action={clock}><input type="hidden" name="a" value="out" /><button>Clock out</button></form></> :
      <form action={clock}><input type="hidden" name="a" value="in" /><button>Clock in</button></form>}
      <p style={{ marginTop: 10 }}><a className="btn alt sm" href="/api/timecards">Download my timecards (CSV)</a></p></div>
    {[...byWeek.entries()].map(([w, rows]) => { const tot = rows.reduce((a, r) => a + hoursBetween(r.clock_in, r.clock_out), 0); return (<div className="card" key={w}><div className="row"><h2 style={{ flex: 1 }}>Week of {w}{w === wk ? ' (this week)' : ''}</h2><strong>{fmtHours(tot)} h</strong></div>
      <table><thead><tr><th>In</th><th>Out</th><th>Hours</th></tr></thead><tbody>{rows.map((r: any) => (<tr key={r.id}><td>{fmtTime(r.clock_in)}</td><td>{fmtTime(r.clock_out)}</td><td>{fmtHours(hoursBetween(r.clock_in, r.clock_out))}</td></tr>))}</tbody></table></div>); })}
    {byWeek.size === 0 && <div className="card muted">No time recorded yet.</div>}</>);
}
