import { requireAdmin } from '@/lib/auth';
import { DocView } from '@/components/DocView';
export default async function P({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; await requireAdmin();
  return <DocView id={id} back="/admin/employees" />;
}
