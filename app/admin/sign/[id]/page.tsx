import { requireAdmin } from '@/lib/auth';
import { SignPage } from '@/components/SignPage';
export default async function P({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; await requireAdmin();
  return <SignPage id={id} back="/admin/signatures" q={await searchParams} />;
}
