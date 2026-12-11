import { requireEmployee } from '@/lib/auth';
import { Shell } from '@/components/ui';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
export const dynamic = 'force-dynamic';

export default async function MeLayout({ children }: { children: React.ReactNode }) {
  const { s, emp } = await requireEmployee();
  const [{ count: n }, { count: sg }, { count: mk }] = await Promise.all([
    s.from('notifications').select('id', { count: 'exact', head: true }).eq('audience', 'employee').is('read_at', null),
    s.from('signature_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending').eq('signer_role', 'employee'),
    s.from('makeup_obligations').select('id', { count: 'exact', head: true }).in('status', ['open', 'needs_attention']),
  ]);
  // Optional gate (Settings > Signature gate). Notices, appeals, documents and attendance notes stay open so rights and deadlines are never blocked.
  const path = (await headers()).get('x-pathname') ?? '';
  const open = ['/me/sign', '/me/documents', '/me/attendance', '/me/discipline', '/me/appeals'].some((x) => path.startsWith(x));
  if ((sg ?? 0) > 0 && !open) {
    const { data: ps } = await s.from('policy_settings').select('signature_gate_enabled').eq('id', 1).maybeSingle();
    if (ps?.signature_gate_enabled) {
      const { data: next } = await s.from('signature_requests').select('id').eq('status', 'pending').eq('signer_role', 'employee').order('requested_at').limit(1).maybeSingle();
      if (next) redirect(`/me/sign/${next.id}?m=${encodeURIComponent('Please review and sign this document, or record that you decline, before continuing.')}`);
    }
  }
  const nav = [
    { group: 'My day', href: '/me', label: 'My dashboard', n: n ?? 0, icon: 'home' },
    { group: 'My day', href: '/me/schedule', label: 'My schedule', n: mk ?? 0, icon: 'cal' },
    { group: 'My day', href: '/me/timecards', label: 'Time clock & timecards', icon: 'clock' },
    { group: 'Attendance', href: '/me/attendance', label: 'Attendance & notes', icon: 'alert' },
    { group: 'Attendance', href: '/me/time-off', label: 'Time off', icon: 'cal' },
    { group: 'Attendance', href: '/me/plan', label: 'My plan', icon: 'shield' },
    { group: 'Attendance', href: '/me/discipline', label: 'Notices', icon: 'shield' },
    { group: 'Attendance', href: '/me/appeals', label: 'Appeals', icon: 'swap' },
    { group: 'Paperwork', href: '/me/documents', label: 'Documents & e-sign', n: sg ?? 0, icon: 'pen' },
    { group: 'Paperwork', href: '/me/requests', label: 'Request a form or letter', icon: 'doc' },
    { group: 'Help', href: '/me/jobot', label: 'Ask JOBot', icon: 'bot' },
  ];
  return <Shell nav={nav} theme="light" who={`${emp.first_name} ${emp.last_name} (${emp.emp_no})`}>{children}</Shell>;
}
