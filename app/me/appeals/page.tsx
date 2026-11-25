import { requireEmployee } from '@/lib/auth';
import { Msg, Pill, go } from '@/components/ui';
import { fmtDate, fmtTime, str } from '@/lib/util';

export default async function Appeals({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireEmployee(); const q = await searchParams;
  const [{ data: apl }, { data: inc }, { data: dis }] = await Promise.all([s.from('appeals').select('*').order('created_at', { ascending: false }),
    s.from('attendance_incidents').select('id,ref_no,incident_date,code,points,status').in('status', ['assessed', 'excused', 'pending_note', 'note_submitted']).order('incident_date', { ascending: false }).limit(60),
    s.from('discipline_actions').select('id,ref_no,summary,action_date')]);
  async function file(fd: FormData) { 'use server'; const { s, emp } = await requireEmployee();
    const [type, id] = str(fd, 'target').split(':');
    const { error } = await s.from('appeals').insert({ employee_id: emp.id, target_type: type, target_id: id || null, reason: str(fd, 'reason') });
    if (error) go('/me/appeals', 'e', error.message.includes('check') ? 'Please explain your appeal in at least 10 characters.' : error.message); go('/me/appeals', 'm', 'Appeal filed. It goes straight to management for a decision.'); }
  return (<><h1>Appeals</h1><p className="sub">If you believe a point, absence entry, or notice is wrong, file an appeal. Management reviews it and you are notified of the decision.</p><Msg q={q} />
    <div className="card"><h2>File an appeal</h2><form action={file}><label>What are you appealing?</label><select name="target">
      <optgroup label="Attendance entries">{(inc ?? []).map((i: any) => <option key={i.id} value={`attendance_incident:${i.id}`}>{fmtDate(i.incident_date)} - {i.code} {Number(i.points) > 0 ? `(${i.points} pt)` : ''} - {i.ref_no}</option>)}</optgroup>
      <optgroup label="Notices">{(dis ?? []).map((d: any) => <option key={d.id} value={`discipline_action:${d.id}`}>{fmtDate(d.action_date)} - {d.summary} - {d.ref_no}</option>)}</optgroup>
      <optgroup label="Other"><option value="other:">Something else</option></optgroup></select>
      <label>Why do you disagree? Include dates and any proof you can provide.</label><textarea name="reason" required minLength={10} /><div style={{ marginTop: 8 }}><button>File appeal</button></div></form></div>
    <div className="card"><h2>My appeals</h2><table><thead><tr><th>Ref</th><th>Filed</th><th>Reason</th><th>Status</th></tr></thead><tbody>
      {(apl ?? []).map((a: any) => (<tr key={a.id}><td className="small">{a.ref_no}</td><td className="small">{fmtTime(a.created_at)}{a.filed_via === 'jobot' ? ' (JOBot)' : ''}</td><td style={{ whiteSpace: 'pre-wrap' }}>{a.reason}</td>
        <td><Pill c={a.status === 'approved' ? 'green' : a.status === 'denied' ? 'red' : 'blue'}>{a.status}</Pill><div className="small muted">{a.admin_response}</div></td></tr>))}
      {(apl ?? []).length === 0 && <tr><td colSpan={4} className="muted">No appeals.</td></tr>}</tbody></table></div></>);
}
