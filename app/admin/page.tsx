import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth';
import { StandPill } from '@/components/ui';
import { BarChart, CountUp, Donut, LineChart, Ring } from '@/components/viz';
import { daysBetween, fmtDate, fmtTime, todayET, weekStart } from '@/lib/util';

export default async function Dashboard() {
  const { s } = await requireAdmin();
  const today = todayET();
  const since = new Date(Date.parse(today + 'T00:00:00Z') - 77 * 86400000).toISOString().slice(0, 10);
  const [{ data: stand }, { data: notifs }, { data: pend }, { data: inc }, { data: mk }] = await Promise.all([
    s.from('employee_standing').select('*').neq('status', 'terminated').order('points', { ascending: false }),
    s.from('notifications').select('*').eq('audience', 'admin').order('created_at', { ascending: false }).limit(12),
    s.from('attendance_incidents').select('id,ref_no,employee_id,incident_date,note_due_date').eq('status', 'pending_note').order('note_due_date'),
    s.from('attendance_incidents').select('incident_date,points,status').gte('incident_date', since).neq('status', 'voided'),
    s.from('makeup_obligations').select('status'),
  ]);
  const rows = stand ?? [];
  const cnt = (c: string) => rows.filter((r: any) => r.standing === c).length;
  const onProb = rows.filter((r: any) => r.probation_id);
  const name = (id: string) => { const r: any = rows.find((x: any) => x.employee_id === id); return r ? `${r.first_name} ${r.last_name}` : '-'; };

  // last 12 weeks of incidents
  const wk: string[] = []; for (let i = 11; i >= 0; i--) wk.push(weekStart(new Date(Date.parse(today + 'T00:00:00Z') - i * 7 * 86400000).toISOString().slice(0, 10)));
  const byWeek = (f: (i: any) => number) => wk.map((w) => (inc ?? []).filter((i: any) => weekStart(i.incident_date) === w).reduce((a: number, i: any) => a + f(i), 0));
  const labels = wk.map((w) => fmtDate(w).replace(/, \d{4}/, ''));
  const mkOpen = (mk ?? []).filter((m: any) => ['open', 'employee_proposed', 'needs_attention'].includes(m.status)).length;

  async function readAll() { 'use server'; const { s } = await requireAdmin(); await s.from('notifications').update({ read_at: new Date().toISOString() }).eq('audience', 'admin').is('read_at', null); revalidatePath('/admin'); }

  return (<>
    <div className="hero"><h1>Command center</h1><p className="sub" style={{ margin: 0 }}>Shuda Enterprises LLC - workforce overview as of {fmtDate(today)} (Eastern time)</p></div>
    <div className="grid g4">
      <div className="card kpi"><h2>Active staff</h2><div className="n"><CountUp to={rows.filter((r: any) => r.status === 'active').length} /></div><div className="d">on payroll today</div></div>
      <div className="card kpi"><h2>Good standing</h2><div className="n" style={{ color: 'var(--green)' }}><CountUp to={cnt('green')} /></div><div className="d">under 1.0 points</div></div>
      <div className="card kpi"><h2>Warning / at risk</h2><div className="n" style={{ color: 'var(--yellow)' }}><CountUp to={cnt('yellow')} /> <span style={{ color: 'var(--red)' }}>/ <CountUp to={cnt('red')} /></span></div><div className="d">1.0 - 1.9 / 2.0+ points</div></div>
      <div className="card kpi"><h2>Make-ups open</h2><div className="n" style={{ color: mkOpen ? 'var(--violet)' : undefined }}><CountUp to={mkOpen} /></div><div className="d"><a href="/admin/makeups">review queue</a></div></div>
    </div>
    <div className="grid g2" style={{ marginTop: 16 }}>
      <div className="card"><h2>Incidents per week (12 weeks)</h2>
        <LineChart labels={labels} series={[{ name: 'Incidents', color: 'var(--chart1)', points: byWeek(() => 1) }, { name: 'Points', color: 'var(--chart2)', points: byWeek((i) => Number(i.points ?? 0)) }]} />
        <div className="legend"><span><i style={{ background: 'var(--chart1)' }} />Incidents</span><span><i style={{ background: 'var(--chart2)' }} />Points assessed</span></div></div>
      <div className="card"><h2>Team standing</h2>
        <Donut size={170} data={[{ label: 'Good standing', value: cnt('green'), color: 'var(--green)' }, { label: 'Warning', value: cnt('yellow'), color: 'var(--yellow)' }, { label: 'At risk', value: cnt('red'), color: 'var(--red)' }]}
          center={<><b><CountUp to={rows.length} /></b><span>employees</span></>} /></div>
    </div>
    <div className="grid g2" style={{ marginTop: 16 }}>
      <div className="card"><h2>Probation countdown</h2>
        {onProb.length === 0 ? <p className="muted">No employees on probation.</p> :
          <div className="grid g2">{onProb.map((r: any) => { const total = Math.max(1, daysBetween(r.probation_start, r.probation_end)), left = Math.max(0, daysBetween(today, r.probation_end)); return (
            <a key={r.employee_id} href={`/admin/employees/${r.employee_id}`} style={{ textDecoration: 'none', color: 'inherit', textAlign: 'center' }}>
              <Ring value={total - left} max={total} size={118} stroke={10} color="var(--violet)" big={left} small="days left" />
              <div style={{ fontWeight: 700 }}>{r.first_name} {r.last_name}</div><div className="small muted">ends {fmtDate(r.probation_end)}</div></a>); })}</div>}
      </div>
      <div className="card"><h2>Active points by employee</h2>
        {rows.length === 0 ? <p className="muted">No employees yet.</p> :
          <BarChart data={rows.slice(0, 10).map((r: any) => ({ label: r.first_name.slice(0, 7), value: Number(Number(r.points).toFixed(1)), color: r.standing === 'red' ? 'var(--red)' : r.standing === 'yellow' ? 'var(--yellow)' : 'var(--green)' }))} />}
      </div>
    </div>
    <div className="grid g2" style={{ marginTop: 16 }}>
      <div className="card"><h2>Excuse notes due</h2>
        {(pend ?? []).length === 0 ? <p className="muted">Nothing awaiting a note.</p> :
          <table><thead><tr><th>Employee</th><th>Absence</th><th>Note due</th></tr></thead><tbody>
            {(pend ?? []).map((p: any) => { const left = daysBetween(today, p.note_due_date); return (<tr key={p.id}><td>{name(p.employee_id)}</td><td>{fmtDate(p.incident_date)}</td><td>{fmtDate(p.note_due_date)} <span className={`pill ${left <= 0 ? 'red' : left <= 1 ? 'yellow' : 'blue'}`}>{left <= 0 ? 'due today' : `${left}d`}</span></td></tr>); })}
          </tbody></table>}
      </div>
      <div className="card"><div className="row"><h2 style={{ flex: 1 }}>Alerts</h2><form action={readAll}><button className="alt sm">Mark all read</button></form></div>
        {(notifs ?? []).length === 0 ? <p className="muted">No alerts yet.</p> :
          <table><tbody>{(notifs ?? []).map((n: any) => (<tr key={n.id} style={{ fontWeight: n.read_at ? 400 : 700 }}>
            <td className="small muted" style={{ whiteSpace: 'nowrap' }}>{fmtTime(n.created_at)}</td><td>{n.link ? <a href={n.link}>{n.title}</a> : n.title}<div className="muted small" style={{ fontWeight: 400 }}>{n.body}</div></td></tr>))}</tbody></table>}
      </div>
    </div>
    <div className="card" style={{ marginTop: 16 }}><h2>Standing by employee</h2>
      <table><thead><tr><th>#</th><th>Employee</th><th>Standing</th><th>Active points</th><th>Next points expire</th></tr></thead><tbody>
        {rows.map((r: any) => (<tr key={r.employee_id}><td>{r.emp_no}</td><td><a href={`/admin/employees/${r.employee_id}`}>{r.first_name} {r.last_name}</a></td>
          <td><StandPill s={r.standing} /></td><td>{Number(r.points).toFixed(1)}</td><td>{r.next_expiry ? fmtDate(r.next_expiry) : '-'}</td></tr>))}
        {rows.length === 0 && <tr><td colSpan={5} className="muted">No employees yet. <a href="/admin/employees">Add the first employee</a>.</td></tr>}
      </tbody></table>
    </div>
  </>);
}
