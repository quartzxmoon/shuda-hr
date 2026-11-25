import { redirect } from 'next/navigation';
import { sb } from '@/lib/supabase/server';
import { ctx } from '@/lib/auth';
import { errMsg } from '@/lib/util';
export const dynamic = 'force-dynamic';

async function claim(fd: FormData) {
  'use server';
  const s = await sb();
  const { error } = await s.rpc('claim_employee', { p_code: String(fd.get('code')) });
  if (error) redirect('/join?e=' + errMsg(error));
  redirect('/me');
}
export default async function Join({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const c = await ctx(); if (!c) redirect('/login');
  if (c.role) redirect('/');
  const q = await searchParams;
  return (
    <div className="center"><div className="auth">
      <img src="/logo.svg" alt="Shuda Enterprises LLC" />
      <h1>Activate your employee portal</h1>
      <p className="sub">Enter the invite code from management. Codes expire after 14 days. Owner setup? <a href="/setup">Use the setup code</a>.</p>
      {q.e && <div className="msg err">{q.e}</div>}
      <form action={claim}><label>Invite code</label><input name="code" required autoComplete="off" placeholder="10 characters" />
        <div style={{ marginTop: 14 }}><button>Activate</button></div></form>
      <form action={async () => { 'use server'; const s = await sb(); await s.auth.signOut(); redirect('/login'); }}><button className="alt sm" style={{ marginTop: 14 }}>Sign out</button></form>
    </div></div>
  );
}
