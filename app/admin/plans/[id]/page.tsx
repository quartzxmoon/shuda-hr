import { requireAdmin } from '@/lib/auth';
import { Msg, Pill, go } from '@/components/ui';
import { fmtDate, fmtTime, str } from '@/lib/util';
import { notFound } from 'next/navigation';

export default async function Plan({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const { s } = await requireAdmin(); const q = await searchParams;
  const { data: p } = await s.from('performance_plans').select('*').eq('id', id).maybeSingle();
  if (!p) notFound();
  const [{ data: goals }, { data: checks }, { data: e }] = await Promise.all([
    s.from('plan_goals').select('*').eq('plan_id', id).order('position'),
    s.from('plan_checkins').select('*').eq('plan_id', id).order('checkin_date', { ascending: false }),
    s.from('employees').select('first_name,last_name,emp_no').eq('id', p.employee_id).single()]);
  const open = ['draft', 'active', 'extended'].includes(p.status);
  const here = `/admin/plans/${id}`;

  async function saveHead(fd: FormData) { 'use server'; const { s } = await requireAdmin();
    const { error } = await s.from('performance_plans').update({ title: str(fd, 'title'), reason: str(fd, 'reason'), start_date: str(fd, 'start'), end_date: str(fd, 'end'), updated_at: new Date().toISOString() }).eq('id', id);
    if (error) go(here, 'e', error.message); go(here, 'm', 'Saved.'); }
  async function addGoal(fd: FormData) { 'use server'; const { s } = await requireAdmin();
    const { count } = await s.from('plan_goals').select('id', { count: 'exact', head: true }).eq('plan_id', id);
    const { error } = await s.from('plan_goals').insert({ plan_id: id, position: (count ?? 0) + 1, goal: str(fd, 'goal'), measure: str(fd, 'measure') || null, due_date: str(fd, 'due') || null });
    if (error) go(here, 'e', error.message); go(here, 'm', 'Goal added.'); }
  async function setGoal(fd: FormData) { 'use server'; const { s } = await requireAdmin();
    const { error } = await s.from('plan_goals').update({ status: str(fd, 'status') }).eq('id', str(fd, 'gid')).eq('plan_id', id);
    if (error) go(here, 'e', error.message); go(here, 'm', 'Goal updated.'); }
  async function delGoal(fd: FormData) { 'use server'; const { s } = await requireAdmin();
    const { error } = await s.from('plan_goals').delete().eq('id', str(fd, 'gid')).eq('plan_id', id);
    if (error) go(here, 'e', error.message); go(here, 'm', 'Goal removed.'); }
  async function addCheck(fd: FormData) { 'use server'; const { s, user } = await requireAdmin();
    const { error } = await s.from('plan_checkins').insert({ plan_id: id, progress: str(fd, 'progress'), summary: str(fd, 'summary'), created_by: user.id });
    if (error) go(here, 'e', error.message); go(here, 'm', 'Check-in recorded. The employee was notified and can respond.'); }
  async function activate() { 'use server'; const { s } = await requireAdmin();
    const { error } = await s.rpc('activate_plan', { p_id: id }); if (error) go(here, 'e', error.message);
    go(here, 'm', 'Plan activated and the employee was notified.'); }
  async function close(fd: FormData) { 'use server'; const { s } = await requireAdmin();
    const { error } = await s.rpc('close_plan', { p_id: id, p_outcome: str(fd, 'outcome'), p_note: str(fd, 'note'), p_new_end: str(fd, 'newend') || null });
    if (error) go(here, 'e', error.message); go(here, 'm', 'Plan updated.'); }

  return (<><p className="small"><a href="/admin/plans">Back to plans</a></p>
    <h1>{p.ref_no}: {p.title}</h1><p className="sub">{e!.first_name} {e!.last_name} ({e!.emp_no}) / <Pill c={p.status === 'draft' ? 'yellow' : p.status.startsWith('completed') ? 'green' : 'blue'}>{p.status.replaceAll('_', ' ')}</Pill>
      {p.acknowledged_at && <> / acknowledged {fmtTime(p.acknowledged_at)}</>}</p><Msg q={q} />
    {p.status === 'draft' && <div className="msg warn">Draft: the employee cannot see this yet. Review the goals, then activate.</div>}
    <div className="card"><h2>Plan</h2><form action={saveHead}><div className="row"><div style={{ flex: 3 }}><label>Title</label><input name="title" defaultValue={p.title} disabled={!open} /></div>
      <div><label>Start</label><input name="start" type="date" defaultValue={p.start_date} disabled={!open} /></div><div><label>End</label><input name="end" type="date" defaultValue={p.end_date} disabled={!open} /></div></div>
      <label>Reason</label><textarea name="reason" rows={3} defaultValue={p.reason} disabled={!open} />{open && <div style={{ marginTop: 8 }}><button className="alt">Save</button></div>}</form></div>
    <div className="card"><h2>Goals</h2><table><tbody>{(goals ?? []).map((g: any) => (<tr key={g.id}><td>{g.position}</td><td>{g.goal}<div className="small muted">{g.measure ?? ''}{g.due_date ? ` / due ${fmtDate(g.due_date)}` : ''}</div></td>
      <td><form action={setGoal} className="row"><input type="hidden" name="gid" value={g.id} /><select name="status" defaultValue={g.status}><option value="open">Open</option><option value="met">Met</option><option value="not_met">Not met</option></select><button className="alt sm">Set</button></form></td>
      <td>{p.status === 'draft' && <form action={delGoal}><input type="hidden" name="gid" value={g.id} /><button className="alt sm">Remove</button></form>}</td></tr>))}
      {(goals ?? []).length === 0 && <tr><td className="muted">No goals yet.</td></tr>}</tbody></table>
      {open && <form action={addGoal} style={{ marginTop: 10 }}><div className="row"><div style={{ flex: 3 }}><label>New goal</label><input name="goal" required /></div><div style={{ flex: 2 }}><label>How it is measured</label><input name="measure" /></div><div><label>Due</label><input name="due" type="date" /></div></div><div style={{ marginTop: 8 }}><button className="alt">Add goal</button></div></form>}</div>
    {p.status === 'draft' && <div className="card"><h2>Activate</h2><p className="small muted">The employee is notified (the email contains no details) and asked to acknowledge receipt.</p><form action={activate}><button>Activate plan</button></form></div>}
    {['active', 'extended'].includes(p.status) && <div className="card"><h2>Check-ins</h2>
      <form action={addCheck}><div className="row"><div><label>Progress</label><select name="progress"><option value="on_track">On track</option><option value="at_risk">At risk</option><option value="off_track">Off track</option></select></div><div style={{ flex: 4 }}><label>Summary (factual, specific)</label><textarea name="summary" rows={2} required /></div></div><div style={{ marginTop: 8 }}><button>Record check-in</button></div></form></div>}
    {(checks ?? []).length > 0 && <div className="card"><h2>Check-in history</h2>{(checks ?? []).map((c: any) => (<div key={c.id} style={{ marginBottom: 12 }}><strong>{fmtDate(c.checkin_date)}</strong> <Pill c={c.progress === 'on_track' ? 'green' : c.progress === 'at_risk' ? 'yellow' : 'red'}>{c.progress.replaceAll('_', ' ')}</Pill><div>{c.summary}</div>
      {c.employee_response ? <div className="small" style={{ marginTop: 4 }}><strong>Employee response ({fmtTime(c.responded_at)}):</strong> {c.employee_response}</div> : <div className="small muted">No response yet.</div>}</div>))}</div>}
    {open && <div className="card"><h2>{p.status === 'draft' ? 'Cancel draft' : 'Close or extend'}</h2><form action={close}><div className="row"><div><label>Outcome</label><select name="outcome">{p.status !== 'draft' && <><option value="met">Goals met</option><option value="not_met">Goals not met</option><option value="extended">Extend</option></>}<option value="cancelled">Cancel</option></select></div>
      <div><label>New end date (if extending)</label><input name="newend" type="date" /></div></div><label>Outcome note (required, factual)</label><textarea name="note" rows={3} required />
      <div style={{ marginTop: 8 }}><button className="alt">Save outcome</button></div></form></div>}
    {p.outcome_note && !open && <div className="card"><h2>Outcome</h2><p>{p.outcome_note}</p></div>}</>);
}
