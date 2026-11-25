import { requireAdmin } from '@/lib/auth';
import { Shell } from '@/components/ui';
export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { s, user } = await requireAdmin();
  const count = async (t: string, f: (q: any) => any) => (await f(s.from(t).select('id', { count: 'exact', head: true }))).count ?? 0;
  const [apl, tor, abn, frq, sig, notif] = await Promise.all([
    count('appeals', (q) => q.eq('status', 'open')),
    count('time_off_requests', (q) => q.eq('status', 'pending')),
    count('absence_notes', (q) => q.eq('review_status', 'pending')),
    count('form_requests', (q) => q.in('status', ['open', 'in_progress'])),
    count('signature_requests', (q) => q.eq('status', 'pending').eq('signer_role', 'admin')),
    count('notifications', (q) => q.eq('audience', 'admin').is('read_at', null)),
  ]);
  const nav = [
    { href: '/admin', label: 'Dashboard', n: notif },
    { href: '/admin/employees', label: 'Employees' },
    { href: '/admin/attendance', label: 'Attendance & points' },
    { href: '/admin/inbox', label: 'Inbox', n: apl + tor + abn + frq },
    { href: '/admin/timeclock', label: 'Time clock' },
    { href: '/admin/letters', label: 'Letters & templates' },
    { href: '/admin/signatures', label: 'E-signatures', n: sig },
    { href: '/admin/settings', label: 'Settings & policy' },
    { href: '/admin/audit', label: 'Audit log' },
  ];
  return <Shell nav={nav} who={`Owner console - ${user.email}`}>{children}</Shell>;
}
