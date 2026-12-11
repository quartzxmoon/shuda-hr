import { revalidatePath } from 'next/cache';
import { requireEmployee } from '@/lib/auth';
import { StandPill } from '@/components/ui';
import { CountUp, Ring, Sparkline } from '@/components/viz';
import { LEAVE_LABEL, daysBetween, fmtDate, fmtTime, todayET } from '@/lib/util';

const hhmm = (t: string) => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}${m ? ':' + String(m).padStart(2, '0') : ''}${h < 12 ? 'a' : 'p'}`; };
const dow = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });

export default async function Me() {
  const { s, emp } = await requireEmployee();
  const today = todayET();
  const in14 = new Date(Date.parse(today + 'T00:00:00Z') + 14 * 86400000).toISOString().slice(0, 10);
  const [{ data: st }, { data: bal }, { data: notifs }, { data: pend }, { data: open }, { data: weekly }, { data: shifts }, { data: closures }, { data: mk }, { data: sigs }, { data: unack }] = await Promise.all([
    s.from('employee_standing').select('*').eq('employee_id', emp.id).maybeSingle(),
    s.rpc('leave_balances', { p_employee: emp.id }),
    s.from('notifications').select('*').eq('audience', 'employee').order('created_at', { ascending: false }).limit(8),
    s.from('attendance_incidents').select('id,incident_date,note_due_date').eq('status', 'pending_note').order('note_due_date'),
    s.from('time_entries').select('id,clock_in').is('clock_out', null).maybeSingle(),
    s.rpc('weekly_standing', { p_employee: emp.id, p_weeks: 8 }),
    s.from('shifts').select('id,shift_date,start_time,end_time,hours,kind').eq('status', 'published').gte('shift_date', today).lte('shift_date', in14).order('shift_date'),
    s.from('calendar_days').select('day,name,open_hours').gte('day', today).lte('day', in14).order('day'),
    s.from('makeup_obligations').select('id,closure_name,closure_date,hours_owed,status,autofill_on').in('status', ['open', 'needs_attention', 'employee_proposed']).order('autofill_on'),
    s.from('signature_requests').select('id,document_id,message,requested_at').eq('signer_role', 'employee').eq('status', 'pending').order('requested_at'),
    s.from('discipline_actions').select('id,ref_no,action_date,summary').is('acknowledged_at', null).order('action_date'),
  ]);
  const stand = st?.standing ?? 'green';
  const pts = Number(st?.points ?? 0);
  const ringColor = stand === 'red' ? 'var(--red)' : stand === 'yellow' ? 'var(--yellow)' : 'var(--green)';
  const probLeft = st?.probation_id ? Math.max(0, daysBetween(today, st.probation_end)) : 0;
  const probTotal = st?.probation_id ? Math.max(1, daysBetween(st.probation_start, st.probation_end)) : 1;
  const weekHours = (shifts ?? []).filter((x: any) => daysBetween(today, x.shift_date) < 7).reduce((a: number, x: any) => a + Number(x.hours), 0);
  async function readAll() { 'use server'; const { s } = await requireEmployee(); await s.from('notifications').update({ read_at: new Date().toISOString() }).eq('audience', 'employee').is('read_at', null); revalidatePath('/me'); }
  async function clock(fd: FormData) { 'use server'; const { s } = await requireEmployee(); await s.rpc(String(fd.get('a')) === 'in' ? 'clock_in' : 'clock_out'); revalidatePath('/me'); }

  return (<>
    <div className="hero"><h1>Hi {emp.first_name} - good to see you</h1><p className="sub" style={{ margin: 0 }}>{emp.position ?? 'Team member'} - {emp.emp_no} - {fmtDate(today)}</p></div>

    {(pend ?? []).map((p: any) => { const left = daysBetween(today, p.note_due_date); return (
      <div key={p.id} className={`msg ${left <= 0 ? 'err' : 'warn'}`}>Doctor's note needed for your absence on {fmtDate(p.incident_date)}: <strong>{left <= 0 ? 'due today' : `${left} day${left === 1 ? '' : 's'} left`}</strong> (by {fmtDate(p.note_due_date)}). After that it is marked unexcused (1 point). <a href="/me/attendance">Upload it now</a></div>); })}
    {(sigs ?? []).length > 0 && <div className="msg err"><strong>Signature required.</strong> You have {(sigs ?? []).length} document{(sigs ?? []).length === 1 ? '' : 's'} waiting for your signature. Please review and sign. <a href={`/me/sign/${(sigs ?? [])[0].id}`}>Review and sign now</a></div>}
    {(unack ?? []).length > 0 && <div className="msg warn"><strong>Notice on file.</strong> {(unack ?? []).length} notice{(unack ?? []).length === 1 ? '' : 's'} need{(unack ?? []).length === 1 ? 's' : ''} your acknowledgment of receipt (this does not mean you agree, and you may appeal). <a href="/me/discipline">Open notices</a></div>}
    {(mk ?? []).length > 0 && <div className="msg warn">You have make-up hours to schedule ({(mk ?? []).map((m: any) => `${m.hours_owed}h for ${m.closure_name}`).join(', ')}). Pick how you want to make them up before it is assigned automatically. <a href="/me/schedule">Choose now</a></div>}

    <div className="grid g3">
      <div className="card" style={{ textAlign: 'center' }}><h2>Attendance points</h2>
        <Ring value={pts} max={3} size={160} color={ringColor} big={<CountUp to={pts} decimals={1} />} small="active points" />
        <div style={{ marginTop: 8 }}><StandPill s={stand} /></div>
        <div className="small muted" style={{ marginTop: 6 }}>{st?.next_expiry ? `Next points expire ${fmtDate(st.next_expiry)}` : 'No points on record'}</div></div>
      <div className="card" style={{ textAlign: 'center' }}><h2>Probation</h2>
        {st?.probation_id ? <>
          <Ring value={probTotal - probLeft} max={probTotal} size={160} color="var(--violet)" big={<CountUp to={probLeft} />} small="days left" />
          <div className="small muted" style={{ marginTop: 8 }}>Ends {fmtDate(st.probation_end)}. New infractions in this period are recorded and may lead to further corrective action.</div></> :
          <><Ring value={1} max={1} size={160} color="var(--green)" big="Clear" small="no probation" /><div className="small muted" style={{ marginTop: 8 }}>You are not on probation. Keep it up.</div></>}</div>
      <div className="card"><h2>Time clock</h2>
        {open ? <><p>Clocked in since <strong>{fmtTime(open.clock_in)}</strong></p><form action={clock}><input type="hidden" name="a" value="out" /><button>Clock out</button></form></> :
          <><p className="muted">You are clocked out.</p><form action={clock}><input type="hidden" name="a" value="in" /><button>Clock in</button></form></>}
        <h2 style={{ marginTop: 18 }}>Next 7 days</h2><div className="kpi"><div className="n"><CountUp to={weekHours} decimals={1} /> <span className="small muted">scheduled hrs</span></div></div></div>
    </div>

    <div className="grid g2" style={{ marginTop: 16 }}>
      <div className="card"><div className="row"><h2 style={{ flex: 1 }}>My upcoming shifts</h2><a className="btn alt sm" href="/me/schedule">Full schedule</a></div>
        {(shifts ?? []).length === 0 ? <p className="muted">No published shifts in the next two weeks yet.</p> :
          <table><tbody>{(shifts ?? []).slice(0, 8).map((x: any) => (<tr key={x.id}><td>{dow(x.shift_date)}</td><td>{hhmm(x.start_time)} - {hhmm(x.end_time)}</td><td>{Number(x.hours).toFixed(1)}h</td><td>{x.kind === 'makeup' ? <span className="pill violet">make-up</span> : x.kind === 'extra' ? <span className="pill green">extra</span> : ''}</td></tr>))}</tbody></table>}
        {(closures ?? []).length > 0 && <><h2 style={{ marginTop: 14 }}>Company closures coming up</h2>{(closures ?? []).map((c: any, i: number) => (<div key={i} className="small"><span className={`pill ${Number(c.open_hours) === 0 ? 'red' : 'yellow'}`}>{dow(c.day)}</span> {c.name}{Number(c.open_hours) > 0 ? ` (open ${c.open_hours}h)` : ' (closed)'}</div>))}</>}
      </div>
      <div className="card"><h2>Time off balances (hours)</h2>
        <table><tbody>{(bal ?? []).map((b: any) => (<tr key={b.leave_type}><td>{LEAVE_LABEL[b.leave_type]}</td><td style={{ textAlign: 'right' }}><strong>{Number(b.balance).toFixed(2)}</strong></td></tr>))}</tbody></table>
        <a className="btn alt sm" style={{ marginTop: 10 }} href="/me/time-off">Request time off</a>
        <h2 style={{ marginTop: 18 }}>Standing, last 8 weeks</h2>
        <Sparkline points={[...(weekly ?? [])].reverse().map((w: any) => Number(w.points))} color={ringColor} w={260} h={44} /></div>
    </div>

    <div className="card" style={{ marginTop: 16 }}><div className="row"><h2 style={{ flex: 1 }}>Notifications</h2><form action={readAll}><button className="alt sm">Mark all read</button></form></div>
      {(notifs ?? []).length === 0 ? <p className="muted">Nothing new.</p> : <table><tbody>{(notifs ?? []).map((n: any) => (<tr key={n.id} style={{ fontWeight: n.read_at ? 400 : 700 }}><td className="small muted" style={{ whiteSpace: 'nowrap' }}>{fmtTime(n.created_at)}</td>
        <td>{n.link ? <a href={n.link}>{n.title}</a> : n.title}<div className="muted small" style={{ fontWeight: 400 }}>{n.body}</div></td></tr>))}</tbody></table>}</div>
  </>);
}
