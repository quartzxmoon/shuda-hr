import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth';
import { Msg, Pill, go } from '@/components/ui';
import { Donut } from '@/components/viz';
import { daysBetween, dowLabel, fmtDate, hm, str, todayET } from '@/lib/util';

const TONE: Record<string, string> = { open: 'blue', employee_proposed: 'violet', planned: 'green', needs_attention: 'red', waived: 'gray', cancelled: 'gray' };
const LABEL: Record<string, string> = { open: 'Open', employee_proposed: 'Employee chose', planned: 'Planned', needs_attention: 'Needs attention', waived: 'Waived', cancelled: 'Cancelled' };

export default async function Makeups({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireAdmin(); const q = await searchParams; const today = todayET();
  const [{ data: obs }, { data: emps }] = await Promise.all([
    s.from('makeup_obligations').select('*').order('closure_date', { ascending: false }).limit(120),
    s.from('employees').select('id,first_name,last_name'),
  ]);
  const O = obs ?? [];
  const nm = (id: string) => { const e: any = (emps ?? []).find((x: any) => x.id === id); return e ? `${e.first_name} ${e.last_name}` : '-'; };
  const act = O.filter((o: any) => ['needs_attention', 'employee_proposed', 'open'].includes(o.status)).sort((a: any, b: any) => a.autofill_on.localeCompare(b.autofill_on)).slice(0, 25);
  const opts: Record<string, any[]> = {};
  await Promise.all(act.map(async (o: any) => { const { data } = await s.rpc('makeup_options', { p_ob: o.id, p_ignore_notice: false }); opts[o.id] = (data as any[]) ?? []; }));
  const cnt = (st: string) => O.filter((o: any) => o.status === st).length;

  async function plan(fd: FormData) { 'use server'; const { s } = await requireAdmin();
    const { error } = await s.rpc('plan_makeup', { p_ob: str(fd, 'id'), p_key: str(fd, 'key'), p_ignore_notice: fd.get('ign') === 'on' });
    revalidatePath('/admin/makeups'); if (error) go('/admin/makeups', 'e', error.message); go('/admin/makeups', 'm', 'Make-up planned. The employee was notified and the shifts are published.'); }
  async function waive(fd: FormData) { 'use server'; const { s } = await requireAdmin();
    const { error } = await s.rpc('waive_makeup', { p_ob: str(fd, 'id'), p_note: str(fd, 'note') });
    revalidatePath('/admin/makeups'); if (error) go('/admin/makeups', 'e', error.message); go('/admin/makeups', 'm', 'Make-up waived and recorded.'); }

  return (<>
    <h1>Make-up hours</h1><p className="sub">Hours owed after company closures. The system suggests options and alerts you; if nothing is decided it assigns the make-up automatically {`(`}employee choice first, then the policy default{`)`} no later than the auto-fill date.</p><Msg q={q} />
    <div className="grid g2"><div className="card"><h2>Status</h2><Donut data={[
      { label: 'Needs attention', value: cnt('needs_attention'), color: 'var(--red)' }, { label: 'Employee chose', value: cnt('employee_proposed'), color: 'var(--violet)' },
      { label: 'Open', value: cnt('open'), color: 'var(--chart1)' }, { label: 'Planned', value: cnt('planned'), color: 'var(--green)' }, { label: 'Waived / cancelled', value: cnt('waived') + cnt('cancelled'), color: 'var(--slate)' }]} /></div>
      <div className="card"><h2>How auto-fill works</h2><p className="small">1. The calendar creates one make-up item per eligible employee when a closure is within the alert window.<br />2. You and the employee are notified. The employee can pick an option on their schedule page.<br />3. On the auto-fill date (the notice period before the window opens) the system applies the employee's choice, otherwise the policy default, otherwise any valid option. The Saturday cap and daily-hour limit are always enforced.<br />4. If nothing is valid it flags it here for you.</p>
        <p className="small muted">Have a written policy in your handbook that discloses automatic make-up assignment (verification required before relying on it).</p></div></div>

    <h2 style={{ marginTop: 18 }}>Needs a decision</h2>
    {act.length === 0 && <div className="card"><p className="muted">Nothing waiting. New items appear automatically as closures approach.</p></div>}
    {act.map((o: any) => { const left = daysBetween(today, o.autofill_on); return (
      <div className="card" key={o.id}><div className="row"><div style={{ flex: 3 }}><strong>{nm(o.employee_id)}</strong> - {o.closure_name} on {fmtDate(o.closure_date)} <span className="small muted">({o.ref_no})</span>
        <div className="small muted">{o.hours_owed}h owed, window {fmtDate(o.window_start)} to {fmtDate(o.window_end)}. {left > 0 ? `Auto-fills in ${left} day${left === 1 ? '' : 's'} (${fmtDate(o.autofill_on)}).` : 'Auto-fill date reached.'}{o.proposed_option ? ` Employee chose: ${o.proposed_option}.` : ''}</div>{o.admin_note && <div className="small" style={{ color: 'var(--red)' }}>{o.admin_note}</div>}</div>
        <Pill c={TONE[o.status]}>{LABEL[o.status]}</Pill></div>
        <details style={{ marginTop: 8 }}><summary style={{ cursor: 'pointer', fontWeight: 700 }}>Options and actions</summary>
          {(opts[o.id] ?? []).map((p: any) => (<form action={plan} key={p.key} className="row" style={{ borderTop: '1px solid var(--line)', padding: '8px 0', alignItems: 'center' }}>
            <input type="hidden" name="id" value={o.id} /><input type="hidden" name="key" value={p.key} />
            <div style={{ flex: 3 }}><strong>{p.label}</strong><div className="small muted">{p.valid ? (p.segments ?? []).map((g: any) => `${dowLabel(g.date)} ${hm(g.start)}-${hm(g.end)}`).join('; ') : <span style={{ color: 'var(--red)' }}>Not available: {p.reason}</span>}</div></div>
            <div><label className="small"><input type="checkbox" name="ign" /> override notice</label></div><button className="sm" disabled={!p.valid}>Apply</button></form>))}
          <form action={waive} className="row" style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}><input type="hidden" name="id" value={o.id} /><div style={{ flex: 3 }}><label>Waive instead (reason is recorded)</label><input name="note" required /></div><button className="alt sm">Waive</button></form></details></div>); })}

    <div className="card" style={{ marginTop: 16 }}><h2>History</h2><table><thead><tr><th>Ref</th><th>Employee</th><th>Closure</th><th>Hours</th><th>Status</th><th>How</th></tr></thead><tbody>
      {O.filter((o: any) => !act.includes(o)).slice(0, 60).map((o: any) => (<tr key={o.id}><td className="small">{o.ref_no}</td><td>{nm(o.employee_id)}</td><td>{o.closure_name}<div className="small muted">{fmtDate(o.closure_date)}</div></td><td>{o.hours_owed}</td><td><Pill c={TONE[o.status]}>{LABEL[o.status]}</Pill></td><td className="small">{o.planned_by ? String(o.planned_by).replace(/_/g, ' ') : ''} {o.planned_option ?? ''}</td></tr>))}
      {O.length === 0 && <tr><td colSpan={6} className="muted">No make-up items yet.</td></tr>}</tbody></table></div>
  </>);
}
