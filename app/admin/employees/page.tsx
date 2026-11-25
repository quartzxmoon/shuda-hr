import { requireAdmin } from '@/lib/auth';
import { Msg, StandPill, go } from '@/components/ui';
import { fmtDate, str } from '@/lib/util';

export default async function Employees({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireAdmin(); const q = await searchParams;
  const { data: rows } = await s.from('employee_standing').select('*').order('last_name');
  const { data: emps } = await s.from('employees').select('id,position,department,hire_date,worker_type,invite_code');
  const by = new Map((emps ?? []).map((e: any) => [e.id, e]));

  async function add(fd: FormData) {
    'use server';
    const { s } = await requireAdmin();
    const { data, error } = await s.from('employees').insert({
      first_name: str(fd, 'first_name'), last_name: str(fd, 'last_name'), email: str(fd, 'email') || null, phone: str(fd, 'phone') || null,
      position: str(fd, 'position') || null, department: str(fd, 'department') || null, worker_type: str(fd, 'worker_type'),
      pay_type: str(fd, 'pay_type'), hire_date: str(fd, 'hire_date') || null,
    }).select('id,invite_code').single();
    if (error) go('/admin/employees', 'e', error.message);
    go(`/admin/employees/${data!.id}`, 'm', `Employee created. Give them invite code ${data!.invite_code} (valid 14 days).`);
  }

  return (<>
    <h1>Employees</h1><p className="sub">Employee database. Records are never deleted - use status changes so history is preserved.</p>
    <Msg q={q} />
    <div className="card"><table><thead><tr><th>#</th><th>Name</th><th>Position</th><th>Type</th><th>Hired</th><th>Status</th><th>Standing</th><th>Portal</th></tr></thead><tbody>
      {(rows ?? []).map((r: any) => { const e: any = by.get(r.employee_id) ?? {}; return (
        <tr key={r.employee_id}><td>{r.emp_no}</td><td><a href={`/admin/employees/${r.employee_id}`}>{r.first_name} {r.last_name}</a></td><td>{e.position ?? '-'}</td>
          <td>{e.worker_type === '1099' ? '1099' : 'W-2'}</td><td>{fmtDate(e.hire_date)}</td><td>{r.status}</td><td><StandPill s={r.standing} /> {Number(r.points).toFixed(1)}</td>
          <td>{e.invite_code ? <span className="pill gray">invite pending</span> : <span className="pill blue">active</span>}</td></tr>); })}
      {(rows ?? []).length === 0 && <tr><td colSpan={8} className="muted">No employees yet.</td></tr>}
    </tbody></table></div>
    <div className="card"><h2>Add employee</h2><form action={add}>
      <div className="row"><div><label>First name</label><input name="first_name" required /></div><div><label>Last name</label><input name="last_name" required /></div>
        <div><label>Email (optional)</label><input name="email" type="email" /></div><div><label>Phone</label><input name="phone" /></div></div>
      <div className="row"><div><label>Position</label><input name="position" /></div><div><label>Department</label><input name="department" /></div>
        <div><label>Worker type</label><select name="worker_type"><option value="w2">W-2 employee</option><option value="1099">1099 contractor</option></select></div>
        <div><label>Pay type</label><select name="pay_type"><option value="hourly">Hourly</option><option value="salary">Salary</option></select></div>
        <div><label>Hire date</label><input name="hire_date" type="date" /></div></div>
      <p className="small muted">Do not enter Social Security numbers or bank account numbers here. Collect those on paper forms or in your payroll system.</p>
      <button>Create employee and invite code</button></form></div>
  </>);
}
