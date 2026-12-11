import { requireEmployee } from '@/lib/auth';
import { Msg, Pill, go } from '@/components/ui';
import { Ring } from '@/components/viz';
import { STATUS_LABEL, daysBetween, fmtDate, str, todayET } from '@/lib/util';

export default async function MyAttendance({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s, emp } = await requireEmployee(); const q = await searchParams;
  const [{ data: inc }, { data: notes }] = await Promise.all([
    s.from('attendance_incidents').select('*').order('incident_date', { ascending: false }).limit(100),
    s.from('absence_notes').select('incident_id,file_name,review_status,late,submitted_at,review_comment')]);
  const noteOf = (id: string) => (notes ?? []).filter((n: any) => n.incident_id === id);

  async function report(fd: FormData) { 'use server'; const { s } = await requireEmployee();
    const { error } = await s.rpc('report_absence', { p_date: str(fd, 'date'), p_reason: str(fd, 'reason') });
    if (error) go('/me/attendance', 'e', error.message); go('/me/attendance', 'm', 'Absence reported. Upload your excuse note within the deadline shown below.'); }
  async function upload(fd: FormData) { 'use server'; const { s, emp } = await requireEmployee();
    const f = fd.get('file') as File | null; if (!f || !f.size) go('/me/attendance', 'e', 'Choose a file.');
    const iid = str(fd, 'incident'); const safe = f!.name.replace(/[^A-Za-z0-9._-]/g, '_');
    const path = `${emp.id}/${iid}/${crypto.randomUUID()}-${safe}`;
    const up = await s.storage.from('absence-notes').upload(path, f!, { contentType: f!.type || 'application/octet-stream' });
    if (up.error) go('/me/attendance', 'e', up.error.message);
    const { error } = await s.from('absence_notes').insert({ incident_id: iid, employee_id: emp.id, storage_path: path, file_name: safe, comment: str(fd, 'comment') || null });
    if (error) go('/me/attendance', 'e', error.message); go('/me/attendance', 'm', 'Note uploaded. Management has been alerted to review it.'); }

  return (<><h1>Attendance and excuse notes</h1><p className="sub">Points expire automatically 6 months after the incident (per current policy). Excuse notes are due within 3 working days of an absence, otherwise the day is marked unexcused with 1 point.</p><Msg q={q} />
    {(inc ?? []).filter((i: any) => i.status === 'pending_note').length > 0 && <div className="grid g3">{(inc ?? []).filter((i: any) => i.status === 'pending_note').map((i: any) => { const left = Math.max(0, daysBetween(todayET(), i.note_due_date)); const col = left <= 1 ? 'var(--red)' : left === 2 ? 'var(--yellow)' : 'var(--green)'; return (
      <div key={i.id} className="card" style={{ textAlign: 'center' }}><h2>Note due for {fmtDate(i.incident_date)}</h2>
        <Ring value={left} max={3} size={130} color={col} big={String(left)} small={left === 1 ? 'day left' : 'days left'} />
        <p className="small muted" style={{ margin: '8px 0' }}>{left === 0 ? 'Due today. ' : ''}Upload by {fmtDate(i.note_due_date)} or this day becomes unexcused (1 point).</p>
        <form action={upload}><input type="hidden" name="incident" value={i.id} /><input type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,.heic" required /><button className="sm" style={{ marginTop: 6 }}>Upload note</button></form></div>); })}</div>}
    <div className="card"><h2>Report an absence</h2><form action={report}><div className="row"><div><label>Date missed</label><input type="date" name="date" max={todayET()} required /></div><div style={{ flex: 3 }}><label>Reason (optional, do not include medical details)</label><input name="reason" /></div><div><button>Report</button></div></div></form></div>
    <div className="card"><h2>My history</h2><table><thead><tr><th>Date</th><th>Code</th><th>Points</th><th>Points expire</th><th>Status</th><th>Note</th></tr></thead><tbody>
      {(inc ?? []).map((i: any) => { const ns = noteOf(i.id); const canUpload = ['pending_note', 'note_submitted'].includes(i.status) || (i.status === 'assessed' && i.code === 'ABS-UNX'); return (
        <tr key={i.id}><td>{fmtDate(i.incident_date)}</td><td>{i.code}</td><td>{Number(i.points ?? 0) > 0 ? Number(i.points).toFixed(1) : '-'}</td><td>{i.status === 'assessed' && i.points_expire_on ? fmtDate(i.points_expire_on) : '-'}</td>
          <td><Pill c={i.status === 'assessed' ? 'yellow' : i.status === 'excused' ? 'green' : i.status === 'voided' ? 'gray' : 'blue'}>{STATUS_LABEL[i.status]}</Pill>{i.status === 'pending_note' && <div className="small">note due {fmtDate(i.note_due_date)}</div>}</td>
          <td>{ns.map((n: any, k: number) => (<div key={k} className="small">{n.file_name} - {n.review_status}{n.late ? ' (late)' : ''}{n.review_comment ? `: ${n.review_comment}` : ''}</div>))}
            {canUpload && <form action={upload} style={{ marginTop: 4 }}><input type="hidden" name="incident" value={i.id} /><input type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,.heic" required /><input name="comment" placeholder="Comment (optional)" style={{ marginTop: 4 }} /><button className="sm" style={{ marginTop: 4 }}>Upload note</button></form>}</td></tr>); })}
      {(inc ?? []).length === 0 && <tr><td colSpan={6} className="muted">No attendance entries.</td></tr>}</tbody></table>
      <p className="small muted">Think an entry is wrong? File an <a href="/me/appeals">appeal</a>. {emp.first_name}, only share what is needed - do not upload more medical detail than the note requires.</p></div></>);
}
