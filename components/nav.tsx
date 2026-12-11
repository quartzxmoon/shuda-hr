'use client';
import { Fragment } from 'react';
import { usePathname } from 'next/navigation';

const ICONS: Record<string, string> = {
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  people: 'M16 11a4 4 0 10-8 0 4 4 0 008 0zM4 21a8 8 0 0116 0',
  clock: 'M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  cal: 'M7 3v4M17 3v4M4 9h16M5 5h14a1 1 0 011 1v14a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z',
  chart: 'M4 20V10M10 20V4M16 20v-8M22 20H2',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z',
  mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
  pen: 'M4 20h4l11-11-4-4L4 16v4zM13 7l4 4',
  gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19 12l2-1-2-4-2 1-2-1-1-2h-4l-1 2-2 1-2-1-2 4 2 1v2l-2 1 2 4 2-1 2 1 1 2h4l1-2 2-1 2 1 2-4-2-1z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  bot: 'M12 8V4M8 4h8M5 8h14v10H5zM9 13h.01M15 13h.01M9 17h6',
  doc: 'M7 3h8l4 4v14H7zM14 3v5h5M10 13h6M10 17h6',
  swap: 'M7 7h13l-3-3M17 17H4l3 3',
  alert: 'M12 9v4M12 17h.01M10.3 4l-8 14a2 2 0 001.7 3h16a2 2 0 001.7-3l-8-14a2 2 0 00-3.4 0z',
};
export type NavItem = { href: string; label: string; n?: number; icon?: string; group?: string };

export function NavLinks({ items }: { items: NavItem[] }) {
  const path = usePathname() ?? '';
  const on = (h: string) => (h === '/admin' || h === '/me' ? path === h : path === h || path.startsWith(h + '/'));
  let last = '';
  return (
    <nav>
      {items.map((n) => {
        const head = n.group && n.group !== last ? <div key={'g' + n.group} className="grp">{n.group}</div> : null;
        if (n.group) last = n.group;
        return (<Fragment key={n.href}>
          {head}
          <a href={n.href} className={on(n.href) ? 'on' : ''} aria-current={on(n.href) ? 'page' : undefined}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[n.icon ?? 'list'] ?? ICONS.list} /></svg>
            <span className="t">{n.label}</span>{n.n ? <span className="badge">{n.n}</span> : null}
          </a>
        </Fragment>);
      })}
    </nav>
  );
}

export function ThemeToggle({ initial }: { initial: 'dark' | 'light' }) {
  function flip() {
    const el = document.querySelector('.shell') as HTMLElement | null;
    const cur = (el?.getAttribute('data-theme') as 'dark' | 'light') || initial;
    const next = cur === 'dark' ? 'light' : 'dark';
    el?.setAttribute('data-theme', next);
    document.documentElement.setAttribute('data-theme', next);
    document.cookie = `shuda_theme=${next}; path=/; max-age=31536000; samesite=lax`;
  }
  return <button type="button" className="toggle" onClick={flip}>Switch dark / light</button>;
}
