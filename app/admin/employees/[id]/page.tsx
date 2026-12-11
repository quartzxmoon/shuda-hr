import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth';
import { Msg, Pill, StandPill, go } from '@/components/ui';
import { LEAVE_LABEL, STATUS_LABEL, daysBetween, fmtDate, fmtTime, str, todayET } from '@/lib/util';

const CATS = ['identity_i9', 'tax_forms', 'offer_employment', 'policy_agreement', 'discipline', 'medical_leave', 'excuse_note', 'payroll', 'training', 'performance', 'letter', 'termination', 'other'];

export default async function EmployeePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const q = await searchParams;
  const { s } = await requireAdmin();
  const here = `/admin/employees/${id}`;
  const { data: emp } = await s.from('employees').select('*').eq('id', id).maybeSingle();
  if (!emp) return <p>Employee not found.</p>;
  const [{ data: st }, { data: inc }, { data: codes }, { data: bal }, { data: dis }, { data: pro }, { data: docs }, { data: notes }, { data: sigs }, { data: leave }] = await Promise.all([
    s.from('employee_standing').select('*').eq('employee_id', id).maybeSingle(),
    s.from('attendance_incidents').select('*').eq('employee_id', id).order('incident_date', { ascending: false }).limit(100),
    s.from('action_codes').select('*').eq('active', true).order('sort'),
    s.rpc('leave_balances', { p_employee: id }),
    s.from('discipline_actions').select('*').eq('employee_id', id).order('action_date', { ascending: false }),
    s.from('probations').select('*').eq('employee_id', id).order('start_date', { ascending: false }),
    s.from('documents').select('*').eq('employee_id', id).order('uploaded_at', { ascending: false }),
    s.from('employee_admin_notes').select('*').eq('employee_id', id).order('created_at', { ascending: false }),
    s.from('signature_requests').select('*').eq('employee_id', id).order('requested_at', { ascending: false }),
    s.from('leave_entries').select('*').eq('employee_id', id).order('entry_date', { ascending: false }).limit(30),
  ]);
  const today = todayET();
  const active = (pro ?? []).find((p: any) => p.status === 'active');
  const stand = st?.standing ?? 'green';
  const attCodes = (codes ?? []).filter((c: any) => c.kind === 'attendance' || c.kind === 'leave');
  const disCodes = (codes ?? []).filter((c: any) => c.kind === 'discipline');
  const docName = (did: string) => (docs ?? []).find((d: any) => d.id === did)?.title ?? '-';

  async function logIncident(fd: FormData) {
    'use server'; const { s } = await requireAdmin();
    const row: any = { employee_id: id, incident_date: str(fd, 'date'), code: str(fd, 'code'), notes: str(fd, 'notes') || null };
    if (str(fd, 'hours')) row.hours = Number(str(fd, 'hours'));
    const { error } = await s.from('attendance_incidents').insert(row);
    if (error) go(here, 'e', error.message); revalidatePath(here); go(here, 'm', 'Entry logged.');
  }
  async function voidIncident(fd: FormData) {
    'use server'; const { s } = await requireAdmin();
    const { error } = await s.from('attendance_incidents').update({ status: 'voided', notes: `${str(fd, 'notes')} | Voided by owner: ${str(fd, 'why') || 'no reason given'}` }).eq('id', str(fd, 'iid'));
    if (error) go(here, 'e', error.message); go(here, 'm', 'Entry voided (kept in history).');
  }
  async function addLeave(fd: FormData) {
    'use server'; const { s } = await requireAdmin();
    const hrs = Number(str(fd, 'hours')); if (!hrs) go(here, 'e', 'Enter hours (use a negative number for a deduction).');
    const { error } = await s.from('leave_entries').insert({ employee_id: id, leave_type: str(fd, 'leave_type'), entry_date: str(fd, 'date') || todayET(), hours: hrs, kind: hrs > 0 ? 'allotment' : 'adjustment', note: str(fd, 'note') || null });
    if (error) go(here, 'e', error.message); go(here, 'm', 'Leave balance updated.');
  }
  async function issueDiscipline(fd: FormData) {
    'use server'; const { s } = await requireAdmin();
    const { error } = await s.from('discipline_actions').insert({ employee_id: id, code: str(fd, 'code'), action_date: str(fd, 'date') || todayET(), summary: str(fd, 'summary'), details: str(fd, 'details') || null, visible_to_employee: fd.get('visible') === 'on' });
    if (error) go(here, 'e', error.message); go(here, 'm', 'Discipline record created.');
  }
  async function startProbation(fd: FormData) {
    'use server'; const { s } = await requireAdmin();
    const { error } = await s.from('probations').insert({ employee_id: id, start_date: str(fd, 'start'), end_date: str(fd, 'end'), notes: str(fd, 'notes') || 'Manual probation' });
    if (error) go(here, 'e', error.message); go(here, 'm', 'Probation started.');
  }
  async function endProbation(fd: FormData) {
    'use server'; const { s } = await requireAdmin();
    const { error } = await s.from('probations').update({ status: str(fd, 'to'), closed_at: new Date().toISOString() }).eq('id', str(fd, 'pid'));
    if (error) go(here, 'e', error.message); go(here, 'm', 'Probation updated.');
  }
  async function addNote(fd: FormData) {
    'use server'; const { s, user } = await requireAdmin();
    const { error } = await s.from('employee_admin_notes').insert({ employee_id: id, note: str(fd, 'note'), created_by: user.id });
    if (error) go(here, 'e', error.message); go(here, 'm', 'Note saved.');
  }
  async function updateProfile(fd: FormData) {
    'use server'; const { s } = await requireAdmin();
    const { error } = await s.from('employees').update({
      first_name: str(fd, 'first_name'), last_name: str(fd, 'last_name'), email: str(fd, 'email') || null, phone: str(fd, 'phone') || null,
      position: str(fd, 'position') || null, department: str(fd, 'department') || null, worker_type: str(fd, 'worker_type'), pay_type: str(fd, 'pay_type'),
      hire_date: str(fd, 'hire_date') || null, status: str(fd, 'status'), termination_date: str(fd, 'termination_date') || null,
      scheduled_day_hours: str(fd, 'day_hours') ? Number(str(fd, 'day_hours')) : null,
      schedule_role: str(fd, 'schedule_role') || 'rep', std_start: str(fd, 'std_start') || null,
      std_days: fd.getAll('std_days').map(Number).filter((n) => n >= 1 && n <= 7), target_hours: str(fd, 'target_hours') ? Number(str(fd, 'target_hours')) : null,
      flsa_status: str(fd, 'flsa_status') || 'unreviewed', ot_pay_eligible: fd.get('ot_pay_eligible') === 'on',
    }).eq('id', id);
    if (error) go(here, 'e', error.message); go(here, 'm', 'Profile saved.');
  }
  async function regen() {
    'use server'; const { s } = await requireAdmin();
    const { data, error } = await s.rpc('regenerate_invite', { p_employee: id });
    if (error) go(here, 'e', error.message); go(here, 'm', `New invite code: ${data} (valid 14 days).`);
  }
  async function uploadDoc(fd: FormData) {
    'use server'; const { s, user } = await requireAdmin();
    const f = fd.get('file') as File | null;
    if (!f || !f.size) go(here, 'e', 'Choose a file.');
    const safe = f!.name.replace(/[^A-Za-z0-9._-]/g, '_');
    const path = `${id}/${crypto.randomUUID()}-${safe}`;
    const up = await s.storage.from('employee-docs').upload(path, f!, { contentType: f!.type || 'application/octet-stream', upsert: false });
    if (up.error) go(here, 'e', up.error.message);
    const { error } = await s.from('documents').insert({ employee_id: id, category: str(fd, 'category'), title: str(fd, 'title') || safe, file_name: safe, storage_path: path, mime_type: f!.type, size_bytes: f!.size, visible_to_employee: fd.get('visible') === 'on', uploaded_by: user.id });
    if (error) go(here, 'e', error.message); go(here, 'm', 'Document filed.');
  }
  async function toggleVisible(fd: FormData) {
    'use server'; const { s } = await requireAdmin();
    await s.from('documents').update({ visible_to_employee: fd.get('to') === '1' }).eq('id', str(fd, 'did')); go(here, 'm', 'Visibility updated.');
  }
  async function requestSig(fd: FormData) {
    'use server'; const { s } = await requireAdmin();
    const role = str(fd, 'role');
    const { error } = await s.from('signature_requests').insert({ document_id: str(fd, 'document'), employee_id: id, signer_role: role, message: str(fd, 'message') || null });
    if (error) go(here, 'e', error.message);
    if (role === 'employee') await s.from('notifications').insert({ audience: 'employee', employee_id: id, kind: 'signature', title: 'Signature requested', body: 'Management sent a document for your signature.', link: '/me/documents' });
    go(here, 'm', role === 'admin' ? 'Added to your signature queue.' : 'Sent to employee for signature.');
  }

  return (<>
    <p className="small"><a href="/admin/employees">&larr; All employees</a></p>
    <h1>{emp.first_name} {emp.last_name} <span className="muted" style={{ fontWeight: 400 }}>{emp.emp_no}</span></h1>
    <p className="sub">{emp.position ?? 'No position set'}{emp.department ? ` - ${emp.department}` : ''} - {emp.worker_type === '1099' ? '1099 contractor' : 'W-2 employee'} - {emp.status}</p>
    <Msg q={q} />
    <div className="grid g3">
      <div className={`stand ${stand}`}><div className="small">Attendance standing</div><div className="big">{Number(st?.points ?? 0).toFixed(1)} pts</div><StandPill s={stand} />
        <div className="small" style={{ marginTop: 6 }}>{st?.next_expiry ? `Next points expire ${fmtDate(st.next_expiry)}` : 'No points expiring'}</div></div>
      <div className="card"><h2>Probation</h2>{active ? (<>
        <div style={{ fontSize: 28, fontWeight: 800 }}>{daysBetween(today, active.end_date)} days left</div>
        <div className="small muted">{fmtDate(active.start_date)} to {fmtDate(active.end_date)} ({active.ref_no})</div>
        <form action={endProbation} style={{ marginTop: 8 }}><input type="hidden" name="pid" value={active.id} /><input type="hidden" name="to" value="completed" /><button className="alt sm">Close early as completed</button></form>
      </>) : <p className="muted">Not on probation.</p>}</div>
      <div className="card"><h2>Leave balances (hours)</h2><table><tbody>{(bal ?? []).map((b: any) => (<tr key={b.leave_type}><td>{LEAVE_LABEL[b.leave_type]}</td><td style={{ textAlign: 'right' }}><strong>{Number(b.balance).toFixed(2)}</strong></td></tr>))}</tbody></table></div>
    </div>

    {emp.invite_code && <div className="card"><h2>Portal invite</h2><p>Code: <strong style={{ letterSpacing: 2, fontSize: 18 }}>{emp.invite_code}</strong> <span className="muted small">expires {fmtTime(emp.invite_expires_at)}. Employee signs up at /login, then enters this code.</span></p>
      <form action={regen}><button className="alt sm">Generate new code</button></form></div>}
    {!emp.invite_code && !emp.user_id && <div className="card"><h2>Portal invite</h2><p className="muted">Code expired or cleared.</p><form action={regen}><button className="alt sm">Generate new code</button></form></div>}

    <div className="card"><h2>Log attendance or leave</h2><form action={logIncident}><div className="row">
      <div><label>Date</label><input type="date" name="date" defaultValue={today} required /></div>
      <div><label>Code</label><select name="code">{attCodes.map((c: any) => <option key={c.code} value={c.code}>{c.code} - {c.label}{c.default_points > 0 ? ` (${c.default_points} pt)` : ''}</option>)}</select></div>
      <div><label>Hours (leave codes)</label><input name="hours" type="number" step="0.25" placeholder="auto" /></div>
      <div style={{ flex: 2 }}><label>Notes</label><input name="notes" /></div><div><button>Log</button></div></div></form>
      <p className="small muted">Protected leave (FMLA, ADA accommodation, jury duty, military leave and similar) should not generate points. Use an excused leave code for those. Verification required: confirm with counsel which absences are legally protected in your state.</p></div>

    <div className="card"><h2>Attendance history</h2><table><thead><tr><th>Ref</th><th>Date</th><th>Code</th><th>Pts</th><th>Expires</th><th>Status</th><th>Notes</th><th></th></tr></thead><tbody>
      {(inc ?? []).map((i: any) => (<tr key={i.id}><td className="small">{i.ref_no}</td><td>{fmtDate(i.incident_date)}</td><td>{i.code}{i.during_probation && <> <Pill c="red">probation</Pill></>}</td>
        <td>{Number(i.points ?? 0) > 0 ? Number(i.points).toFixed(1) : '-'}</td><td>{i.points_expire_on && i.status === 'assessed' ? fmtDate(i.points_expire_on) : '-'}</td>
        <td><Pill c={i.status === 'assessed' ? 'yellow' : i.status === 'voided' ? 'gray' : i.status === 'excused' ? 'green' : 'blue'}>{STATUS_LABEL[i.status]}</Pill>{i.note_due_date && i.status === 'pending_note' && <div className="small muted">note due {fmtDate(i.note_due_date)}</div>}</td>
        <td className="small" style={{ whiteSpace: 'pre-wrap', maxWidth: 260 }}>{i.notes}</td>
        <td>{i.status !== 'voided' && <form action={voidIncident} className="row"><input type="hidden" name="iid" value={i.id} /><input type="hidden" name="notes" value={i.notes ?? ''} /><input name="why" placeholder="reason" style={{ width: 110 }} /><button className="alt sm">Void</button></form>}</td></tr>))}
      {(inc ?? []).length === 0 && <tr><td colSpan={8} className="muted">No entries.</td></tr>}
    </tbody></table></div>

    <div className="grid g2">
      <div className="card"><h2>Leave allotments and adjustments</h2><form action={addLeave}><div className="row">
        <div><label>Type</label><select name="leave_type">{Object.entries(LEAVE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div><label>Hours (+ add / - deduct)</label><input name="hours" type="number" step="0.25" required /></div>
        <div><label>Date</label><input type="date" name="date" defaultValue={today} /></div></div>
        <label>Note</label><input name="note" /><div style={{ marginTop: 8 }}><button>Save</button></div></form>
        <table style={{ marginTop: 10 }}><tbody>{(leave ?? []).slice(0, 8).map((l: any) => (<tr key={l.id}><td className="small">{fmtDate(l.entry_date)}</td><td>{LEAVE_LABEL[l.leave_type]}</td><td>{Number(l.hours) > 0 ? '+' : ''}{l.hours}h</td><td className="small muted">{l.note}</td></tr>))}</tbody></table></div>
      <div className="card"><h2>Issue discipline</h2><form action={issueDiscipline}><div className="row">
        <div><label>Type</label><select name="code">{disCodes.map((c: any) => <option key={c.code} value={c.code}>{c.label}</option>)}</select></div>
        <div><label>Date</label><input type="date" name="date" defaultValue={today} /></div></div>
        <label>Summary (employee sees this)</label><input name="summary" required /><label>Details</label><textarea name="details" />
        <label><input type="checkbox" name="visible" defaultChecked style={{ width: 'auto' }} /> Visible to employee</label>
        <p className="small muted">Terminating here sets the employee to terminated. Verification required: follow your own written policy and consult counsel before any termination.</p>
        <button>Record</button></form></div>
    </div>

    <div className="card"><h2>Discipline history</h2><table><thead><tr><th>Ref</th><th>Date</th><th>Action</th><th>Summary</th><th>Status</th></tr></thead><tbody>
      {(dis ?? []).map((d: any) => (<tr key={d.id}><td className="small">{d.ref_no}</td><td>{fmtDate(d.action_date)}</td><td>{d.code}</td><td>{d.summary}<div className="small muted">{d.details}</div></td><td>{d.status}{d.acknowledged_at && <div className="small muted">ack {fmtDate(d.acknowledged_at)}</div>}</td></tr>))}
      {(dis ?? []).length === 0 && <tr><td colSpan={5} className="muted">None.</td></tr>}</tbody></table></div>

    <div className="card"><h2>Probation records</h2><table><thead><tr><th>Ref</th><th>Start</th><th>End</th><th>Status</th><th>Trigger</th></tr></thead><tbody>
      {(pro ?? []).map((p: any) => (<tr key={p.id}><td className="small">{p.ref_no}</td><td>{fmtDate(p.start_date)}</td><td>{fmtDate(p.end_date)}</td><td>{p.status}</td><td className="small">{p.notes}</td></tr>))}
      {(pro ?? []).length === 0 && <tr><td colSpan={5} className="muted">None.</td></tr>}</tbody></table>
      {!active && <form action={startProbation} style={{ marginTop: 10 }}><div className="row"><div><label>Start</label><input type="date" name="start" defaultValue={today} required /></div><div><label>End</label><input type="date" name="end" required /></div><div><label>Notes</label><input name="notes" /></div><div><button className="alt">Start manual probation</button></div></div></form>}
      {active && <form action={endProbation} style={{ marginTop: 10 }}><input type="hidden" name="pid" value={active.id} /><input type="hidden" name="to" value="cancelled" /><button className="alt sm">Cancel this probation</button></form>}</div>

    <div className="card"><h2>E-file cabinet</h2><table><thead><tr><th>Category</th><th>Title</th><th>Filed</th><th>Employee can see</th><th></th></tr></thead><tbody>
      {(docs ?? []).map((d: any) => (<tr key={d.id}><td>{d.category.replace(/_/g, ' ')}</td><td><a href={`/admin/documents/${d.id}`}>{d.title}</a></td><td>{fmtDate(d.uploaded_at)}</td>
        <td><form action={toggleVisible}><input type="hidden" name="did" value={d.id} /><input type="hidden" name="to" value={d.visible_to_employee ? '0' : '1'} /><button className="alt sm">{d.visible_to_employee ? 'Yes - hide' : 'No - share'}</button></form></td><td className="small"><a href={`/api/file?bucket=employee-docs&path=${encodeURIComponent(d.storage_path)}`}>download</a></td></tr>))}
      {(docs ?? []).length === 0 && <tr><td colSpan={5} className="muted">No documents.</td></tr>}</tbody></table>
      <form action={uploadDoc} style={{ marginTop: 12 }}><div className="row"><div><label>Category</label><select name="category">{CATS.map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}</select></div>
        <div><label>Title</label><input name="title" /></div><div><label>File (PDF, image, Word, 15 MB max)</label><input type="file" name="file" required /></div></div>
        <label><input type="checkbox" name="visible" style={{ width: 'auto' }} /> Employee can view this file in their portal</label><div style={{ marginTop: 8 }}><button>Upload to file cabinet</button></div>
        <p className="small muted">Retention periods vary by record type and state. Verification required: confirm retention rules (I-9, payroll, personnel files) before deleting anything.</p></form></div>

    <div className="card"><h2>E-signature requests</h2><table><thead><tr><th>Ref</th><th>Document</th><th>Signer</th><th>Status</th><th>Signed</th></tr></thead><tbody>
      {(sigs ?? []).map((g: any) => (<tr key={g.id}><td className="small">{g.ref_no}</td><td>{docName(g.document_id)}</td><td>{g.signer_role}</td><td>{g.status}</td><td>{g.signed_at ? `${fmtTime(g.signed_at)} - ${g.typed_name}` : '-'}</td></tr>))}
      {(sigs ?? []).length === 0 && <tr><td colSpan={5} className="muted">None.</td></tr>}</tbody></table>
      {(docs ?? []).length > 0 && <form action={requestSig} style={{ marginTop: 10 }}><div className="row"><div><label>Document</label><select name="document">{(docs ?? []).map((d: any) => <option key={d.id} value={d.id}>{d.title}</option>)}</select></div>
        <div><label>Who signs</label><select name="role"><option value="employee">Employee</option><option value="admin">Me (owner)</option></select></div><div><label>Message</label><input name="message" /></div><div><button className="alt">Request signature</button></div></div></form>}</div>

    <div className="card"><h2>Private owner notes</h2><p className="small muted">Never shown to the employee.</p>
      <form action={addNote}><textarea name="note" required /><div style={{ marginTop: 8 }}><button className="alt">Add note</button></div></form>
      <table style={{ marginTop: 10 }}><tbody>{(notes ?? []).map((n: any) => (<tr key={n.id}><td className="small muted" style={{ whiteSpace: 'nowrap' }}>{fmtTime(n.created_at)}</td><td style={{ whiteSpace: 'pre-wrap' }}>{n.note}</td></tr>))}</tbody></table></div>

    <div className="card"><h2>Profile</h2><form action={updateProfile}>
      <div className="row"><div><label>First</label><input name="first_name" defaultValue={emp.first_name} required /></div><div><label>Last</label><input name="last_name" defaultValue={emp.last_name} required /></div>
        <div><label>Email</label><input name="email" defaultValue={emp.email ?? ''} /></div><div><label>Phone</label><input name="phone" defaultValue={emp.phone ?? ''} /></div></div>
      <div className="row"><div><label>Position</label><input name="position" defaultValue={emp.position ?? ''} /></div><div><label>Department</label><input name="department" defaultValue={emp.department ?? ''} /></div>
        <div><label>Worker type</label><select name="worker_type" defaultValue={emp.worker_type}><option value="w2">W-2</option><option value="1099">1099</option></select></div>
        <div><label>Pay type</label><select name="pay_type" defaultValue={emp.pay_type}><option value="hourly">Hourly</option><option value="salary">Salary</option></select></div></div>
      <div className="row"><div><label>Hire date</label><input type="date" name="hire_date" defaultValue={emp.hire_date ?? ''} /></div>
        <div><label>Status</label><select name="status" defaultValue={emp.status}><option>active</option><option>on_leave</option><option>inactive</option><option>terminated</option></select></div>
        <div><label>Termination date</label><input type="date" name="termination_date" defaultValue={emp.termination_date ?? ''} /></div>
        <div><label>Scheduled hours per day</label><input name="day_hours" type="number" step="0.25" defaultValue={emp.scheduled_day_hours ?? ''} placeholder="policy default" /></div></div>
      <h2 style={{ marginTop: 14 }}>Scheduling and labor compliance</h2>
      <div className="row"><div><label>Schedule role (Saturday cap)</label><select name="schedule_role" defaultValue={emp.schedule_role ?? 'rep'}><option value="rep">Rep</option><option value="team_lead">Team lead</option><option value="supervisor">Supervisor</option><option value="manager">Manager</option></select></div>
        <div><label>Standard start time</label><input type="time" name="std_start" defaultValue={emp.std_start?.slice(0, 5) ?? ''} /></div>
        <div><label>Target weekly hours</label><input name="target_hours" type="number" step="0.5" defaultValue={emp.target_hours ?? ''} placeholder="policy default (40)" /></div></div>
      <label>Standard work days</label><div className="row" style={{ gap: 14 }}>{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d, i) => (<label key={d} style={{ display: 'flex', gap: 5, alignItems: 'center', margin: 0 }}><input type="checkbox" name="std_days" value={i + 1} defaultChecked={(emp.std_days ?? [1, 2, 3, 4, 5]).includes(i + 1)} />{d}</label>))}</div>
      <div className="row"><div><label>FLSA classification (record only after review)</label><select name="flsa_status" defaultValue={emp.flsa_status ?? 'unreviewed'}><option value="unreviewed">Not yet reviewed</option><option value="nonexempt">Non-exempt (overtime eligible)</option><option value="exempt">Exempt (reviewed)</option></select></div>
        <div style={{ flex: 2 }}><label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" name="ot_pay_eligible" defaultChecked={emp.ot_pay_eligible} /> Pay overtime for this employee (salaried option)</label></div></div>
      <p className="small muted">Salaried does not automatically mean exempt. Leave classification as not reviewed until you have confirmed it (verification required).</p>
      <div style={{ marginTop: 10 }}><button>Save profile</button></div></form></div>
  </>);
}
