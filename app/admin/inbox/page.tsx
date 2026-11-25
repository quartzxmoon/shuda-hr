import { requireAdmin } from '@/lib/auth';
import { Msg, Pill, go } from '@/components/ui';
import { LEAVE_LABEL, fmtDate, fmtTime, str } from '@/lib/util';

export default async function Inbox({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireAdmin(); const q = await searchParams;
  const [{ data: apl }, { data: tor }, { data: abn }, { data: frq }, { data: emps }, { data: inc }, { data: disc }] = await Promise.all([
    s.from('appeals').select('*').eq('status', 'open').order('created_at'),
    s.from('time_off_requests').select('*').eq('status', 'pending').order('created_at'),
    s.from('absence_notes').select('*').eq('review_status', 'pending').order('submitted_at'),
    s.from('form_requests').select('*').in('status', ['open', 'in_progress']).order('created_at'),
    s.from('employees').select('id,first_name,last_name'),
    s.from('attendance_incidents').select('id,ref_no,incident_date,code,points'),
    s.from('discipline_actions').select('id,ref_no,code,summary'),
  ]);
  const nm = (id: string) => { const e: any = (emps ?? []).find((x: any) => x.id === id); return e ? `${e.first_name} ${e.last_name}` : '-'; };
  const incOf = (id: string) => (inc ?? []).find((x: any) => x.id === id);
  const target = (a: any) => {
    if (a.target_type === 'attendance_incident') { const i: any = incOf(a.target_id); return i ? `${i.ref_no} (${i.code}, ${fmtDate(i.incident_date)}, ${i.points} pt)` : 'attendance entry'; }
    if (a.target_type === 'discipline_action') { const d: any = (disc ?? []).find((x: any) => x.id === a.target_id); return d ? `${d.ref_no} (${d.summary})` : 'discipline record'; }
    return a.target_type;
  };

  async function appeal(fd: FormData) { 'use server'; const { s } = await requireAdmin();
    const { error } = await s.rpc('decide_appeal', { p_id: str(fd, 'id'), p_approve: str(fd, 'd') === 'approve', p_response: str(fd, 'resp') || null });
    if (error) go('/admin/inbox', 'e', error.message); go('/admin/inbox', 'm', 'Appeal decided and employee notified.'); }
  async function timeoff(fd: FormData) { 'use server'; const { s } = await requireAdmin();
    const { data, error } = await s.rpc('decide_time_off', { p_id: str(fd, 'id'), p_approve: str(fd, 'd') === 'approve', p_note: str(fd, 'resp') || null });
    if (error) go('/admin/inbox', 'e', error.message); go('/admin/inbox', 'm', `Time off decided: ${data}.`); }
  async function note(fd: FormData) { 'use server'; const { s } = await requireAdmin();
    const { error } = await s.rpc('review_absence_note', { p_note_id: str(fd, 'id'), p_accept: str(fd, 'd') === 'accept', p_comment: str(fd, 'resp') || null });
    if (error) go('/admin/inbox', 'e', error.message); go('/admin/inbox', 'm', 'Note reviewed.'); }
  async function form(fd: FormData) { 'use server'; const { s, user } = await requireAdmin();
    const { error } = await s.from('form_requests').update({ status: str(fd, 'd'), admin_response: str(fd, 'resp') || null, decided_by: user.id, decided_at: new Date().toISOString() }).eq('id', str(fd, 'id'));
    if (error) go('/admin/inbox', 'e', error.message);
    await s.from('notifications').insert({ audience: 'employee', employee_id: str(fd, 'emp'), kind: 'form', title: `Request ${str(fd, 'd')}`, body: str(fd, 'resp') || 'See your documents.', link: '/me/requests' });
    go('/admin/inbox', 'm', 'Request updated.'); }

  const cap = (x: string) => x[0].toUpperCase() + x.slice(1);
  const Dec = ({ id, ok, no }: { id: string; ok: string; no: string }) => (<div className="row" style={{ marginTop: 6 }}><input type="hidden" name="id" value={id} />
    <div style={{ flex: 0, minWidth: 150 }}><select name="d" required defaultValue=""><option value="" disabled>Choose decision...</option><option value={ok}>{cap(ok)}</option><option value={no}>{cap(no)}</option></select></div>
    <input name="resp" placeholder="Response / reason (shown to employee)" style={{ flex: 2 }} /><button className="sm">Submit decision</button></div>);

  return (<>
    <h1>Inbox</h1><p className="sub">Everything waiting on you. Decisions notify the employee automatically.</p><Msg q={q} />
    <div className="card"><h2>Appeals ({(apl ?? []).length})</h2>
      {(apl ?? []).length === 0 ? <p className="muted">No open appeals.</p> : (apl ?? []).map((a: any) => (<form action={appeal} key={a.id} style={{ borderBottom: '1px solid var(--line)', padding: '10px 0' }}>
        <strong>{a.ref_no}</strong> - {nm(a.employee_id)} {a.filed_via === 'jobot' && <Pill c="blue">filed via JOBot</Pill>} <span className="muted small">{fmtTime(a.created_at)}</span>
        <div className="small muted">Against: {target(a)}</div><div style={{ whiteSpace: 'pre-wrap', margin: '6px 0' }}>{a.reason}</div><Dec id={a.id} ok="approve" no="deny" /></form>))}
      <p className="small muted">Approving an attendance appeal voids that entry (its points stop counting). It does not automatically cancel a probation that was triggered by those points - review that on the employee page.</p></div>
    <div className="card"><h2>Time-off requests ({(tor ?? []).length})</h2>
      {(tor ?? []).length === 0 ? <p className="muted">None pending.</p> : (tor ?? []).map((r: any) => (<form action={timeoff} key={r.id} style={{ borderBottom: '1px solid var(--line)', padding: '10px 0' }}>
        <strong>{r.ref_no}</strong> - {nm(r.employee_id)}: {LEAVE_LABEL[r.leave_type]}, {r.hours}h, {fmtDate(r.start_date)} to {fmtDate(r.end_date)}<div className="small muted">{r.reason}</div><Dec id={r.id} ok="approve" no="deny" /></form>))}</div>
    <div className="card"><h2>Absence notes to review ({(abn ?? []).length})</h2>
      {(abn ?? []).length === 0 ? <p className="muted">None pending.</p> : (abn ?? []).map((n: any) => { const i: any = incOf(n.incident_id); return (<form action={note} key={n.id} style={{ borderBottom: '1px solid var(--line)', padding: '10px 0' }}>
        <strong>{nm(n.employee_id)}</strong> - absence {i ? fmtDate(i.incident_date) : ''} {n.late && <Pill c="red">LATE (after 3 working days)</Pill>} <span className="muted small">submitted {fmtTime(n.submitted_at)}</span>
        <div><a href={`/api/file?bucket=absence-notes&path=${encodeURIComponent(n.storage_path)}`}>{n.file_name}</a> <span className="small muted">{n.comment}</span></div><Dec id={n.id} ok="accept" no="reject" /></form>); })}</div>
    <div className="card"><h2>Form and letter requests ({(frq ?? []).length})</h2>
      {(frq ?? []).length === 0 ? <p className="muted">None open.</p> : (frq ?? []).map((r: any) => (<form action={form} key={r.id} style={{ borderBottom: '1px solid var(--line)', padding: '10px 0' }}>
        <strong>{r.ref_no}</strong> - {nm(r.employee_id)}: {r.form_type.replace(/_/g, ' ')}<div className="small muted">{r.details}</div><input type="hidden" name="emp" value={r.employee_id} />
        <Dec id={r.id} ok="fulfilled" no="declined" /><p className="small muted">To fulfill: <a href="/admin/letters">generate the letter</a>, send it for e-signature from the employee page, then mark fulfilled.</p></form>))}</div>
  </>);
}
