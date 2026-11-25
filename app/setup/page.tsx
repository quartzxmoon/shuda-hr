import { redirect } from 'next/navigation';
import { sb } from '@/lib/supabase/server';
import { ctx } from '@/lib/auth';
import { errMsg } from '@/lib/util';
export const dynamic = 'force-dynamic';

async function claim(fd: FormData) {
  'use server';
  const s = await sb();
  const { error } = await s.rpc('claim_super_admin', { p_code: String(fd.get('code')).trim().toUpperCase() });
  if (error) redirect('/setup?e=' + errMsg(error));
  redirect('/admin');
}
export default async function Setup({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const c = await ctx(); if (!c) redirect('/login');
  if (c.role) redirect('/');
  const q = await searchParams;
  return (
    <div className="center"><div className="auth">
      <img src="/logo.svg" alt="Shuda Enterprises LLC" />
      <h1>Owner setup</h1>
      <p className="sub">Enter the one-time setup code you were given. It works once, then the owner account is locked.</p>
      {q.e && <div className="msg err">{q.e}</div>}
      <form action={claim}><label>Setup code</label><input name="code" required placeholder="XXXXX-XXXXX-XXXXX-XXXXX" autoComplete="off" />
        <div style={{ marginTop: 14 }}><button>Claim owner account</button></div></form>
    </div></div>
  );
}
