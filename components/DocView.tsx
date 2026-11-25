import { sb } from '@/lib/supabase/server';
import { stripScripts, fmtDate } from '@/lib/util';

export async function DocView({ id, back }: { id: string; back: string }) {
  const s = await sb();
  const { data: d } = await s.from('documents').select('*').eq('id', id).maybeSingle();
  if (!d) return <p>Document not found.</p>;
  let html: string | null = null;
  if (d.mime_type === 'text/html') {
    const { data: blob } = await s.storage.from('employee-docs').download(d.storage_path);
    if (blob) html = stripScripts(await blob.text());
  }
  const isImg = (d.mime_type ?? '').startsWith('image/');
  const url = `/api/file?bucket=employee-docs&path=${encodeURIComponent(d.storage_path)}`;
  return (<>
    <p className="small noprint"><a href={back}>&larr; Back</a></p>
    <h1>{d.title}</h1><p className="sub">{d.category.replace(/_/g, ' ')} - filed {fmtDate(d.uploaded_at)}</p>
    <div className="noprint" style={{ marginBottom: 12 }}><a className="btn alt sm" href={url}>Download original</a> {html && <button className="alt sm" id="p">Print</button>}</div>
    {html ? <div className="letter" dangerouslySetInnerHTML={{ __html: html }} /> : isImg ? <img src={url} alt={d.title} style={{ maxWidth: '100%' }} /> : <p className="muted">Preview is not available for this file type. Use Download original.</p>}
    {html && <script dangerouslySetInnerHTML={{ __html: "document.getElementById('p').onclick=function(){window.print()}" }} />}
  </>);
}
