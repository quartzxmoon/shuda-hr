import { requireAdmin } from '@/lib/auth';
import { BarChart, CountUp, Donut, Heatmap, LineChart } from '@/components/viz';
import { addDays, fmtDate, todayET, weekStart } from '@/lib/util';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dow = (d: string) => (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7;

export default async function Analytics() {
  const { s } = await requireAdmin(); const today = todayET();
  const from = addDays(weekStart(today), -7 * 15);
  const [{ data: inc }, { data: emps }, { data: tor }, { data: mk }, { data: codes }] = await Promise.all([
    s.from('attendance_incidents').select('employee_id,incident_date,code,points,status').gte('incident_date', from).neq('status', 'voided'),
    s.from('employees').select('id,department,status'),
    s.from('time_off_requests').select('status,leave_type'),
    s.from('makeup_obligations').select('status,hours_owed'),
    s.from('action_codes').select('code,label'),
  ]);
  const I: any[] = inc ?? [];
  const wks = Array.from({ length: 16 }, (_, i) => addDays(from, i * 7));
  const byDow = DAYS.map((_, k) => I.filter((i) => dow(i.incident_date) === k).length);
  const heat = DAYS.map((_, k) => wks.map((w) => I.filter((i) => weekStart(i.incident_date) === w && dow(i.incident_date) === k).length));
  const codeCount = new Map<string, number>(); for (const i of I) codeCount.set(i.code, (codeCount.get(i.code) ?? 0) + 1);
  const palette = ['var(--chart1)', 'var(--chart2)', 'var(--chart3)', 'var(--yellow)', 'var(--red)', 'var(--green)', 'var(--violet)', 'var(--blue)'];
  const codeData = [...codeCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([c, v], i) => ({ label: (codes ?? []).find((x: any) => x.code === c)?.label ?? c, value: v, color: palette[i % palette.length] }));
  const dept = new Map<string, number>(); for (const i of I) { const d = (emps ?? []).find((e: any) => e.id === i.employee_id)?.department ?? 'Unassigned'; dept.set(d, (dept.get(d) ?? 0) + Number(i.points ?? 0)); }
  const torS = (st: string) => (tor ?? []).filter((t: any) => t.status === st).length;
  return (<>
    <h1>Analytics</h1><p className="sub">Last 16 weeks. Everything here is calculated automatically from attendance, time off and make-up records.</p>
    <div className="grid g4">
      <div className="card kpi"><h2>Incidents</h2><div className="n"><CountUp to={I.length} /></div><div className="d">last 16 weeks</div></div>
      <div className="card kpi"><h2>Points assessed</h2><div className="n"><CountUp to={I.reduce((a, i) => a + Number(i.points ?? 0), 0)} decimals={1} /></div><div className="d">before expiry</div></div>
      <div className="card kpi"><h2>Time off pending</h2><div className="n"><CountUp to={torS('pending')} /></div><div className="d">{torS('approved')} approved so far</div></div>
      <div className="card kpi"><h2>Make-up hours open</h2><div className="n"><CountUp to={(mk ?? []).filter((m: any) => ['open', 'employee_proposed', 'needs_attention'].includes(m.status)).reduce((a: number, m: any) => a + Number(m.hours_owed), 0)} decimals={1} /></div><div className="d">across {(mk ?? []).filter((m: any) => ['open', 'employee_proposed', 'needs_attention'].includes(m.status)).length} items</div></div>
    </div>
    <div className="grid g2" style={{ marginTop: 16 }}>
      <div className="card"><h2>Incidents by weekday</h2><BarChart data={DAYS.map((d, i) => ({ label: d, value: byDow[i], color: i === 0 || i === 4 ? 'var(--chart2)' : 'var(--chart1)' }))} /></div>
      <div className="card"><h2>What kind of incidents</h2>{codeData.length ? <Donut data={codeData} center={<><b>{I.length}</b><span>total</span></>} /> : <p className="muted">No incidents recorded yet.</p>}</div>
    </div>
    <div className="grid g2" style={{ marginTop: 16 }}>
      <div className="card"><h2>Weekly trend</h2><LineChart labels={wks.map((w) => fmtDate(w).replace(/, \d{4}/, ''))} series={[{ name: 'Incidents', color: 'var(--chart1)', points: wks.map((w) => I.filter((i) => weekStart(i.incident_date) === w).length) }]} /></div>
      <div className="card"><h2>Points by department</h2><BarChart data={[...dept.entries()].map(([k, v], i) => ({ label: k.slice(0, 9), value: Number(v.toFixed(1)), color: palette[i % palette.length] }))} /></div>
    </div>
    <div className="card" style={{ marginTop: 16 }}><h2>Heatmap: weekday vs week</h2><Heatmap rows={DAYS} cols={wks.map((w) => fmtDate(w).replace(/, \d{4}/, '').replace(/^[A-Za-z]+ /, ''))} values={heat} /></div>
  </>);
}
