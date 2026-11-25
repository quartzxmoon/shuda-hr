import { requireAdmin } from '@/lib/auth';
import { Msg, go } from '@/components/ui';
import { fmtDate, renderTemplate, str, stripScripts, todayET } from '@/lib/util';

export default async function Letters({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { s } = await requireAdmin(); const q = await searchParams;
  const [{ data: tpls }, { data: emps }, { data: pol }] = await Promise.all([
    s.from('letter_templates').select('*').order('category').order('name'),
    s.from('employees').select('*').order('last_name'), s.from('policy_settings').select('company_name').eq('id', 1).single(),
  ]);
  const tpl: any = (tpls ?? []).find((t: any) => t.id === q.t);
  const emp: any = (emps ?? []).find((e: any) => e.id === q.e);
  let rendered = '';
  if (tpl && emp) {
    rendered = stripScripts(renderTemplate(tpl.body_html, {
      employee_name: `${emp.first_name} ${emp.last_name}`, emp_no: emp.emp_no, position: emp.position ?? '(position)', department: emp.department ?? '',
      hire_date: fmtDate(emp.hire_date), status: emp.status, status_phrase: ['active', 'on_leave'].includes(emp.status) ? 'is currently employed by' : 'was employed by',
      today: fmtDate(todayET()), company_name: pol?.company_name ?? 'Shuda Enterprises LLC',
    }));
  }
  async function save(fd: FormData) {
    'use server'; const { s, user } = await requireAdmin();
    const eid = str(fd, 'e'); const title = str(fd, 'title'); const html = String(fd.get('html'));
    const path = `${eid}/${crypto.randomUUID()}-letter.html`;
    const up = await s.storage.from('employee-docs').upload(path, new Blob([html], { type: 'text/html' }), { contentType: 'text/html' });
    if (up.error) go('/admin/letters', 'e', up.error.message);
    const { data: doc, error } = await s.from('documents').insert({ employee_id: eid, category: 'letter', title, file_name: 'letter.html', storage_path: path, mime_type: 'text/html', size_bytes: html.length, visible_to_employee: fd.get('visible') === 'on', uploaded_by: user.id }).select('id').single();
    if (error) go('/admin/letters', 'e', error.message);
    const roles = fd.getAll('sign').map(String);
    for (const r of roles) await s.from('signature_requests').insert({ document_id: doc!.id, employee_id: eid, signer_role: r, message: str(fd, 'message') || null });
    if (roles.includes('employee')) await s.from('notifications').insert({ audience: 'employee', employee_id: eid, kind: 'signature', title: 'Signature requested', body: title, link: '/me/documents' });
    go(`/admin/employees/${eid}`, 'm', 'Letter saved to the file cabinet' + (roles.length ? ' and signature requested.' : '.'));
  }
  async function saveTpl(fd: FormData) {
    'use server'; const { s } = await requireAdmin();
    const { error } = await s.from('letter_templates').update({ name: str(fd, 'name'), body_html: String(fd.get('body')), requires_signature: fd.get('sig') === 'on', updated_at: new Date().toISOString() }).eq('id', str(fd, 'id'));
    if (error) go('/admin/letters', 'e', error.message); go('/admin/letters', 'm', 'Template saved.');
  }
  async function newTpl(fd: FormData) {
    'use server'; const { s } = await requireAdmin();
    const name = str(fd, 'name'); const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Math.random().toString(36).slice(2, 6);
    const { error } = await s.from('letter_templates').insert({ slug, name, category: str(fd, 'category') || 'letter', body_html: '<p>{{today}}</p><p>{{employee_name}},</p><p></p><p>{{company_name}}</p>' });
    if (error) go('/admin/letters', 'e', error.message); go('/admin/letters', 'm', 'Template created. Edit it below.');
  }
  return (<>
    <h1>Letters and templates</h1><p className="sub">Owner-only library. Placeholders: {'{{employee_name}} {{emp_no}} {{position}} {{department}} {{hire_date}} {{status_phrase}} {{today}} {{company_name}}'}. Starter templates are drafts: have counsel review before relying on them (verification required).</p><Msg q={q} />
    <div className="card"><h2>Generate a letter</h2><form method="get"><div className="row">
      <div><label>Template</label><select name="t" defaultValue={q.t}>{(tpls ?? []).map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
      <div><label>Employee</label><select name="e" defaultValue={q.e}>{(emps ?? []).map((e: any) => <option key={e.id} value={e.id}>{e.first_name} {e.last_name} ({e.emp_no})</option>)}</select></div><div><button>Preview</button></div></div></form></div>
    {tpl && emp && (<div className="card"><h2>Preview - {tpl.name}</h2><div className="letter" dangerouslySetInnerHTML={{ __html: rendered }} />
      <form action={save} className="noprint" style={{ marginTop: 14 }}><input type="hidden" name="e" value={emp.id} /><input type="hidden" name="html" value={rendered} />
        <div className="row"><div><label>Title in file cabinet</label><input name="title" defaultValue={`${tpl.name} - ${emp.first_name} ${emp.last_name}`} /></div><div><label>Message to signer</label><input name="message" /></div></div>
        <label><input type="checkbox" name="visible" defaultChecked style={{ width: 'auto' }} /> Employee can see this letter</label>
        <label><input type="checkbox" name="sign" value="admin" defaultChecked={tpl.requires_signature} style={{ width: 'auto' }} /> I (owner) must sign</label>
        <label><input type="checkbox" name="sign" value="employee" style={{ width: 'auto' }} /> Employee must sign</label>
        <div style={{ marginTop: 8 }}><button>Save to employee file</button></div></form></div>)}
    <div className="card"><h2>Template library</h2>
      {(tpls ?? []).map((t: any) => (<details key={t.id} style={{ borderBottom: '1px solid var(--line)', padding: '8px 0' }}><summary><strong>{t.name}</strong> <span className="muted small">{t.category}</span></summary>
        <form action={saveTpl}><input type="hidden" name="id" value={t.id} /><label>Name</label><input name="name" defaultValue={t.name} /><label>HTML body</label><textarea name="body" defaultValue={t.body_html} style={{ minHeight: 220, fontFamily: 'monospace', fontSize: 12 }} />
          <label><input type="checkbox" name="sig" defaultChecked={t.requires_signature} style={{ width: 'auto' }} /> Usually needs a signature</label><div style={{ marginTop: 8 }}><button className="sm">Save template</button></div></form></details>))}
      <form action={newTpl} style={{ marginTop: 12 }}><div className="row"><div><label>New template name</label><input name="name" required /></div><div><label>Category</label><input name="category" placeholder="letter" /></div><div><button className="alt">Create</button></div></div></form></div>
  </>);
}
