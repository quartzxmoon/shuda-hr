import { requireEmployee } from '@/lib/auth';
import { Msg, Pill } from '@/components/ui';
import { fmtDate } from '@/lib/util';

export default async function Docs({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireEmployee(); const q = await searchParams;
  const [{ data: docs }, { data: sigs }] = await Promise.all([s.from('documents').select('id,title,category,uploaded_at,storage_path').order('uploaded_at', { ascending: false }),
    s.from('signature_requests').select('id,ref_no,document_id,signer_role,status,signed_at,message').eq('signer_role', 'employee').order('requested_at', { ascending: false })]);
  const dn = (id: string) => (docs ?? []).find((d: any) => d.id === id)?.title ?? 'Document';
  return (<><h1>Documents and e-sign</h1><p className="sub">Only documents management has shared with you appear here.</p><Msg q={q} />
    <div className="card"><h2>Waiting for your signature</h2>{(sigs ?? []).filter((g: any) => g.status === 'pending').length === 0 ? <p className="muted">Nothing to sign.</p> :
      <table><tbody>{(sigs ?? []).filter((g: any) => g.status === 'pending').map((g: any) => (<tr key={g.id}><td>{dn(g.document_id)}<div className="small muted">{g.message}</div></td><td><a className="btn sm" href={`/me/sign/${g.id}`}>Review and sign</a></td></tr>))}</tbody></table>}</div>
    <div className="card"><h2>My documents</h2><table><thead><tr><th>Title</th><th>Category</th><th>Date</th><th>Signature</th></tr></thead><tbody>
      {(docs ?? []).map((d: any) => { const g: any = (sigs ?? []).find((x: any) => x.document_id === d.id); return (<tr key={d.id}><td><a href={`/me/documents/${d.id}`}>{d.title}</a></td><td>{d.category.replace(/_/g, ' ')}</td><td>{fmtDate(d.uploaded_at)}</td><td>{g ? <Pill c={g.status === 'signed' ? 'green' : 'yellow'}>{g.status}</Pill> : '-'}</td></tr>); })}
      {(docs ?? []).length === 0 && <tr><td colSpan={4} className="muted">No documents yet.</td></tr>}</tbody></table></div></>);
}
