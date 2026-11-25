import { sb } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';

export function Pill({ c, children }: { c: string; children: React.ReactNode }) { return <span className={`pill ${c}`}>{children}</span>; }
export function StandPill({ s }: { s: string }) { return <Pill c={s}>{s === 'green' ? 'Good standing' : s === 'yellow' ? 'Warning' : 'At risk'}</Pill>; }
export function Msg({ q }: { q: Record<string, string> }) {
  return <>{q.e && <div className="msg err">{q.e}</div>}{q.m && <div className="msg ok">{q.m}</div>}</>;
}
export function go(path: string, kind: 'e' | 'm', msg: string): never {
  redirect(`${path}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(msg)}`);
}

export async function Shell({ nav, who, children, badge }: { nav: { href: string; label: string; n?: number }[]; who: string; badge?: number; children: React.ReactNode }) {
  async function out() { 'use server'; const s = await sb(); await s.auth.signOut(); redirect('/login'); }
  return (
    <div className="shell">
      <aside className="side">
        <img className="logo" src="/logo.svg" alt="Shuda Enterprises LLC" />
        <nav>{nav.map((n) => (<a key={n.href} href={n.href}>{n.label}{n.n ? <span className="badge">{n.n}</span> : null}</a>))}</nav>
        <div className="who">{who}<form action={out}><button className="alt sm" style={{ marginTop: 8 }}>Sign out</button></form></div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
