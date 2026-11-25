import { requireEmployee } from '@/lib/auth';
import { DocView } from '@/components/DocView';
export default async function P({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; await requireEmployee();
  return <DocView id={id} back="/me/documents" />;
}
