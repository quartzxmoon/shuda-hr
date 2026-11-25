import { redirect } from 'next/navigation';
import { ctx } from '@/lib/auth';
export const dynamic = 'force-dynamic';
export default async function Home() {
  const c = await ctx();
  if (!c) redirect('/login');
  if (c.role === 'admin') redirect('/admin');
  if (c.role === 'employee') redirect('/me');
  redirect('/join');
}
