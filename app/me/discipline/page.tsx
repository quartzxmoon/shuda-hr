import { requireEmployee } from '@/lib/auth';
import { Msg, go } from '@/components/ui';
import { fmtDate, str } from '@/lib/util';

export default async function Notices({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireEmployee(); const q = await searchParams;
  const [{ data: dis }, { data: pro }] = await Promise.all([s.from('discipline_actions').select('*').order('action_date', { ascending: false }), s.from('probations').select('*').order('start_date', { ascending: false })]);
  async function ack(fd: FormData) { 'use server'; const { s } = await requireEmployee();
    const { error } = await s.rpc('acknowledge_discipline', { p_id: str(fd, 'id') }); if (error) go('/me/discipline', 'e', error.message); go('/me/discipline', 'm', 'Receipt acknowledged. This does not mean you agree. You can still file an appeal.'); }
  return (<><h1>Notices</h1><p className="sub">Warnings and probation records on file. Acknowledging receipt does not mean you agree. You may appeal any notice.</p><Msg q={q} />
    <div className="card"><h2>Disciplinary notices</h2><table><thead><tr><th>Ref</th><th>Date</th><th>Type</th><th>Summary</th><th></th></tr></thead><tbody>
      {(dis ?? []).map((d: any) => (<tr key={d.id}><td className="small">{d.ref_no}</td><td>{fmtDate(d.action_date)}</td><td>{d.code}</td><td>{d.summary}<div className="small muted">{d.details}</div></td>
        <td>{d.acknowledged_at ? <span className="small muted">acknowledged {fmtDate(d.acknowledged_at)}</span> : <form action={ack}><input type="hidden" name="id" value={d.id} /><button className="alt sm">Acknowledge receipt</button></form>}<div><a className="small" href="/me/appeals">Appeal</a></div></td></tr>))}
      {(dis ?? []).length === 0 && <tr><td colSpan={5} className="muted">No notices.</td></tr>}</tbody></table></div>
    <div className="card"><h2>Probation</h2><table><thead><tr><th>Ref</th><th>Start</th><th>End</th><th>Status</th></tr></thead><tbody>
      {(pro ?? []).map((p: any) => (<tr key={p.id}><td className="small">{p.ref_no}</td><td>{fmtDate(p.start_date)}</td><td>{fmtDate(p.end_date)}</td><td>{p.status}</td></tr>))}
      {(pro ?? []).length === 0 && <tr><td colSpan={4} className="muted">None.</td></tr>}</tbody></table></div></>);
}
