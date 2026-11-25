import { requireEmployee } from '@/lib/auth';
import { Shell } from '@/components/ui';
export const dynamic = 'force-dynamic';

export default async function MeLayout({ children }: { children: React.ReactNode }) {
  const { s, emp } = await requireEmployee();
  const [{ count: n }, { count: sg }] = await Promise.all([
    s.from('notifications').select('id', { count: 'exact', head: true }).eq('audience', 'employee').is('read_at', null),
    s.from('signature_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending').eq('signer_role', 'employee'),
  ]);
  const nav = [
    { href: '/me', label: 'My dashboard', n: n ?? 0 }, { href: '/me/attendance', label: 'Attendance & notes' }, { href: '/me/timecards', label: 'Time clock & timecards' },
    { href: '/me/time-off', label: 'Time off' }, { href: '/me/requests', label: 'Request a form or letter' }, { href: '/me/documents', label: 'Documents & e-sign', n: sg ?? 0 },
    { href: '/me/discipline', label: 'Notices' }, { href: '/me/appeals', label: 'Appeals' }, { href: '/me/jobot', label: 'Ask JOBot' },
  ];
  return <Shell nav={nav} who={`${emp.first_name} ${emp.last_name} (${emp.emp_no})`}>{children}</Shell>;
}
