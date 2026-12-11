import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth';
import { Msg, Pill, go } from '@/components/ui';
import { Meter } from '@/components/viz';
import { addDays, dowLabel, hm, str, todayET, weekStart } from '@/lib/util';

const bucket = (r: string) => (r === 'team_lead' || r === 'supervisor' ? 'leads' : r === 'manager' ? 'managers' : 'reps');

export default async function Schedule({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireAdmin(); const q = await searchParams;
  const wk = weekStart(/^\d{4}-\d{2}-\d{2}$/.test(q.w ?? '') ? q.w : todayET());
  const end = addDays(wk, 6), days = Array.from({ length: 7 }, (_, i) => addDays(wk, i));
  const here = `/admin/schedule?w=${wk}`;
  const [{ data: emps }, { data: shifts }, { data: cal }, { data: warn }, { data: pol }, { data: pubs }] = await Promise.all([
    s.from('employees').select('id,emp_no,first_name,last_name,schedule_role,pay_type,position').eq('status', 'active').order('last_name'),
    s.from('shifts').select('*').gte('shift_date', wk).lte('shift_date', end).order('start_time'),
    s.from('calendar_days').select('*').gte('day', wk).lte('day', end),
    s.rpc('schedule_warnings', { p_from: wk, p_to: end }),
    s.from('policy_settings').select('sat_max_reps,sat_max_leads,sat_max_managers,ot_threshold_hours').eq('id', 1).single(),
    s.from('schedule_publications').select('*').order('published_at', { ascending: false }).limit(5),
  ]);
  const E = emps ?? [], S = shifts ?? [], C = cal ?? [];
  const nm = (id: string) => { const e: any = E.find((x: any) => x.id === id); return e ? `${e.first_name} ${e.last_name}` : '-'; };
  const closureFor = (e: any, d: string) => C.find((c: any) => c.day === d && (c.applies_to === 'all' || c.applies_to === e.pay_type || (c.applies_to === 'hourly' && e.pay_type === 'hourly') || (c.applies_to === 'salary' && e.pay_type === 'salary')));
  const drafts = S.filter((x: any) => x.status === 'draft').length;
  const sat = days[5];
  const satShifts = S.filter((x: any) => x.shift_date === sat);
  const satCount = { reps: 0, leads: 0, managers: 0 } as Record<string, number>;
  for (const x of satShifts) { const e: any = E.find((y: any) => y.id === x.employee_id); if (e) satCount[bucket(e.schedule_role)]++; }

  async function run(fn: (s: any) => Promise<{ error: any; msg?: string }>) { const { s } = await requireAdmin(); const r = await fn(s); revalidatePath('/admin/schedule'); if (r.error) go(here, 'e', r.error.message); go(here, 'm', r.msg ?? 'Done.'); }
  async function addShift(fd: FormData) { 'use server'; return run(async (s) => {
    const row: any = { employee_id: str(fd, 'emp'), shift_date: str(fd, 'date'), start_time: str(fd, 'start'), end_time: str(fd, 'end'), break_minutes: Number(str(fd, 'brk') || 0), kind: str(fd, 'kind'), status: 'draft', note: str(fd, 'note') || null, override_reason: str(fd, 'override') || null };
    const { error } = await s.from('shifts').insert(row); return { error, msg: 'Shift added as a draft. Employees cannot see it until you publish.' }; }); }
  async function delShift(fd: FormData) { 'use server'; return run(async (s) => { const { error } = await s.from('shifts').delete().eq('id', str(fd, 'id')); return { error, msg: 'Shift removed.' }; }); }
  async function fill(fd: FormData) { 'use server'; return run(async (s) => { const { data, error } = await s.rpc('fill_week_from_standard', { p_week: str(fd, 'w') }); return { error, msg: error ? '' : `Created ${data?.created ?? 0} draft shifts (${data?.skipped ?? 0} skipped: closures, leave or existing shifts).` }; }); }
  async function copy(fd: FormData) { 'use server'; return run(async (s) => { const { data, error } = await s.rpc('copy_week', { p_from: str(fd, 'from'), p_to: str(fd, 'w') }); return { error, msg: error ? '' : `Copied ${data?.created ?? 0} shifts (${data?.skipped ?? 0} skipped).` }; }); }
  async function publish(fd: FormData) { 'use server'; return run(async (s) => { const weeks = Number(str(fd, 'weeks') || 1); const { data, error } = await s.rpc('publish_schedule', { p_from: str(fd, 'w'), p_to: addDays(str(fd, 'w'), weeks * 7 - 1), p_note: str(fd, 'note') }); return { error, msg: error ? '' : `Published ${data} shifts. Employees were notified in the portal.` }; }); }

  const sev = (x: string) => (x === 'high' ? 'red' : x === 'medium' ? 'yellow' : 'blue');
  return (<>
    <div className="topbar"><h1>Schedule builder</h1>
      <a className="btn alt sm" href={`/admin/schedule?w=${addDays(wk, -7)}`}>Previous week</a><a className="btn alt sm" href="/admin/schedule">This week</a><a className="btn alt sm" href={`/admin/schedule?w=${addDays(wk, 7)}`}>Next week</a></div>
    <p className="sub">Week of {dowLabel(wk, true)} to {dowLabel(end)} (Mon-Sun). Shifts are drafts until you publish. {drafts > 0 ? <Pill c="yellow">{drafts} draft shift{drafts === 1 ? '' : 's'}</Pill> : <Pill c="green">nothing waiting to publish</Pill>}</p><Msg q={q} />

    <div className="card"><div className="row">
      <form action={fill}><input type="hidden" name="w" value={wk} /><button>Fill week from standard hours</button></form>
      <form action={copy}><input type="hidden" name="w" value={wk} /><input type="hidden" name="from" value={addDays(wk, -7)} /><button className="alt">Copy last week</button></form>
      <form action={publish} className="row" style={{ marginLeft: 'auto' }}><input type="hidden" name="w" value={wk} />
        <div style={{ minWidth: 110 }}><label>Publish</label><select name="weeks"><option value="1">this week</option><option value="2">this + next week</option></select></div>
        <div><label>Note (optional)</label><input name="note" /></div><button>Publish to employees</button></form></div></div>

    <div className="board"><table><thead><tr><th style={{ minWidth: 170 }}>Employee</th>{days.map((d) => { const c: any = C.find((x: any) => x.day === d); return (<th key={d}>{dowLabel(d)}{c && <div style={{ textTransform: 'none', letterSpacing: 0 }}><Pill c={Number(c.open_hours) === 0 ? 'red' : 'yellow'}>{c.name}</Pill></div>}</th>); })}<th>Hrs</th></tr></thead><tbody>
      {E.map((e: any) => { const mine = S.filter((x: any) => x.employee_id === e.id); const tot = mine.reduce((a: number, x: any) => a + Number(x.hours), 0); return (
        <tr key={e.id}><td><strong>{e.first_name} {e.last_name}</strong><div className="small muted">{e.schedule_role.replace('_', ' ')} - {e.pay_type}</div></td>
          {days.map((d) => { const c: any = closureFor(e, d); return (<td key={d} className={c ? (Number(c.open_hours) === 0 ? 'closed' : 'half') : ''}>
            {mine.filter((x: any) => x.shift_date === d).map((x: any) => (<div key={x.id} className={`shift ${x.status === 'draft' ? 'draft' : x.kind}`} title={x.note ?? ''}>{hm(x.start_time)}-{hm(x.end_time)} <span style={{ opacity: .7 }}>{Number(x.hours)}h</span>
              <form action={delShift} style={{ display: 'inline', float: 'right' }}><input type="hidden" name="id" value={x.id} /><button className="alt sm" style={{ padding: '0 6px' }} aria-label="Remove shift">x</button></form></div>))}</td>); })}
          <td><strong style={{ color: tot > Number(pol?.ot_threshold_hours ?? 40) ? 'var(--red)' : undefined }}>{tot.toFixed(1)}</strong></td></tr>); })}
      {E.length === 0 && <tr><td colSpan={9} className="muted">No active employees.</td></tr>}</tbody></table></div>
    <div className="legend" style={{ margin: '8px 2px 16px' }}><span><i style={{ background: 'var(--blue)' }} />Published</span><span><i style={{ background: 'var(--yellow)' }} />Draft</span><span><i style={{ background: 'var(--violet)' }} />Make-up</span><span><i style={{ background: 'var(--green)' }} />Extra</span><span><i style={{ background: 'var(--red)' }} />Closed day</span></div>

    <div className="grid g2">
      <div className="card"><h2>Add a shift</h2><form action={addShift}>
        <div className="row"><div style={{ flex: 2 }}><label>Employee</label><select name="emp" required>{E.map((e: any) => <option key={e.id} value={e.id}>{e.first_name} {e.last_name} ({e.schedule_role.replace('_', ' ')})</option>)}</select></div>
          <div><label>Date</label><select name="date">{days.map((d) => <option key={d} value={d}>{dowLabel(d)}</option>)}</select></div></div>
        <div className="row"><div><label>Start</label><input type="time" name="start" defaultValue="09:00" required /></div><div><label>End</label><input type="time" name="end" defaultValue="17:30" required /></div>
          <div><label>Break (min)</label><input type="number" name="brk" defaultValue={30} min={0} max={240} /></div><div><label>Type</label><select name="kind"><option value="regular">Regular</option><option value="extra">Extra</option><option value="makeup">Make-up</option></select></div></div>
        <label>Note</label><input name="note" /><label>Override reason (only to schedule on a closed day or exceed the Saturday cap; recorded in the audit log)</label><input name="override" />
        <div style={{ marginTop: 10 }}><button>Add draft shift</button></div></form></div>
      <div className="card"><h2>Saturday coverage ({dowLabel(sat)})</h2>
        {[['reps', 'Reps', pol?.sat_max_reps], ['leads', 'Supervisor / team lead', pol?.sat_max_leads], ['managers', 'Managers', pol?.sat_max_managers]].map(([k, l, cap]: any) => (
          <div key={k} style={{ marginBottom: 10 }}><div className="row"><span style={{ flex: 1 }}>{l}</span><strong>{satCount[k]} / {cap}</strong></div><Meter value={satCount[k]} max={Number(cap)} /></div>))}
        <p className="small muted">Company policy limit. Going over needs an override reason and is logged as a policy exception.</p></div>
    </div>

    <div className="card"><h2>Labor warnings for this week</h2>
      {(warn ?? []).length === 0 ? <p className="muted">No warnings. Internal thresholds only; they are not legal advice (verification required).</p> :
        <table><thead><tr><th>Employee</th><th>Day</th><th>Issue</th><th>Detail</th></tr></thead><tbody>{(warn ?? []).map((w: any, i: number) => (
          <tr key={i}><td>{nm(w.employee_id)}</td><td>{w.shift_date ? dowLabel(w.shift_date) : 'week'}</td><td><Pill c={sev(w.severity)}>{String(w.kind).replace(/_/g, ' ')}</Pill></td><td>{w.detail}</td></tr>))}</tbody></table>}</div>
    <div className="card"><h2>Recent publications</h2>{(pubs ?? []).length === 0 ? <p className="muted">Nothing published yet.</p> :
      <table><tbody>{(pubs ?? []).map((p: any) => (<tr key={p.id}><td>{new Date(p.published_at).toLocaleString('en-US', { timeZone: 'America/New_York' })}</td><td>{dowLabel(p.range_start)} - {dowLabel(p.range_end)}</td><td>{p.shift_count} shifts, {p.employee_count} employees</td><td className="muted">{p.note}</td></tr>))}</tbody></table>}</div>
  </>);
}
