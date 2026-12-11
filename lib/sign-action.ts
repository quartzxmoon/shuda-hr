'use server';
import { headers } from 'next/headers';
import { sb } from './supabase/server';
import { go } from '@/components/ui';
import { sha256Hex } from './util';

export async function signAction(fd: FormData) {
  const id = String(fd.get('id')); const back = String(fd.get('back'));
  const s = await sb();
  const { data: req } = await s.from('signature_requests').select('document_id').eq('id', id).maybeSingle();
  if (!req) go(back, 'e', 'Signature request not found.');
  const { data: doc } = await s.from('documents').select('storage_path').eq('id', req!.document_id).maybeSingle();
  let hash = '';
  if (doc) { const { data: blob } = await s.storage.from('employee-docs').download(doc.storage_path); if (blob) hash = await sha256Hex(await blob.arrayBuffer()); }
  const h = await headers();
  const ip = (h.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  const { error } = await s.rpc('sign_request', {
    p_id: id, p_typed_name: String(fd.get('typed') ?? ''), p_signature: String(fd.get('signature') ?? ''), p_consent: fd.get('consent') === 'on',
    p_ip: ip, p_agent: h.get('user-agent') ?? '', p_sha256: hash,
  });
  if (error) go(`${back}/${id}`, 'e', error.message);
  go(back, 'm', 'Signed. A tamper-evident record (time, IP, document hash) was saved.');
}

export async function declineAction(fd: FormData) {
  const id = String(fd.get('id')); const back = String(fd.get('back'));
  const s = await sb();
  const { error } = await s.rpc('decline_signature', { p_id: id, p_statement: String(fd.get('statement') ?? '').slice(0, 1500) });
  if (error) go(`${back}/${id}`, 'e', error.message);
  go(back, 'm', 'Your refusal to sign was recorded with the date and time, along with any statement you wrote. It does not prevent you from sending a written response or an appeal.');
}
