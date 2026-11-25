import { requireEmployee } from '@/lib/auth';
import { Msg, Pill, go } from '@/components/ui';
import { fmtTime, str } from '@/lib/util';

const TYPES: Record<string, string> = { work_verification: 'Work verification letter', income_verification: 'Income verification letter', direct_deposit_setup: 'Direct deposit setup sheet', tax_forms: 'Tax forms (W-4 / state / W-9)', pto_policy: 'PTO policy information', reference_letter: 'Reference letter', other: 'Other' };
export default async function Requests({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireEmployee(); const q = await searchParams;
  const { data: reqs } = await s.from('form_requests').select('*').order('created_at', { ascending: false });
  async function submit(fd: FormData) { 'use server'; const { s, emp } = await requireEmployee();
    const { error } = await s.from('form_requests').insert({ employee_id: emp.id, form_type: str(fd, 'type'), details: str(fd, 'details') || null });
    if (error) go('/me/requests', 'e', error.message); go('/me/requests', 'm', 'Request sent to management.'); }
  return (<><h1>Request a form or letter</h1><p className="sub">Management reviews each request. Completed letters show up under Documents, with e-signature if needed.</p><Msg q={q} />
    <div className="card"><h2>New request</h2><form action={submit}><label>What do you need?</label><select name="type">{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <label>Details (who it is addressed to, deadline, etc.)</label><textarea name="details" /><p className="small muted">Do not type Social Security or bank account numbers here.</p><button>Send request</button></form></div>
    <div className="card"><h2>My requests</h2><table><thead><tr><th>Ref</th><th>Request</th><th>Sent</th><th>Status</th></tr></thead><tbody>
      {(reqs ?? []).map((r: any) => (<tr key={r.id}><td className="small">{r.ref_no}</td><td>{TYPES[r.form_type]}<div className="small muted">{r.details}</div></td><td className="small">{fmtTime(r.created_at)}</td>
        <td><Pill c={r.status === 'fulfilled' ? 'green' : r.status === 'declined' ? 'red' : 'blue'}>{r.status}</Pill><div className="small muted">{r.admin_response}</div></td></tr>))}
      {(reqs ?? []).length === 0 && <tr><td colSpan={4} className="muted">No requests yet.</td></tr>}</tbody></table></div></>);
}
