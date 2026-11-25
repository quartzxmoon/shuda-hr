import { revalidatePath } from 'next/cache';
import { requireEmployee } from '@/lib/auth';
import { StandPill } from '@/components/ui';
import { LEAVE_LABEL, daysBetween, fmtDate, fmtTime, todayET } from '@/lib/util';

export default async function Me() {
  const { s, emp } = await requireEmployee();
  const today = todayET();
  const [{ data: st }, { data: bal }, { data: notifs }, { data: pend }, { data: open }, { data: weekly }] = await Promise.all([
    s.from('employee_standing').select('*').eq('employee_id', emp.id).maybeSingle(),
    s.rpc('leave_balances', { p_employee: emp.id }),
    s.from('notifications').select('*').eq('audience', 'employee').order('created_at', { ascending: false }).limit(10),
    s.from('attendance_incidents').select('id,incident_date,note_due_date').eq('status', 'pending_note').order('note_due_date'),
    s.from('time_entries').select('id,clock_in').is('clock_out', null).maybeSingle(),
    s.rpc('weekly_standing', { p_employee: emp.id, p_weeks: 6 }),
  ]);
  const stand = st?.standing ?? 'green';
  async function readAll() { 'use server'; const { s } = await requireEmployee(); await s.from('notifications').update({ read_at: new Date().toISOString() }).eq('audience', 'employee').is('read_at', null); revalidatePath('/me'); }
  async function clock(fd: FormData) { 'use server'; const { s } = await requireEmployee(); await s.rpc(String(fd.get('a')) === 'in' ? 'clock_in' : 'clock_out'); revalidatePath('/me'); }

  return (<>
    <h1>Welcome, {emp.first_name}</h1><p className="sub">{emp.position ?? 'Employee'} - {emp.emp_no}</p>
    {st?.probation_id && <div className="msg err">You are on attendance probation until {fmtDate(st.probation_end)} ({daysBetween(today, st.probation_end)} days remaining). Additional infractions during this period are recorded and may lead to further corrective action.</div>}
    {(pend ?? []).length > 0 && <div className="msg err">Excuse note needed: {(pend ?? []).map((p: any) => `${fmtDate(p.incident_date)} (due ${fmtDate(p.note_due_date)})`).join(', ')}. <a href="/me/attendance">Upload now</a>. Notes not received in time are marked unexcused (1 point).</div>}
    <div className="grid g3">
      <div className={`stand ${stand}`}><div className="small">My attendance standing</div><div className="big">{Number(st?.points ?? 0).toFixed(1)} pts</div><StandPill s={stand} />
        <div className="small" style={{ marginTop: 6 }}>{st?.next_expiry ? `Next points expire ${fmtDate(st.next_expiry)}` : 'No points on record'}</div></div>
      <div className="card"><h2>Time clock</h2>{open ? <><p>Clocked in since <strong>{fmtTime(open.clock_in)}</strong></p><form action={clock}><input type="hidden" name="a" value="out" /><button>Clock out</button></form></> :
        <><p className="muted">You are clocked out.</p><form action={clock}><input type="hidden" name="a" value="in" /><button>Clock in</button></form></>}</div>
      <div className="card"><h2>Time off balances (hours)</h2><table><tbody>{(bal ?? []).map((b: any) => (<tr key={b.leave_type}><td>{LEAVE_LABEL[b.leave_type]}</td><td style={{ textAlign: 'right' }}><strong>{Number(b.balance).toFixed(2)}</strong></td></tr>))}</tbody></table></div>
    </div>
    <div className="card"><h2>Weekly standing (last 6 weeks)</h2><div className="row">{(weekly ?? []).map((w: any) => (<div key={w.week_start} style={{ flex: 1, minWidth: 90 }}>
      <div className={`stand ${w.standing}`} style={{ padding: 8, textAlign: 'center' }}><div className="small">wk {fmtDate(w.week_start).replace(/, \d{4}/, '')}</div><strong>{Number(w.points).toFixed(1)}</strong></div></div>))}</div></div>
    <div className="card"><div className="row"><h2 style={{ flex: 1 }}>Notifications</h2><form action={readAll}><button className="alt sm">Mark all read</button></form></div>
      {(notifs ?? []).length === 0 ? <p className="muted">Nothing new.</p> : <table><tbody>{(notifs ?? []).map((n: any) => (<tr key={n.id} style={{ fontWeight: n.read_at ? 400 : 700 }}><td className="small muted" style={{ whiteSpace: 'nowrap' }}>{fmtTime(n.created_at)}</td>
        <td>{n.link ? <a href={n.link}>{n.title}</a> : n.title}<div className="muted small" style={{ fontWeight: 400 }}>{n.body}</div></td></tr>))}</tbody></table>}</div>
  </>);
}
