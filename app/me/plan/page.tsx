import { requireEmployee } from '@/lib/auth';
import { StandPill, Pill } from '@/components/ui';
import { CountUp, Ring, ProgressBar } from '@/components/viz';
import { daysBetween, fmtDate, fmtTime, str, todayET } from '@/lib/util';
import { Msg, go } from '@/components/ui';

// "My plan": a plain-language view of where the employee stands on attendance, what is on file,
// and exactly when points roll off. Formal improvement plans (issued by management) appear at the top.
export default async function MyPlan({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s, emp } = await requireEmployee(); const q = await searchParams;
  const today = todayET();
  const [{ data: st }, { data: inc }, { data: dis }, { data: pro }] = await Promise.all([
    s.from('employee_standing').select('*').eq('employee_id', emp.id).maybeSingle(),
    s.from('attendance_incidents').select('id,incident_date,code,points,points_expire_on').eq('status', 'assessed').gt('points', 0).gt('points_expire_on', today).order('points_expire_on'),
    s.from('discipline_actions').select('id,ref_no,action_date,code,summary,acknowledged_at').order('action_date', { ascending: false }).limit(10),
    s.from('probations').select('*').eq('status', 'active').order('start_date', { ascending: false }).limit(1),
  ]);
  const { data: plans } = await s.from('performance_plans').select('*').eq('employee_id', emp.id).neq('status', 'draft').order('created_at', { ascending: false });
  const planIds = (plans ?? []).map((x: any) => x.id);
  const [{ data: goals }, { data: checks }] = planIds.length ? await Promise.all([
    s.from('plan_goals').select('*').in('plan_id', planIds).order('position'), s.from('plan_checkins').select('*').in('plan_id', planIds).order('checkin_date', { ascending: false })]) : [{ data: [] }, { data: [] }];
  async function ack(fd: FormData) { 'use server'; const { s } = await requireEmployee(); const { error } = await s.rpc('acknowledge_plan', { p_id: str(fd, 'id') });
    if (error) go('/me/plan', 'e', error.message); go('/me/plan', 'm', 'Receipt recorded. This does not mean you agree with the plan.'); }
  async function respond(fd: FormData) { 'use server'; const { s } = await requireEmployee(); const { error } = await s.rpc('respond_checkin', { p_id: str(fd, 'id'), p_text: str(fd, 'text') });
    if (error) go('/me/plan', 'e', error.message); go('/me/plan', 'm', 'Your response was saved.'); }
  const active = (inc ?? []).map((i: any) => ({ ...i, points: Number(i.points) }));
  const total = active.reduce((a: number, i: any) => a + i.points, 0);
  const stand = st?.standing ?? 'green';
  const col = stand === 'red' ? 'var(--red)' : stand === 'yellow' ? 'var(--yellow)' : 'var(--green)';

  // Walk forward through expiry dates to find when the total first drops below each line.
  let running = total; const steps: { date: string; after: number }[] = [];
  for (const i of active) { running = Math.round((running - i.points) * 100) / 100; steps.push({ date: i.points_expire_on, after: running }); }
  const below = (line: number) => (total < line ? 'now' : steps.find((x) => x.after < line)?.date ?? null);
  const p = (pro ?? [])[0] as any;
  const probLeft = p ? Math.max(0, daysBetween(today, p.end_date)) : 0;
  const probTotal = p ? Math.max(1, daysBetween(p.start_date, p.end_date)) : 1;
  const when = (x: string | null) => (x === 'now' ? 'already there' : x ? fmtDate(x) : 'not within current records');

  return (<>
    <div className="hero"><h1>My attendance plan</h1><p className="sub" style={{ margin: 0 }}>Where you stand, what is on file, and when your points roll off. This page updates automatically.</p></div>
    <Msg q={q} />
    {(plans ?? []).map((pl: any) => (<div className="card" key={pl.id}>
      <h2>{pl.title} <Pill c={pl.status.startsWith('completed') ? 'green' : 'blue'}>{pl.status.replaceAll('_', ' ')}</Pill></h2>
      <p className="small muted">{pl.ref_no} / {fmtDate(pl.start_date)} to {fmtDate(pl.end_date)}</p><p>{pl.reason}</p>
      <table><thead><tr><th>Goal</th><th>How it is measured</th><th>Due</th><th>Status</th></tr></thead><tbody>{(goals ?? []).filter((g: any) => g.plan_id === pl.id).map((g: any) => (<tr key={g.id}><td>{g.goal}</td><td className="small">{g.measure ?? '-'}</td><td className="small">{g.due_date ? fmtDate(g.due_date) : '-'}</td><td><Pill c={g.status === 'met' ? 'green' : g.status === 'not_met' ? 'red' : 'gray'}>{g.status.replace('_', ' ')}</Pill></td></tr>))}</tbody></table>
      {!pl.acknowledged_at && ['active', 'extended'].includes(pl.status) ? <form action={ack} style={{ marginTop: 10 }}><input type="hidden" name="id" value={pl.id} /><button>I received this plan</button><span className="small muted"> Acknowledging receipt does not mean you agree. You can still respond to any check-in or file an appeal.</span></form> : pl.acknowledged_at && <p className="small muted">You acknowledged receipt on {fmtTime(pl.acknowledged_at)}.</p>}
      {(checks ?? []).filter((c: any) => c.plan_id === pl.id).map((c: any) => (<div key={c.id} style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--line)' }}><strong>Check-in {fmtDate(c.checkin_date)}</strong> <Pill c={c.progress === 'on_track' ? 'green' : c.progress === 'at_risk' ? 'yellow' : 'red'}>{c.progress.replaceAll('_', ' ')}</Pill><div>{c.summary}</div>
        {c.employee_response ? <div className="small" style={{ marginTop: 4 }}><strong>Your response:</strong> {c.employee_response}</div> : <form action={respond} style={{ marginTop: 6 }}><input type="hidden" name="id" value={c.id} /><textarea name="text" rows={2} maxLength={2000} placeholder="Add your response (optional)" /><div style={{ marginTop: 6 }}><button className="alt sm">Send response</button></div></form>}</div>))}
      {pl.outcome_note && <p style={{ marginTop: 10 }}><strong>Outcome:</strong> {pl.outcome_note}</p>}</div>))}
    <div className="grid g3">
      <div className="card" style={{ textAlign: 'center' }}><h2>Active points</h2>
        <Ring value={total} max={3} size={150} color={col} big={<CountUp to={total} decimals={1} />} small="of 3 max" />
        <div style={{ marginTop: 8 }}><StandPill s={stand} /></div></div>
      <div className="card"><h2>Path back to good standing</h2>
        <p style={{ marginTop: 0 }}>Under 2.0 points: <strong>{when(below(2))}</strong></p>
        <p>Under 1.0 points (green): <strong>{when(below(1))}</strong></p>
        <p className="small muted">Assumes no new attendance incidents. A new incident adds points and can move these dates out. Points expire 6 months after each incident under current policy.</p></div>
      <div className="card"><h2>Probation</h2>{p ? <>
        <div style={{ textAlign: 'center' }}><Ring value={probLeft} max={probTotal} size={130} color="var(--violet)" big={<CountUp to={probLeft} />} small="days left" /></div>
        <p className="small muted" style={{ marginBottom: 0 }}>{fmtDate(p.start_date)} to {fmtDate(p.end_date)}</p></> : <p className="muted">You are not on probation.</p>}</div>
    </div>
    <div className="card"><h2>Points timeline</h2>{active.length === 0 ? <p className="muted">No active points.</p> :
      <table><thead><tr><th>Incident</th><th>Code</th><th>Points</th><th>Rolls off</th><th>Days to go</th></tr></thead><tbody>
        {active.map((i: any) => { const d = daysBetween(today, i.points_expire_on); return (<tr key={i.id}><td>{fmtDate(i.incident_date)}</td><td>{i.code}</td><td>{i.points.toFixed(1)}</td><td>{fmtDate(i.points_expire_on)}</td>
          <td style={{ minWidth: 140 }}><ProgressBar frac={1 - d / 183} color="var(--green)" /><span className="small muted">{d} days</span></td></tr>); })}</tbody></table>}</div>
    <div className="card"><h2>Notices on file</h2>{(dis ?? []).length === 0 ? <p className="muted">No notices.</p> :
      <table><tbody>{(dis ?? []).map((d: any) => (<tr key={d.id}><td className="small">{d.ref_no}</td><td>{fmtDate(d.action_date)}</td><td>{d.summary}</td>
        <td>{d.acknowledged_at ? <Pill c="green">acknowledged</Pill> : <a className="btn sm" href="/me/discipline">Acknowledge</a>}</td></tr>))}</tbody></table>}
      <p className="small muted">You can <a href="/me/appeals">file an appeal</a> on any entry you believe is wrong.</p></div>
  </>);
}
