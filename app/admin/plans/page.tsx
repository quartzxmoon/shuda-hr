import { requireAdmin } from '@/lib/auth';
import { Msg, Pill, go } from '@/components/ui';
import { fmtDate, str } from '@/lib/util';

const tone: Record<string, string> = { draft: 'yellow', active: 'blue', extended: 'violet', completed_met: 'green', completed_not_met: 'red', cancelled: 'gray' };

export default async function Plans({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireAdmin(); const q = await searchParams;
  const [{ data: plans }, { data: emps }] = await Promise.all([
    s.from('performance_plans').select('id,ref_no,employee_id,kind,title,status,start_date,end_date,acknowledged_at,auto_created').order('created_at', { ascending: false }),
    s.from('employees').select('id,first_name,last_name,emp_no').eq('status', 'active').order('last_name')]);
  const en = (id: string) => { const e: any = (emps ?? []).find((x: any) => x.id === id); return e ? `${e.first_name} ${e.last_name}` : '-'; };

  async function create(fd: FormData) { 'use server'; const { s, user } = await requireAdmin();
    const { data, error } = await s.from('performance_plans').insert({ employee_id: str(fd, 'emp'), kind: str(fd, 'kind'), title: str(fd, 'title'), reason: str(fd, 'reason'),
      start_date: str(fd, 'start'), end_date: str(fd, 'end'), created_by: user.id }).select('id').single();
    if (error) go('/admin/plans', 'e', error.message);
    go(`/admin/plans/${data!.id}`, 'm', 'Draft created. Add goals, then activate it. The employee is not notified until you activate.'); }

  return (<><h1>Improvement plans</h1>
    <p className="sub">Drafts are never visible to the employee. Activating a plan notifies them; they can acknowledge receipt (not agreement) and respond to each check-in. Attendance probation creates a draft automatically for your review.</p><Msg q={q} />
    <div className="card"><table><thead><tr><th>Ref</th><th>Employee</th><th>Plan</th><th>Dates</th><th>Status</th><th>Employee acknowledged</th></tr></thead><tbody>
      {(plans ?? []).map((p: any) => (<tr key={p.id}><td className="small"><a href={`/admin/plans/${p.id}`}>{p.ref_no}</a></td><td>{en(p.employee_id)}</td><td>{p.title}<div className="small muted">{p.kind}{p.auto_created ? ' (auto-drafted)' : ''}</div></td>
        <td className="small">{fmtDate(p.start_date)} to {fmtDate(p.end_date)}</td><td><Pill c={tone[p.status] ?? 'gray'}>{p.status.replaceAll('_', ' ')}</Pill></td>
        <td className="small">{p.status === 'draft' ? '-' : p.acknowledged_at ? fmtDate(p.acknowledged_at) : 'Not yet'}</td></tr>))}
      {(plans ?? []).length === 0 && <tr><td colSpan={6} className="muted">No plans yet.</td></tr>}</tbody></table></div>
    <div className="card"><h2>New plan</h2><form action={create}>
      <div className="row"><div><label>Employee</label><select name="emp" required>{(emps ?? []).map((e: any) => <option key={e.id} value={e.id}>{e.last_name}, {e.first_name} ({e.emp_no})</option>)}</select></div>
        <div><label>Type</label><select name="kind"><option value="attendance">Attendance</option><option value="performance">Performance</option><option value="conduct">Conduct</option></select></div>
        <div><label>Start</label><input name="start" type="date" required /></div><div><label>End</label><input name="end" type="date" required /></div></div>
      <label>Title</label><input name="title" required maxLength={120} />
      <label>Reason (factual: what happened and when, no opinions)</label><textarea name="reason" rows={3} required />
      <p className="small muted">Keep plans factual and consistent with how similar situations were handled for others. Have counsel review your template language (verification required).</p>
      <button>Create draft</button></form></div></>);
}
