import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth';
import { Msg, Pill, go } from '@/components/ui';
import { WEEKDAYS, addDays, dowLabel, fmtDate, hm, str, todayET } from '@/lib/util';

export default async function CompanyCalendar({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireAdmin(); const q = await searchParams;
  const today = todayET();
  const [{ data: rules }, { data: days }] = await Promise.all([
    s.from('closure_rules').select('*').order('created_at', { ascending: false }),
    s.from('calendar_days').select('*').gte('day', today).lte('day', addDays(today, 200)).order('day'),
  ]);

  async function insert(row: Record<string, any>) {
    const { s, user } = await requireAdmin();
    const { error } = await s.from('closure_rules').insert({ ...row, created_by: user.id });
    if (error) go('/admin/calendar', 'e', error.message);
    revalidatePath('/admin/calendar'); go('/admin/calendar', 'm', 'Saved. The calendar and make-up items were rebuilt.');
  }
  async function preset(fd: FormData) {
    'use server';
    const k = str(fd, 'preset'); const anchor = str(fd, 'anchor') || null;
    if (k === 'mhf') {
      if (!anchor) go('/admin/calendar', 'e', 'Pick the first Friday off (the anchor date).');
      return insert({ name: 'Mental Health Friday', category: 'company_day', rule_type: 'cadence', weekday: 5, every_n_weeks: 2, anchor_date: anchor, open_hours: 0, makeup_required: true, applies_to: 'all', notes: 'Every other Friday closed. Employees make up the hours.' });
    }
    if (k === 'xmaseve') return insert({ name: 'Christmas Eve (half day)', category: 'holiday', rule_type: 'annual', month: 12, day: 24, open_hours: 4, open_start: '09:00', makeup_required: false, applies_to: 'all' });
    if (k === 'nyeve') return insert({ name: "New Year's Eve (half day)", category: 'holiday', rule_type: 'annual', month: 12, day: 31, open_hours: 4, open_start: '09:00', makeup_required: false, applies_to: 'all' });
    if (k === 'goodfri') return insert({ name: 'Good Friday', category: 'holiday', rule_type: 'easter_offset', easter_offset: -2, open_hours: 0, makeup_required: false, applies_to: 'all' });
    if (k === 'easter') return insert({ name: 'Easter Sunday', category: 'holiday', rule_type: 'easter_offset', easter_offset: 0, open_hours: 0, makeup_required: false, applies_to: 'all' });
    go('/admin/calendar', 'e', 'Unknown preset.');
  }
  async function custom(fd: FormData) {
    'use server';
    const t = str(fd, 'rule_type'); const n = (k: string) => (str(fd, k) === '' ? null : Number(str(fd, k))); const d = (k: string) => str(fd, k) || null;
    return insert({
      name: str(fd, 'name'), category: str(fd, 'category'), rule_type: t,
      one_date: t === 'one_time' ? d('one_date') : null, month: t === 'annual' ? n('month') : null, day: t === 'annual' ? n('day') : null,
      weekday: t === 'cadence' ? n('weekday') : null, every_n_weeks: t === 'cadence' ? n('every') : null, anchor_date: t === 'cadence' ? d('anchor') : null,
      easter_offset: t === 'easter_offset' ? n('eo') : null, valid_from: d('valid_from'), valid_to: d('valid_to'),
      open_hours: Number(str(fd, 'open_hours') || 0), open_start: Number(str(fd, 'open_hours') || 0) > 0 ? d('open_start') ?? '09:00' : null,
      makeup_required: fd.get('makeup') === 'on', applies_to: str(fd, 'applies_to'), notes: d('notes'),
    });
  }
  async function toggle(fd: FormData) { 'use server'; const { s } = await requireAdmin(); const { error } = await s.from('closure_rules').update({ active: str(fd, 'to') === '1' }).eq('id', str(fd, 'id')); if (error) go('/admin/calendar', 'e', error.message); go('/admin/calendar', 'm', 'Updated.'); }
  async function remove(fd: FormData) { 'use server'; const { s } = await requireAdmin(); const { error } = await s.from('closure_rules').delete().eq('id', str(fd, 'id')); if (error) go('/admin/calendar', 'e', error.message); go('/admin/calendar', 'm', 'Rule deleted. Open make-up items for it were cancelled or removed.'); }

  const describe = (r: any) => r.rule_type === 'cadence' ? `Every ${r.every_n_weeks === 1 ? '' : r.every_n_weeks + ' weeks on '}${WEEKDAYS[r.weekday - 1]}, starting ${fmtDate(r.anchor_date)}`
    : r.rule_type === 'annual' ? `Every year on ${r.month}/${r.day}` : r.rule_type === 'one_time' ? `One time: ${fmtDate(r.one_date)}` : `Easter ${r.easter_offset === 0 ? 'Sunday' : (r.easter_offset > 0 ? '+' : '') + r.easter_offset + ' days'}`;

  return (<>
    <h1>Company calendar</h1><p className="sub">Closures, half days and recurring days off. Employees only see the resulting days on their schedule. Changes rebuild the calendar and create or cancel make-up items automatically.</p><Msg q={q} />
    <div className="grid g2">
      <div className="card"><h2>Quick add</h2>
        <form action={preset} className="row"><input type="hidden" name="preset" value="mhf" />
          <div style={{ flex: 2 }}><label>Mental Health Friday (every other Friday off, hours made up)</label><input type="date" name="anchor" aria-label="First Friday off" /></div><button>Add</button></form>
        <p className="small muted">Pick the first Friday that is closed; every second Friday after it is closed too.</p>
        <div className="row" style={{ marginTop: 6 }}>
          {[['xmaseve', 'Christmas Eve half day'], ['nyeve', "New Year's Eve half day"], ['goodfri', 'Good Friday'], ['easter', 'Easter Sunday']].map(([k, l]) => (
            <form key={k} action={preset}><input type="hidden" name="preset" value={k} /><button className="alt sm">{l}</button></form>))}
        </div>
      </div>
      <div className="card"><h2>Add a custom closure</h2><form action={custom}>
        <div className="row"><div style={{ flex: 2 }}><label>Name</label><input name="name" required placeholder="e.g. Company retreat" /></div>
          <div><label>Type</label><select name="rule_type" defaultValue="one_time"><option value="one_time">One date</option><option value="annual">Every year</option><option value="cadence">Repeats every N weeks</option><option value="easter_offset">Relative to Easter</option></select></div></div>
        <div className="row"><div><label>Date (one date)</label><input type="date" name="one_date" /></div><div><label>Month / day (yearly)</label><div className="row"><input name="month" type="number" min={1} max={12} placeholder="MM" /><input name="day" type="number" min={1} max={31} placeholder="DD" /></div></div></div>
        <div className="row"><div><label>Weekday (repeating)</label><select name="weekday" defaultValue="5">{WEEKDAYS.map((w, i) => <option key={w} value={i + 1}>{w}</option>)}</select></div>
          <div><label>Every N weeks</label><input name="every" type="number" min={1} max={52} defaultValue={2} /></div><div><label>First occurrence</label><input type="date" name="anchor" /></div>
          <div><label>Easter offset (days)</label><input name="eo" type="number" min={-60} max={60} defaultValue={0} /></div></div>
        <div className="row"><div><label>Open hours (0 = closed)</label><input name="open_hours" type="number" step="0.5" min={0} max={23} defaultValue={0} /></div><div><label>Opens at (half days)</label><input type="time" name="open_start" defaultValue="09:00" /></div>
          <div><label>Applies to</label><select name="applies_to"><option value="all">Everyone</option><option value="hourly">Hourly only</option><option value="salary">Salaried only</option></select></div>
          <div><label>Category</label><select name="category"><option value="company_day">Company day</option><option value="holiday">Holiday</option><option value="custom">Custom</option></select></div></div>
        <div className="row"><div><label>Active from</label><input type="date" name="valid_from" /></div><div><label>Active until</label><input type="date" name="valid_to" /></div>
          <div style={{ flex: 2 }}><label><input type="checkbox" name="makeup" /> Employees must make up the lost hours</label></div></div>
        <label>Notes</label><input name="notes" /><div style={{ marginTop: 10 }}><button>Add closure</button></div></form></div>
    </div>
    <div className="card" style={{ marginTop: 16 }}><h2>Rules</h2>
      <table><thead><tr><th>Name</th><th>Pattern</th><th>Hours</th><th>Make-up</th><th>Applies to</th><th></th></tr></thead><tbody>
        {(rules ?? []).map((r: any) => (<tr key={r.id} style={{ opacity: r.active ? 1 : 0.5 }}><td><strong>{r.name}</strong><div className="small muted">{r.category.replace('_', ' ')}</div></td><td>{describe(r)}</td>
          <td>{Number(r.open_hours) === 0 ? <Pill c="red">closed</Pill> : <Pill c="yellow">{r.open_hours}h from {hm(r.open_start)}</Pill>}</td><td>{r.makeup_required ? <Pill c="violet">required</Pill> : <span className="muted">no</span>}</td><td>{r.applies_to}</td>
          <td style={{ whiteSpace: 'nowrap' }}><form action={toggle} style={{ display: 'inline' }}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="to" value={r.active ? '0' : '1'} /><button className="alt sm">{r.active ? 'Pause' : 'Resume'}</button></form>{' '}
            <form action={remove} style={{ display: 'inline' }}><input type="hidden" name="id" value={r.id} /><button className="danger sm">Delete</button></form></td></tr>))}
        {(rules ?? []).length === 0 && <tr><td colSpan={6} className="muted">No closure rules yet. Use Quick add above.</td></tr>}</tbody></table></div>
    <div className="card"><h2>Next 200 days</h2>
      {(days ?? []).length === 0 ? <p className="muted">Nothing scheduled.</p> :
        <div className="row" style={{ alignItems: 'stretch' }}>{(days ?? []).slice(0, 60).map((d: any, i: number) => (
          <div key={i} className={`stand ${Number(d.open_hours) === 0 ? 'red' : 'yellow'}`} style={{ flex: '0 0 170px', padding: 10 }}><div className="small">{dowLabel(d.day)}</div><strong>{d.name}</strong>
            <div className="small">{Number(d.open_hours) === 0 ? 'Closed' : `Open ${d.open_hours}h`}{d.makeup_required ? ' - make-up' : ''}</div></div>))}</div>}</div>
  </>);
}
