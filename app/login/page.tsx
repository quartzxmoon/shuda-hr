import { redirect } from 'next/navigation';
import { sb } from '@/lib/supabase/server';
import { errMsg } from '@/lib/util';

export const dynamic = 'force-dynamic';

async function signIn(fd: FormData) {
  'use server';
  const s = await sb();
  const { error } = await s.auth.signInWithPassword({ email: String(fd.get('email')).trim(), password: String(fd.get('password')) });
  if (error) redirect('/login?e=' + errMsg('Sign in failed. Check your email and password.'));
  redirect('/');
}
async function signUp(fd: FormData) {
  'use server';
  const pw = String(fd.get('password'));
  if (pw.length < 10) redirect('/login?mode=up&e=' + errMsg('Use a password of at least 10 characters.'));
  const s = await sb();
  const { data, error } = await s.auth.signUp({ email: String(fd.get('email')).trim(), password: pw });
  if (error) redirect('/login?mode=up&e=' + errMsg(error.message));
  if (!data.session) redirect('/login?m=' + errMsg('Account created. Confirm your email if prompted, then sign in.'));
  redirect('/');
}

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const q = await searchParams; const up = q.mode === 'up';
  return (
    <div className="center"><div className="auth">
      <img src="/logo.svg" alt="Shuda Enterprises LLC" />
      <h1>{up ? 'Create your login' : 'Sign in'}</h1>
      <p className="sub">{up ? 'Employees: create a login, then enter the invite code from management. Owner: create a login, then use the setup code.' : 'Workforce Command Center'}</p>
      {q.e && <div className="msg err">{q.e}</div>}{q.m && <div className="msg ok">{q.m}</div>}
      <form action={up ? signUp : signIn}>
        <label>Email</label><input name="email" type="email" required autoComplete="email" />
        <label>Password</label><input name="password" type="password" required autoComplete={up ? 'new-password' : 'current-password'} />
        <div style={{ marginTop: 14 }}><button type="submit">{up ? 'Create login' : 'Sign in'}</button></div>
      </form>
      <p className="small muted" style={{ marginTop: 14 }}>{up ? <a href="/login">I already have a login</a> : <a href="/login?mode=up">First time? Create a login</a>}</p>
    </div></div>
  );
}
