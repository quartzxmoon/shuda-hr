import { sb } from '@/lib/supabase/server';
import { DocView } from './DocView';
import SignPad from './SignPad';
import { signAction, declineAction } from '@/lib/sign-action';
import { Msg } from './ui';

export async function SignPage({ id, back, q }: { id: string; back: string; q: Record<string, string> }) {
  const s = await sb();
  const { data: r } = await s.from('signature_requests').select('*').eq('id', id).maybeSingle();
  if (!r) return <p>Signature request not found.</p>;
  return (<>
    <Msg q={q} />
    <DocView id={r.document_id} back={back} />
    <div className="card noprint" style={{ marginTop: 16, maxWidth: 560 }}>
      <h2>Sign electronically</h2>
      {r.message && <p>{r.message}</p>}
      {r.status !== 'pending' ? r.status === 'declined' ? null : <p className="msg ok">This request is {r.status}{r.signed_at ? ` (signed by ${r.typed_name})` : ''}.</p> : (
        <form action={signAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="back" value={back} />
          <label>Type your full legal name</label><input name="typed" required minLength={2} autoComplete="off" />
          <SignPad />
          <label style={{ marginTop: 12 }}><input type="checkbox" name="consent" required style={{ width: 'auto' }} /> I agree to sign this document electronically and understand my typed name and drawn mark are my legal signature.</label>
          <div style={{ marginTop: 10 }}><button>Sign document</button></div>
          <p className="small muted">We record the time, your IP address, your browser, and a fingerprint (SHA-256) of the document you signed.</p></form>)}
      {r.status === 'pending' && r.signer_role === 'employee' && back.startsWith('/me') && (
        <details style={{ marginTop: 16 }}><summary className="small" style={{ cursor: 'pointer' }}>I do not want to sign this</summary>
          <form action={declineAction} style={{ marginTop: 8 }}><input type="hidden" name="id" value={id} /><input type="hidden" name="back" value={back} />
            <p className="small muted">Signing a notice usually means you received it, not that you agree with it. If you still decline, your refusal is recorded with the date and time, and you can add a statement below. You can also send a written response or file an appeal.</p>
            <label>Your statement (optional)</label><textarea name="statement" rows={4} maxLength={1500} />
            <div style={{ marginTop: 8 }}><button className="alt">Record that I decline to sign</button></div></form></details>)}
      {r.status === 'declined' && <p className="msg warn">The employee declined to sign{r.declined_at ? ` on ${new Date(r.declined_at).toLocaleString('en-US', { timeZone: 'America/New_York' })}` : ''}.{r.decline_statement ? ` Statement: ${r.decline_statement}` : ''}</p>}
    </div></>);
}
