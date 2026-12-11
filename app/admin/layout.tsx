import { requireAdmin } from '@/lib/auth';
import { Shell } from '@/components/ui';
export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { s, user } = await requireAdmin();
  const count = async (t: string, f: (q: any) => any) => (await f(s.from(t).select('id', { count: 'exact', head: true }))).count ?? 0;
  const [apl, tor, abn, frq, sig, notif, mk, pdr] = await Promise.all([
    count('appeals', (q) => q.eq('status', 'open')),
    count('time_off_requests', (q) => q.eq('status', 'pending')),
    count('absence_notes', (q) => q.eq('review_status', 'pending')),
    count('form_requests', (q) => q.in('status', ['open', 'in_progress'])),
    count('signature_requests', (q) => q.eq('status', 'pending').eq('signer_role', 'admin')),
    count('notifications', (q) => q.eq('audience', 'admin').is('read_at', null)),
    count('makeup_obligations', (q) => q.in('status', ['needs_attention', 'employee_proposed'])),
    count('performance_plans', (q) => q.eq('status', 'draft')),
  ]);
  const nav = [
    { group: 'Overview', href: '/admin', label: 'Dashboard', n: notif, icon: 'home' },
    { group: 'Overview', href: '/admin/analytics', label: 'Analytics', icon: 'chart' },
    { group: 'People', href: '/admin/employees', label: 'Employees', icon: 'people' },
    { group: 'People', href: '/admin/attendance', label: 'Attendance & points', icon: 'alert' },
    { group: 'People', href: '/admin/plans', label: 'Plans (PIP)', n: pdr, icon: 'shield' },
    { group: 'People', href: '/admin/inbox', label: 'Inbox', n: apl + tor + abn + frq, icon: 'mail' },
    { group: 'Scheduling', href: '/admin/schedule', label: 'Schedule builder', icon: 'cal' },
    { group: 'Scheduling', href: '/admin/calendar', label: 'Company calendar', icon: 'cal' },
    { group: 'Scheduling', href: '/admin/makeups', label: 'Make-up hours', n: mk, icon: 'swap' },
    { group: 'Scheduling', href: '/admin/timeclock', label: 'Time clock', icon: 'clock' },
    { group: 'Scheduling', href: '/admin/compliance', label: 'Labor compliance', icon: 'shield' },
    { group: 'Documents', href: '/admin/letters', label: 'Letters & templates', icon: 'doc' },
    { group: 'Documents', href: '/admin/signatures', label: 'E-signatures', n: sig, icon: 'pen' },
    { group: 'System', href: '/admin/settings', label: 'Settings & policy', icon: 'gear' },
    { group: 'System', href: '/admin/audit', label: 'Audit log', icon: 'list' },
  ];
  return <Shell nav={nav} theme="dark" who={`Owner console - ${user.email}`}>{children}</Shell>;
}
