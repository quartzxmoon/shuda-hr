import { requireAdmin } from '@/lib/auth';
import { fmtTime } from '@/lib/util';

export default async function Audit() {
  const { s } = await requireAdmin();
  const { data } = await s.from('audit_log').select('id,at,actor,action,table_name,row_id').order('id', { ascending: false }).limit(300);
  return (<><h1>Audit log</h1><p className="sub">Append-only record of changes to employee, attendance, discipline, leave, documents, signatures, appeals and policy data (latest 300). Sensitive fields such as signature images and invite codes are excluded from the stored copy.</p>
    <div className="card"><table><thead><tr><th>When</th><th>Action</th><th>Table</th><th>Row</th><th>By</th></tr></thead><tbody>
      {(data ?? []).map((a: any) => (<tr key={a.id}><td className="small" style={{ whiteSpace: 'nowrap' }}>{fmtTime(a.at)}</td><td>{a.action}</td><td>{a.table_name}</td><td className="small muted">{a.row_id?.slice(0, 8)}</td><td className="small muted">{a.actor ? a.actor.slice(0, 8) : 'system'}</td></tr>))}</tbody></table></div></>);
}
