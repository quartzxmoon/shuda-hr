import { requireEmployee } from '@/lib/auth';
import JobotChat from '@/components/JobotChat';

export default async function Jobot() {
  const { s, emp } = await requireEmployee();
  const { data } = await s.from('jobot_messages').select('role,content').eq('employee_id', emp.id).order('created_at', { ascending: false }).limit(30);
  return (<><h1>JOBot</h1><p className="sub">Your employment assistant for Shuda Enterprises LLC.</p><JobotChat initial={(data ?? []).reverse() as any} /></>);
}
