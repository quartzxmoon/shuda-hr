import { requireAdmin } from '@/lib/auth';
import { Msg, go } from '@/components/ui';
import { fmtDate, str } from '@/lib/util';

export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireAdmin(); const q = await searchParams;
  const [{ data: p }, { data: codes }, { data: hol }] = await Promise.all([
    s.from('policy_settings').select('*').eq('id', 1).single(), s.from('action_codes').select('*').order('sort'), s.from('holidays').select('*').order('day')]);

  const { data: em } = await s.rpc('email_status');
  async function saveEmail(fd: FormData) { 'use server'; const { s, user } = await requireAdmin();
    const { error } = await s.from('policy_settings').update({ email_enabled: fd.get('en') === 'on', email_admin_alerts: fd.get('aa') === 'on', email_from: str(fd, 'from'),
      email_reply_to: str(fd, 'reply') || null, app_url: str(fd, 'url').replace(/\/+$/, ''), updated_at: new Date().toISOString(), updated_by: user.id }).eq('id', 1);
    if (error) go('/admin/settings', 'e', error.message); go('/admin/settings', 'm', 'Email settings saved.'); }
  async function sendTest() { 'use server'; const { s } = await requireAdmin(); const { data, error } = await s.rpc('email_send_test');
    if (error) go('/admin/settings', 'e', error.message); go('/admin/settings', 'm', String(data)); }
  async function retryFailed() { 'use server'; const { s } = await requireAdmin(); const { data, error } = await s.rpc('email_retry_failed');
    if (error) go('/admin/settings', 'e', error.message); go('/admin/settings', 'm', `${data ?? 0} failed email(s) put back in the queue.`); }
  async function savePolicy(fd: FormData) { 'use server'; const { s, user } = await requireAdmin();
    const { error } = await s.from('policy_settings').update({
      company_name: str(fd, 'company_name'), points_expire_months: Number(str(fd, 'exp')), yellow_min: Number(str(fd, 'yellow')), red_min: Number(str(fd, 'red')),
      probation_trigger_points: Number(str(fd, 'ptrig')), probation_months: Number(str(fd, 'pmonths')), note_deadline_working_days: Number(str(fd, 'noteDays')),
      standard_day_hours: Number(str(fd, 'dayHrs')), updated_at: new Date().toISOString(), updated_by: user.id }).eq('id', 1);
    if (error) go('/admin/settings', 'e', error.message);
    go('/admin/settings', 'm', 'Policy saved. Existing points keep the expiry date they were assigned; new entries use the new settings.'); }
  async function saveSched(fd: FormData) { 'use server'; const { s, user } = await requireAdmin(); const n = (k: string) => Number(str(fd, k));
    const { error } = await s.from('policy_settings').update({
      weekly_target_hours: n('wt'), ot_threshold_hours: n('ot'), daily_high_hours: n('dh'), weekly_high_hours: n('wh'), min_rest_hours: n('rest'), max_consecutive_days: n('cons'), max_daily_hours: n('md'),
      default_shift_start: str(fd, 'dss'), default_break_minutes: n('dbm'), sat_max_reps: n('sr'), sat_max_leads: n('sl'), sat_max_managers: n('sm'),
      makeup_alert_lead_days: n('mal'), makeup_notice_days: n('mnd'), makeup_default_option: str(fd, 'mdo'), makeup_extend_hours: n('mxh'),
      salaried_ot_pay_enabled: fd.get('sotp') === 'on', signature_gate_enabled: fd.get('sgate') === 'on', ot_multiplier: n('otm'), updated_at: new Date().toISOString(), updated_by: user.id }).eq('id', 1);
    if (error) go('/admin/settings', 'e', error.message); go('/admin/settings', 'm', 'Scheduling and labor policy saved.'); }
  async function saveCode(fd: FormData) { 'use server'; const { s } = await requireAdmin();
    const { error } = await s.from('action_codes').update({ label: str(fd, 'label'), default_points: Number(str(fd, 'pts')), active: fd.get('active') === 'on' }).eq('code', str(fd, 'code'));
    if (error) go('/admin/settings', 'e', error.message); go('/admin/settings', 'm', 'Code saved.'); }
  async function addHol(fd: FormData) { 'use server'; const { s } = await requireAdmin();
    const { error } = await s.from('holidays').insert({ day: str(fd, 'day'), name: str(fd, 'name') });
    if (error) go('/admin/settings', 'e', error.message); go('/admin/settings', 'm', 'Holiday added. Note deadlines skip it.'); }
  async function delHol(fd: FormData) { 'use server'; const { s } = await requireAdmin(); await s.from('holidays').delete().eq('day', str(fd, 'day')); go('/admin/settings', 'm', 'Holiday removed.'); }

  return (<><h1>Settings and policy</h1><p className="sub">The attendance policy is stored as data. Have your written handbook match these values (verification required).</p><Msg q={q} />
    <div className="card"><h2>Attendance policy</h2><form action={savePolicy}>
      <div className="row"><div><label>Company name</label><input name="company_name" defaultValue={p.company_name} /></div>
        <div><label>Points expire after (months)</label><input name="exp" type="number" min={1} max={36} defaultValue={p.points_expire_months} /></div>
        <div><label>Yellow starts at (points)</label><input name="yellow" type="number" step="0.5" defaultValue={p.yellow_min} /></div>
        <div><label>Red starts at (points)</label><input name="red" type="number" step="0.5" defaultValue={p.red_min} /></div></div>
      <div className="row"><div><label>Probation triggers at (points)</label><input name="ptrig" type="number" step="0.5" defaultValue={p.probation_trigger_points} /></div>
        <div><label>Probation length (months)</label><input name="pmonths" type="number" min={1} max={24} defaultValue={p.probation_months} /></div>
        <div><label>Absence note due within (working days)</label><input name="noteDays" type="number" min={1} max={30} defaultValue={p.note_deadline_working_days} /></div>
        <div><label>Standard day (hours)</label><input name="dayHrs" type="number" step="0.25" defaultValue={p.standard_day_hours} /></div></div>
      <p className="small muted">Green is below the yellow value. Seeded defaults: tardy / early out 0.5, unexcused absence 1, no call/no show 2, expiry 6 months, probation at 2 points for 6 months, note due in 3 working days. Dates use Eastern time. Some states restrict or regulate point systems for protected leave and sick time: verification required.</p>
      <button>Save policy</button></form></div>
    <div className="card"><h2>Scheduling, make-up and labor policy</h2><form action={saveSched}>
      <div className="row"><div><label>Weekly target hours</label><input name="wt" type="number" step="0.5" defaultValue={p.weekly_target_hours} /></div><div><label>Overtime threshold (hrs/week)</label><input name="ot" type="number" step="0.5" defaultValue={p.ot_threshold_hours} /></div>
        <div><label>Long day flag (hrs)</label><input name="dh" type="number" step="0.5" defaultValue={p.daily_high_hours} /></div><div><label>Excessive week flag (hrs)</label><input name="wh" type="number" step="0.5" defaultValue={p.weekly_high_hours} /></div></div>
      <div className="row"><div><label>Minimum rest between shifts (hrs)</label><input name="rest" type="number" step="0.5" defaultValue={p.min_rest_hours} /></div><div><label>Max days in a row</label><input name="cons" type="number" defaultValue={p.max_consecutive_days} /></div>
        <div><label>Max scheduled hours per day</label><input name="md" type="number" step="0.5" defaultValue={p.max_daily_hours} /></div><div><label>Default shift start</label><input name="dss" type="time" defaultValue={p.default_shift_start?.slice(0, 5)} /></div><div><label>Default break (min)</label><input name="dbm" type="number" defaultValue={p.default_break_minutes} /></div></div>
      <div className="row"><div><label>Saturday cap: reps</label><input name="sr" type="number" min={0} defaultValue={p.sat_max_reps} /></div><div><label>Saturday cap: supervisor / team lead</label><input name="sl" type="number" min={0} defaultValue={p.sat_max_leads} /></div><div><label>Saturday cap: managers</label><input name="sm" type="number" min={0} defaultValue={p.sat_max_managers} /></div></div>
      <div className="row"><div><label>Make-up alert lead time (days)</label><input name="mal" type="number" defaultValue={p.makeup_alert_lead_days} /></div><div><label>Auto-fill notice (days before make-up window)</label><input name="mnd" type="number" min={0} max={30} defaultValue={p.makeup_notice_days} /></div>
        <div><label>Default make-up method</label><select name="mdo" defaultValue={p.makeup_default_option}><option value="extend">Extend other days</option><option value="spread">Spread over two weeks</option><option value="saturday">Saturday</option></select></div><div><label>Extend: max extra hrs per day</label><input name="mxh" type="number" step="0.5" defaultValue={p.makeup_extend_hours} /></div></div>
      <div className="row"><div><label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" name="sotp" defaultChecked={p.salaried_ot_pay_enabled} /> Allow overtime pay for salaried employees marked eligible</label></div><div><label>Overtime multiplier</label><input name="otm" type="number" step="0.05" min={1} defaultValue={p.ot_multiplier} /></div></div>
      <div className="row"><div><label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" name="sgate" defaultChecked={p.signature_gate_enabled} style={{ width: 'auto' }} /> Signature gate: send employees to a pending document before other pages (notices, appeals, documents and attendance notes stay open)</label></div></div>
      <p className="small muted">These are your internal rules, not legal limits. Check overtime, rest and notice rules for your situation (verification required).</p><button>Save scheduling policy</button></form></div>
    <div className="card"><h2>Email notifications</h2>
      {!em ? <p className="small muted">Email is not set up in the database yet. Run the pending SQL script (see docs/EMAIL-SETUP.md), then reload this page.</p> : <>
      <div className="row"><div><span className={'pill ' + (em.key_present ? 'green' : 'yellow')}>{em.key_present ? 'API key stored' : 'No API key yet'}</span></div><div><span className={'pill ' + (em.enabled ? 'green' : 'gray')}>{em.enabled ? 'Sending is ON' : 'Sending is OFF'}</span></div>
        <div className="small muted">queued {em.queued} / sent (24h) {em.sent_24h} / failed {em.failed} / skipped (24h) {em.skipped_24h}</div></div>
      <form action={saveEmail}><div className="row"><div style={{ flex: 2 }}><label>From address (must be on a domain verified in Resend)</label><input name="from" defaultValue={p.email_from} /></div><div style={{ flex: 2 }}><label>Reply-to (optional)</label><input name="reply" type="email" defaultValue={p.email_reply_to ?? ''} /></div>
        <div style={{ flex: 2 }}><label>App address used in email links</label><input name="url" defaultValue={p.app_url} /></div></div>
      <div className="row"><div><label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" name="en" defaultChecked={p.email_enabled} style={{ width: 'auto' }} /> Send email notifications</label></div>
        <div><label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" name="aa" defaultChecked={p.email_admin_alerts} style={{ width: 'auto' }} /> Also email management alerts (contain employee names)</label></div></div>
      <p className="small muted">Emails about discipline, probation, plans, signatures, appeals, documents and forms never include details: employees only see that a notice is waiting and must sign in. The Resend API key lives in the database vault and is never shown here.</p>
      <button>Save email settings</button></form>
      <div className="row" style={{ marginTop: 10 }}><form action={sendTest}><button className="alt sm">Send a test email to me</button></form><form action={retryFailed}><button className="alt sm">Retry failed emails</button></form></div>
      {(em.recent_problems ?? []).length > 0 && <table style={{ marginTop: 10 }}><thead><tr><th>When</th><th>Kind</th><th>To</th><th>Status</th><th>Problem</th></tr></thead><tbody>{em.recent_problems.map((x: any, i: number) => (<tr key={i}><td>{fmtDate(x.created_at)}</td><td>{x.kind}</td><td>{x.to_email}</td><td>{x.status}</td><td className="small">{x.last_error}</td></tr>))}</tbody></table>}</>}</div>
    <div className="card"><h2>Action codes</h2><table><thead><tr><th>Code</th><th>Label</th><th>Points</th><th>Active</th><th></th></tr></thead><tbody>
      {(codes ?? []).map((c: any) => (<tr key={c.code}><td><strong>{c.code}</strong><div className="small muted">{c.kind}</div></td>
        <td colSpan={4}><form action={saveCode} className="row"><input type="hidden" name="code" value={c.code} /><div style={{ flex: 3 }}><input name="label" defaultValue={c.label} /></div>
          <div><input name="pts" type="number" step="0.5" min={0} defaultValue={c.default_points} disabled={c.kind !== 'attendance'} />{c.kind !== 'attendance' && <input type="hidden" name="pts" value={c.default_points} />}</div>
          <div><label style={{ margin: 0 }}><input type="checkbox" name="active" defaultChecked={c.active} style={{ width: 'auto' }} /> active</label></div><div><button className="alt sm">Save</button></div></form></td></tr>))}</tbody></table></div>
    <div className="card"><h2>Company holidays</h2><p className="small muted">Holidays are skipped when counting working days for the absence-note deadline. None are preloaded: add the days your business observes.</p>
      <table><tbody>{(hol ?? []).map((h: any) => (<tr key={h.day}><td>{fmtDate(h.day)}</td><td>{h.name}</td><td><form action={delHol}><input type="hidden" name="day" value={h.day} /><button className="alt sm">Remove</button></form></td></tr>))}</tbody></table>
      <form action={addHol}><div className="row"><div><label>Date</label><input type="date" name="day" required /></div><div><label>Name</label><input name="name" required /></div><div><button className="alt">Add holiday</button></div></div></form></div></>);
}
