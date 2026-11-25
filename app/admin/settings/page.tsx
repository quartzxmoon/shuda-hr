import { requireAdmin } from '@/lib/auth';
import { Msg, go } from '@/components/ui';
import { fmtDate, str } from '@/lib/util';

export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireAdmin(); const q = await searchParams;
  const [{ data: p }, { data: codes }, { data: hol }] = await Promise.all([
    s.from('policy_settings').select('*').eq('id', 1).single(), s.from('action_codes').select('*').order('sort'), s.from('holidays').select('*').order('day')]);

  async function savePolicy(fd: FormData) { 'use server'; const { s, user } = await requireAdmin();
    const { error } = await s.from('policy_settings').update({
      company_name: str(fd, 'company_name'), points_expire_months: Number(str(fd, 'exp')), yellow_min: Number(str(fd, 'yellow')), red_min: Number(str(fd, 'red')),
      probation_trigger_points: Number(str(fd, 'ptrig')), probation_months: Number(str(fd, 'pmonths')), note_deadline_working_days: Number(str(fd, 'noteDays')),
      standard_day_hours: Number(str(fd, 'dayHrs')), updated_at: new Date().toISOString(), updated_by: user.id }).eq('id', 1);
    if (error) go('/admin/settings', 'e', error.message);
    go('/admin/settings', 'm', 'Policy saved. Existing points keep the expiry date they were assigned; new entries use the new settings.'); }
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
    <div className="card"><h2>Action codes</h2><table><thead><tr><th>Code</th><th>Label</th><th>Points</th><th>Active</th><th></th></tr></thead><tbody>
      {(codes ?? []).map((c: any) => (<tr key={c.code}><td><strong>{c.code}</strong><div className="small muted">{c.kind}</div></td>
        <td colSpan={4}><form action={saveCode} className="row"><input type="hidden" name="code" value={c.code} /><div style={{ flex: 3 }}><input name="label" defaultValue={c.label} /></div>
          <div><input name="pts" type="number" step="0.5" min={0} defaultValue={c.default_points} disabled={c.kind !== 'attendance'} />{c.kind !== 'attendance' && <input type="hidden" name="pts" value={c.default_points} />}</div>
          <div><label style={{ margin: 0 }}><input type="checkbox" name="active" defaultChecked={c.active} style={{ width: 'auto' }} /> active</label></div><div><button className="alt sm">Save</button></div></form></td></tr>))}</tbody></table></div>
    <div className="card"><h2>Company holidays</h2><p className="small muted">Holidays are skipped when counting working days for the absence-note deadline. None are preloaded: add the days your business observes.</p>
      <table><tbody>{(hol ?? []).map((h: any) => (<tr key={h.day}><td>{fmtDate(h.day)}</td><td>{h.name}</td><td><form action={delHol}><input type="hidden" name="day" value={h.day} /><button className="alt sm">Remove</button></form></td></tr>))}</tbody></table>
      <form action={addHol}><div className="row"><div><label>Date</label><input type="date" name="day" required /></div><div><label>Name</label><input name="name" required /></div><div><button className="alt">Add holiday</button></div></div></form></div></>);
}
