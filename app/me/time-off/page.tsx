import { requireEmployee } from '@/lib/auth';
import { Msg, Pill, go } from '@/components/ui';
import { LEAVE_LABEL, fmtDate, str, todayET } from '@/lib/util';

export default async function TimeOff({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s, emp } = await requireEmployee(); const q = await searchParams;
  const [{ data: reqs }, { data: bal }] = await Promise.all([s.from('time_off_requests').select('*').order('created_at', { ascending: false }), s.rpc('leave_balances', { p_employee: emp.id })]);
  async function submit(fd: FormData) { 'use server'; const { s, emp } = await requireEmployee();
    const { error } = await s.from('time_off_requests').insert({ employee_id: emp.id, leave_type: str(fd, 'type'), start_date: str(fd, 'start'), end_date: str(fd, 'end'), hours: Number(str(fd, 'hours')), reason: str(fd, 'reason') || null });
    if (error) go('/me/time-off', 'e', error.message); go('/me/time-off', 'm', 'Request sent to management for approval.'); }
  async function cancel(fd: FormData) { 'use server'; const { s } = await requireEmployee();
    const { error } = await s.from('time_off_requests').update({ status: 'cancelled' }).eq('id', str(fd, 'id'));
    if (error) go('/me/time-off', 'e', error.message); go('/me/time-off', 'm', 'Request cancelled.'); }
  return (<><h1>Time off</h1><p className="sub">PTO, vacation, sick time and other excused absences (bereavement, jury duty, etc.).</p><Msg q={q} />
    <div className="grid g4">{(bal ?? []).map((b: any) => (<div className="card kpi" key={b.leave_type}><h2>{LEAVE_LABEL[b.leave_type]}</h2><div className="n">{Number(b.balance).toFixed(2)}</div><div className="small muted">hours available</div></div>))}</div>
    <div className="card"><h2>New request</h2><form action={submit}><div className="row"><div><label>Type</label><select name="type">{Object.entries(LEAVE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      <div><label>First day</label><input type="date" name="start" min={todayET()} required /></div><div><label>Last day</label><input type="date" name="end" min={todayET()} required /></div><div><label>Total hours</label><input type="number" name="hours" step="0.25" min="0.25" required /></div></div>
      <label>Reason (optional)</label><input name="reason" /><div style={{ marginTop: 8 }}><button>Submit request</button></div></form></div>
    <div className="card"><h2>My requests</h2><table><thead><tr><th>Ref</th><th>Type</th><th>Dates</th><th>Hours</th><th>Status</th><th></th></tr></thead><tbody>
      {(reqs ?? []).map((r: any) => (<tr key={r.id}><td className="small">{r.ref_no}</td><td>{LEAVE_LABEL[r.leave_type]}</td><td>{fmtDate(r.start_date)} - {fmtDate(r.end_date)}</td><td>{r.hours}</td>
        <td><Pill c={r.status === 'approved' ? 'green' : r.status === 'denied' ? 'red' : 'gray'}>{r.status}</Pill><div className="small muted">{r.decision_note}</div></td>
        <td>{r.status === 'pending' && <form action={cancel}><input type="hidden" name="id" value={r.id} /><button className="alt sm">Cancel</button></form>}</td></tr>))}
      {(reqs ?? []).length === 0 && <tr><td colSpan={6} className="muted">No requests yet.</td></tr>}</tbody></table></div></>);
}
