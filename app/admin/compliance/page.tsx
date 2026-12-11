import { requireAdmin } from '@/lib/auth';
import { Pill } from '@/components/ui';
import { CountUp, Heatmap, LineChart } from '@/components/viz';
import { addDays, dowLabel, fmtDate, todayET, weekStart } from '@/lib/util';

const FLAG: Record<string, [string, string]> = {
  ot_logged: ['Overtime logged', 'yellow'], high_logged: ['Excessive hours logged', 'red'], long_day: ['Long day', 'yellow'], ot_scheduled: ['Overtime scheduled', 'yellow'],
  missing_time_records: ['Scheduled but no time record', 'red'], worked_beyond_schedule: ['Worked beyond schedule', 'yellow'], stale_timer: ['Timer left running', 'red'], short_rest: ['Short rest between shifts', 'red'], consecutive_days: ['Too many days in a row', 'red'],
};
const PAY: Record<string, [string, string]> = { pay_due: ['Overtime pay due', 'red'], review_classification: ['Review exempt classification', 'yellow'], exempt_tracking: ['Exempt - tracking only', 'blue'], optional_pay: ['Optional OT pay', 'violet'] };

export default async function Compliance({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireAdmin(); const q = await searchParams;
  const to = weekStart(/^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '') ? q.to : todayET());
  const weeks = Math.min(26, Math.max(2, Number(q.weeks ?? 8)));
  const from = addDays(to, -7 * (weeks - 1));
  const { data, error } = await s.rpc('compliance_weeks', { p_from: from, p_to: to });
  const R: any[] = (data as any[]) ?? [];
  const wks = Array.from({ length: weeks }, (_, i) => addDays(from, i * 7));
  const people = [...new Map(R.map((r) => [r.employee_id, r])).values()];
  const flagged = R.filter((r) => (r.flags ?? []).length > 0);
  const n = (f: string) => R.filter((r) => (r.flags ?? []).includes(f)).length;
  const hrsSeries = wks.map((w) => R.filter((r) => r.week_start === w).reduce((a, r) => a + Number(r.logged_hours ?? 0), 0));
  const otSeries = wks.map((w) => R.filter((r) => r.week_start === w).reduce((a, r) => a + Number(r.ot_hours ?? 0), 0));

  return (<>
    <div className="topbar"><h1>Labor compliance</h1><a className="btn alt sm" href={`/api/compliance?from=${from}&to=${to}`}>Download CSV</a></div>
    <p className="sub">Audit view of scheduled vs logged hours, overtime, long days, rest periods and consecutive days, for hourly and salaried staff. Mon-Sun workweek, {weeks} weeks ending {fmtDate(addDays(to, 6))}.</p>
    {error && <div className="msg err">{error.message}. The scheduling database functions may not be installed yet.</div>}
    <div className="msg warn">These are internal tracking thresholds from your policy settings, not legal limits. Overtime, rest, minor and break rules vary by federal, Pennsylvania and local law, and salaried does not automatically mean exempt. Verification required with a qualified employment attorney or the PA Department of Labor &amp; Industry before relying on this view in an inspection.</div>
    <div className="grid g4">
      <div className="card kpi"><h2>Flagged weeks</h2><div className="n"><CountUp to={flagged.length} /></div><div className="d">of {R.length} employee-weeks</div></div>
      <div className="card kpi"><h2>Overtime logged</h2><div className="n" style={{ color: 'var(--yellow)' }}><CountUp to={n('ot_logged')} /></div><div className="d">employee-weeks over threshold</div></div>
      <div className="card kpi"><h2>Excessive hours</h2><div className="n" style={{ color: 'var(--red)' }}><CountUp to={n('high_logged')} /></div><div className="d">weeks over the high-hours mark</div></div>
      <div className="card kpi"><h2>Unlogged scheduled work</h2><div className="n" style={{ color: 'var(--red)' }}><CountUp to={n('missing_time_records') + n('worked_beyond_schedule')} /></div><div className="d">records to reconcile</div></div>
    </div>
    <div className="grid g2" style={{ marginTop: 16 }}>
      <div className="card"><h2>Hours logged vs overtime by week</h2><LineChart labels={wks.map((w) => fmtDate(w).replace(/, \d{4}/, ''))} series={[{ name: 'Logged hours', color: 'var(--chart1)', points: hrsSeries }, { name: 'Overtime hours', color: 'var(--red)', points: otSeries }]} /></div>
      <div className="card"><h2>Logged hours heatmap</h2>{people.length === 0 ? <p className="muted">No data in range.</p> :
        <Heatmap rows={people.map((p) => p.full_name)} cols={wks.map((w) => fmtDate(w).replace(/, \d{4}/, ''))} values={people.map((p) => wks.map((w) => Math.round(Number(R.find((r) => r.employee_id === p.employee_id && r.week_start === w)?.logged_hours ?? 0))))} />}</div>
    </div>
    <div className="card" style={{ marginTop: 16 }}><h2>Flagged employee-weeks</h2>
      <table><thead><tr><th>Employee</th><th>Week of</th><th>Scheduled</th><th>Logged</th><th>OT</th><th>Flags</th><th>Pay status</th></tr></thead><tbody>
        {flagged.sort((a, b) => b.week_start.localeCompare(a.week_start)).map((r, i) => (<tr key={i}><td><strong>{r.full_name}</strong><div className="small muted">{r.emp_no} - {r.pay_type}{r.pay_type === 'salary' ? `, ${r.flsa_status}` : ''}</div></td><td>{dowLabel(r.week_start)}</td>
          <td>{Number(r.scheduled_hours).toFixed(1)}</td><td>{Number(r.logged_hours).toFixed(1)}</td><td>{Number(r.ot_hours).toFixed(1)}</td>
          <td>{(r.flags ?? []).map((f: string) => <Pill key={f} c={FLAG[f]?.[1] ?? 'gray'}>{FLAG[f]?.[0] ?? f}</Pill>)}</td><td>{r.ot_pay_status && PAY[r.ot_pay_status] ? <Pill c={PAY[r.ot_pay_status][1]}>{PAY[r.ot_pay_status][0]}</Pill> : ''}</td></tr>))}
        {flagged.length === 0 && <tr><td colSpan={7} className="muted">Nothing flagged in this range.</td></tr>}</tbody></table></div>
    <div className="row noprint"><a className="btn alt sm" href={`/admin/compliance?to=${addDays(to, -7 * weeks)}&weeks=${weeks}`}>Earlier</a><a className="btn alt sm" href={`/admin/compliance?to=${addDays(to, 7 * weeks)}&weeks=${weeks}`}>Later</a><a className="btn alt sm" href={`/admin/compliance?weeks=${weeks === 8 ? 16 : 8}`}>{weeks === 8 ? 'Show 16 weeks' : 'Show 8 weeks'}</a></div>
  </>);
}
