import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth';
import { StandPill } from '@/components/ui';
import { daysBetween, fmtDate, fmtTime, todayET } from '@/lib/util';

export default async function Dashboard() {
  const { s } = await requireAdmin();
  const today = todayET();
  const [{ data: stand }, { data: notifs }, { data: pend }] = await Promise.all([
    s.from('employee_standing').select('*').neq('status', 'terminated').order('points', { ascending: false }),
    s.from('notifications').select('*').eq('audience', 'admin').order('created_at', { ascending: false }).limit(15),
    s.from('attendance_incidents').select('id,ref_no,employee_id,incident_date,note_due_date').eq('status', 'pending_note').order('note_due_date'),
  ]);
  const rows = stand ?? [];
  const cnt = (c: string) => rows.filter((r: any) => r.standing === c).length;
  const onProb = rows.filter((r: any) => r.probation_id);
  const name = (id: string) => { const r: any = rows.find((x: any) => x.employee_id === id); return r ? `${r.first_name} ${r.last_name}` : '-'; };

  async function readAll() { 'use server'; const { s } = await requireAdmin(); await s.from('notifications').update({ read_at: new Date().toISOString() }).eq('audience', 'admin').is('read_at', null); revalidatePath('/admin'); }

  return (<>
    <h1>Command center</h1><p className="sub">Shuda Enterprises LLC - workforce overview as of {fmtDate(today)} (Eastern time)</p>
    <div className="grid g4">
      <div className="card kpi"><h2>Active staff</h2><div className="n">{rows.filter((r: any) => r.status === 'active').length}</div></div>
      <div className="card kpi"><h2>Good standing</h2><div className="n" style={{ color: 'var(--green)' }}>{cnt('green')}</div></div>
      <div className="card kpi"><h2>Warning</h2><div className="n" style={{ color: 'var(--yellow)' }}>{cnt('yellow')}</div></div>
      <div className="card kpi"><h2>At risk</h2><div className="n" style={{ color: 'var(--red)' }}>{cnt('red')}</div></div>
    </div>
    <div className="grid g2">
      <div className="card"><h2>Probation countdown</h2>
        {onProb.length === 0 ? <p className="muted">No employees on probation.</p> :
          <table><thead><tr><th>Employee</th><th>Ends</th><th>Time left</th></tr></thead><tbody>
            {onProb.map((r: any) => { const left = daysBetween(today, r.probation_end); return (
              <tr key={r.employee_id}><td><a href={`/admin/employees/${r.employee_id}`}>{r.first_name} {r.last_name}</a></td><td>{fmtDate(r.probation_end)}</td>
                <td><strong>{left} days</strong> <span className="muted small">(~{Math.floor(left / 30)} mo {left % 30} d)</span></td></tr>); })}
          </tbody></table>}
      </div>
      <div className="card"><h2>Excuse notes due</h2>
        {(pend ?? []).length === 0 ? <p className="muted">Nothing awaiting a note.</p> :
          <table><thead><tr><th>Employee</th><th>Absence</th><th>Note due</th></tr></thead><tbody>
            {(pend ?? []).map((p: any) => (<tr key={p.id}><td>{name(p.employee_id)}</td><td>{fmtDate(p.incident_date)}</td><td>{fmtDate(p.note_due_date)}</td></tr>))}
          </tbody></table>}
      </div>
    </div>
    <div className="card"><h2>Standing by employee</h2>
      <table><thead><tr><th>#</th><th>Employee</th><th>Standing</th><th>Active points</th><th>Next points expire</th></tr></thead><tbody>
        {rows.map((r: any) => (<tr key={r.employee_id}><td>{r.emp_no}</td><td><a href={`/admin/employees/${r.employee_id}`}>{r.first_name} {r.last_name}</a></td>
          <td><StandPill s={r.standing} /></td><td>{Number(r.points).toFixed(1)}</td><td>{r.next_expiry ? fmtDate(r.next_expiry) : '-'}</td></tr>))}
        {rows.length === 0 && <tr><td colSpan={5} className="muted">No employees yet. <a href="/admin/employees">Add the first employee</a>.</td></tr>}
      </tbody></table>
    </div>
    <div className="card"><div className="row"><h2 style={{ flex: 1 }}>Alerts</h2><form action={readAll}><button className="alt sm">Mark all read</button></form></div>
      {(notifs ?? []).length === 0 ? <p className="muted">No alerts yet.</p> :
        <table><tbody>{(notifs ?? []).map((n: any) => (<tr key={n.id} style={{ fontWeight: n.read_at ? 400 : 700 }}>
          <td className="small muted" style={{ whiteSpace: 'nowrap' }}>{fmtTime(n.created_at)}</td><td>{n.link ? <a href={n.link}>{n.title}</a> : n.title}<div className="muted small" style={{ fontWeight: 400 }}>{n.body}</div></td></tr>))}</tbody></table>}
    </div>
  </>);
}
