import { redirect } from 'next/navigation';
import { sb } from './supabase/server';

export async function ctx() {
  const s = await sb();
  const { data: { user } } = await s.auth.getUser();
  if (!user) return null;
  const { data: au } = await s.from('app_users').select('role').eq('user_id', user.id).maybeSingle();
  let emp: any = null;
  if (au?.role === 'employee') {
    const { data } = await s.from('employees').select('*').eq('user_id', user.id).maybeSingle();
    emp = data;
  }
  return { s, user, role: (au?.role ?? null) as 'admin' | 'employee' | null, emp };
}
export async function requireAdmin() {
  const c = await ctx();
  if (!c) redirect('/login');
  if (c.role !== 'admin') redirect('/');
  return c;
}
export async function requireEmployee() {
  const c = await ctx();
  if (!c) redirect('/login');
  if (c.role !== 'employee' || !c.emp) redirect('/');
  return { ...c, emp: c.emp };
}
