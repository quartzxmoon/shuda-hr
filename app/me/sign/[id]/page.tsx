import { requireEmployee } from '@/lib/auth';
import { SignPage } from '@/components/SignPage';
export default async function P({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; await requireEmployee();
  return <SignPage id={id} back="/me/documents" q={await searchParams} />;
}
