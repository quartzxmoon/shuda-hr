import { sb } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { NavLinks, ThemeToggle, type NavItem } from '@/components/nav';

export function Pill({ c, children }: { c: string; children: React.ReactNode }) { return <span className={`pill ${c}`}>{children}</span>; }
export function StandPill({ s }: { s: string }) { return <Pill c={s}>{s === 'green' ? 'Good standing' : s === 'yellow' ? 'Warning' : 'At risk'}</Pill>; }
export function Msg({ q }: { q: Record<string, string> }) {
  return <>{q.e && <div className="msg err">{q.e}</div>}{q.m && <div className="msg ok">{q.m}</div>}</>;
}
export function go(path: string, kind: 'e' | 'm', msg: string): never {
  redirect(`${path}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(msg)}`);
}

export async function Shell({ nav, who, children, theme }: { nav: NavItem[]; who: string; badge?: number; theme: 'dark' | 'light'; children: React.ReactNode }) {
  async function out() { 'use server'; const s = await sb(); await s.auth.signOut(); redirect('/login'); }
  const saved = (await cookies()).get('shuda_theme')?.value;
  const t: 'dark' | 'light' = saved === 'dark' || saved === 'light' ? saved : theme;
  return (
    <div className="shell" data-theme={t}>
      <aside className="side">
        <img className="logo lt" src="/logo.svg" alt="Shuda Enterprises LLC" />
        <img className="logo dk" src="/logo-light.svg" alt="" aria-hidden="true" />
        <NavLinks items={nav} />
        <div className="who">{who}<ThemeToggle initial={t} /><form action={out}><button className="alt sm" style={{ marginTop: 8, width: '100%' }}>Sign out</button></form></div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
