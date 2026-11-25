import { requireAdmin } from '@/lib/auth';
import { Msg, Pill, go } from '@/components/ui';
import { STATUS_LABEL, fmtDate, str, todayET } from '@/lib/util';

export default async function Attendance({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireAdmin(); const q = await searchParams;
  const filter = q.status ?? '';
  let qq = s.from('attendance_incidents').select('*').order('incident_date', { ascending: false }).limit(200);
  if (filter) qq = qq.eq('status', filter);
  const [{ data: inc }, { data: emps }, { data: codes }] = await Promise.all([qq, s.from('employees').select('id,first_name,last_name,emp_no').order('last_name'), s.from('action_codes').select('*').order('sort')]);
  const nm = (id: string) => { const e: any = (emps ?? []).find((x: any) => x.id === id); return e ? `${e.first_name} ${e.last_name}` : '-'; };
  const attCodes = (codes ?? []).filter((c: any) => c.kind === 'attendance' || c.kind === 'leave');

  async function log(fd: FormData) {
    'use server'; const { s } = await requireAdmin();
    const { error } = await s.from('attendance_incidents').insert({ employee_id: str(fd, 'emp'), incident_date: str(fd, 'date'), code: str(fd, 'code'), notes: str(fd, 'notes') || null });
    if (error) go('/admin/attendance', 'e', error.message); go('/admin/attendance', 'm', 'Entry logged.');
  }
  async function maint() {
    'use server'; const { s } = await requireAdmin();
    const { data, error } = await s.rpc('run_attendance_maintenance');
    if (error) go('/admin/attendance', 'e', error.message);
    go('/admin/attendance', 'm', `Maintenance done: ${data.converted_absences} absence(s) converted, ${data.closed_probations} probation(s) closed.`);
  }
  return (<>
    <h1>Attendance and points</h1><p className="sub">Every attendance action carries a system code. Points expire automatically (policy default: 6 months after the incident). Maintenance also runs daily by itself.</p>
    <Msg q={q} />
    <div className="grid g2"><div className="card"><h2>Quick log</h2><form action={log}><div className="row">
      <div><label>Employee</label><select name="emp">{(emps ?? []).map((e: any) => <option key={e.id} value={e.id}>{e.first_name} {e.last_name} ({e.emp_no})</option>)}</select></div>
      <div><label>Date</label><input type="date" name="date" defaultValue={todayET()} required /></div>
      <div><label>Code</label><select name="code">{attCodes.map((c: any) => <option key={c.code} value={c.code}>{c.code} - {c.label}</option>)}</select></div></div>
      <label>Notes</label><input name="notes" /><div style={{ marginTop: 8 }}><button>Log entry</button></div></form></div>
      <div className="card"><h2>Code dictionary</h2><table><tbody>{(codes ?? []).map((c: any) => (<tr key={c.code}><td><strong>{c.code}</strong></td><td>{c.label}</td><td className="muted small">{c.kind}</td><td>{Number(c.default_points) > 0 ? `${c.default_points} pt` : ''}</td></tr>))}</tbody></table>
        <form action={maint} style={{ marginTop: 10 }}><button className="alt sm">Run maintenance now</button></form></div></div>
    <div className="card"><div className="row"><h2 style={{ flex: 1 }}>Recent entries</h2>
      <form method="get" className="row"><select name="status" defaultValue={filter} style={{ width: 170 }}><option value="">All statuses</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select><button className="alt sm">Filter</button></form></div>
      <table><thead><tr><th>Ref</th><th>Employee</th><th>Date</th><th>Code</th><th>Pts</th><th>Expires</th><th>Status</th></tr></thead><tbody>
        {(inc ?? []).map((i: any) => (<tr key={i.id}><td className="small">{i.ref_no}</td><td><a href={`/admin/employees/${i.employee_id}`}>{nm(i.employee_id)}</a></td><td>{fmtDate(i.incident_date)}</td><td>{i.code}{i.during_probation && <> <Pill c="red">probation</Pill></>}</td>
          <td>{Number(i.points ?? 0) > 0 ? Number(i.points).toFixed(1) : '-'}</td><td>{i.status === 'assessed' && i.points_expire_on ? fmtDate(i.points_expire_on) : '-'}</td><td>{STATUS_LABEL[i.status]}</td></tr>))}</tbody></table></div>
  </>);
}
