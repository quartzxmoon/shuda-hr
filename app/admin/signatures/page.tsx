import { requireAdmin } from '@/lib/auth';
import { Msg, Pill } from '@/components/ui';
import { fmtTime } from '@/lib/util';

export default async function Sigs({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireAdmin(); const q = await searchParams;
  const [{ data: sigs }, { data: docs }, { data: emps }] = await Promise.all([
    s.from('signature_requests').select('id,ref_no,document_id,employee_id,signer_role,status,requested_at,signed_at,typed_name,doc_sha256,declined_at,decline_statement').order('requested_at', { ascending: false }),
    s.from('documents').select('id,title'), s.from('employees').select('id,first_name,last_name')]);
  const dn = (id: string) => (docs ?? []).find((d: any) => d.id === id)?.title ?? '-';
  const en = (id: string) => { const e: any = (emps ?? []).find((x: any) => x.id === id); return e ? `${e.first_name} ${e.last_name}` : '-'; };
  return (<><h1>E-signatures</h1><p className="sub">Documents waiting for your signature appear first. Create requests from an employee page or from Letters.</p><Msg q={q} />
    <div className="card"><table><thead><tr><th>Ref</th><th>Document</th><th>Employee</th><th>Signer</th><th>Status</th><th>Record</th></tr></thead><tbody>
      {[...(sigs ?? [])].sort((a: any, b: any) => Number(b.status === 'pending' && b.signer_role === 'admin') - Number(a.status === 'pending' && a.signer_role === 'admin')).map((g: any) => (
        <tr key={g.id}><td className="small">{g.ref_no}</td><td>{dn(g.document_id)}</td><td>{en(g.employee_id)}</td><td>{g.signer_role}</td>
          <td>{g.status === 'pending' && g.signer_role === 'admin' ? <a className="btn sm" href={`/admin/sign/${g.id}`}>Review and sign</a> : <Pill c={g.status === 'signed' ? 'green' : g.status === 'declined' ? 'red' : 'gray'}>{g.status}</Pill>}</td>
          <td className="small">{g.signed_at ? <>{g.typed_name}, {fmtTime(g.signed_at)}<div className="muted" style={{ wordBreak: 'break-all' }}>sha256 {g.doc_sha256?.slice(0, 16)}...</div></> : g.declined_at ? <>Declined {fmtTime(g.declined_at)}{g.decline_statement && <div className="muted">"{g.decline_statement.slice(0, 200)}"</div>}</> : '-'}</td></tr>))}
      {(sigs ?? []).length === 0 && <tr><td colSpan={6} className="muted">No signature requests yet.</td></tr>}</tbody></table></div></>);
}
