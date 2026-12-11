import { NextResponse, type NextRequest } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { ctx } from '@/lib/auth';
import { daysBetween, fmtDate, todayET } from '@/lib/util';

export const maxDuration = 60;
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5';

const TOOLS: any[] = [
  { name: 'get_my_status', description: 'Get the employee\'s current attendance points, standing (green/yellow/red), when points expire, probation status, and leave balances.', input_schema: { type: 'object', properties: {} } },
  { name: 'list_attendance', description: 'List the employee\'s recent attendance entries with reference numbers, codes, points, expiry and status.', input_schema: { type: 'object', properties: { limit: { type: 'integer' } } } },
  { name: 'get_timecards', description: 'Get time clock entries and hour totals between two dates (YYYY-MM-DD, Eastern time).', input_schema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'] } },
  { name: 'get_policy', description: 'Get the company attendance policy settings (point expiry, color thresholds, probation, note deadline).', input_schema: { type: 'object', properties: {} } },
  { name: 'file_appeal', description: 'File a formal appeal for management review. Only call AFTER the employee has confirmed the reference and reason. Management (the owner) makes the decision, not you.', input_schema: { type: 'object', properties: { target_ref: { type: 'string', description: 'Reference number such as ATT-2026-000012 or DSC-2026-000003, or "other"' }, reason: { type: 'string', description: 'The employee\'s reason in their own words, at least 10 characters' } }, required: ['target_ref', 'reason'] } },
  { name: 'request_time_off', description: 'Submit a time-off request for approval. Only call AFTER the employee confirmed type, dates and hours.', input_schema: { type: 'object', properties: { leave_type: { type: 'string', enum: ['pto', 'vacation', 'sick', 'other_excused'] }, start_date: { type: 'string' }, end_date: { type: 'string' }, hours: { type: 'number' }, reason: { type: 'string' } }, required: ['leave_type', 'start_date', 'end_date', 'hours'] } },
  { name: 'request_form', description: 'Request a letter or form from management (work verification, income verification, direct deposit setup, tax forms, PTO policy, reference letter).', input_schema: { type: 'object', properties: { form_type: { type: 'string', enum: ['work_verification', 'income_verification', 'direct_deposit_setup', 'tax_forms', 'pto_policy', 'reference_letter', 'other'] }, details: { type: 'string' } }, required: ['form_type'] } },
  { name: 'report_absence', description: 'Report an absence that already happened (date within the last 30 days). This starts the 3-working-day excuse note clock. Only call after the employee confirms the date.', input_schema: { type: 'object', properties: { date: { type: 'string' }, reason: { type: 'string' } }, required: ['date'] } },
];

async function runTool(c: any, name: string, input: any): Promise<any> {
  const { s, emp } = c;
  switch (name) {
    case 'get_my_status': {
      const [{ data: st }, { data: bal }] = await Promise.all([s.from('employee_standing').select('*').eq('employee_id', emp.id).maybeSingle(), s.rpc('leave_balances', { p_employee: emp.id })]);
      const today = todayET();
      return { points: Number(st?.points ?? 0), standing: st?.standing, next_points_expire: st?.next_expiry, on_probation: !!st?.probation_id, probation_ends: st?.probation_end, probation_days_left: st?.probation_end ? daysBetween(today, st.probation_end) : null, leave_balance_hours: bal };
    }
    case 'list_attendance': {
      const { data } = await s.from('attendance_incidents').select('ref_no,incident_date,code,points,points_expire_on,status,note_due_date').order('incident_date', { ascending: false }).limit(Math.min(Number(input.limit) || 15, 40));
      return data;
    }
    case 'get_timecards': {
      const { data } = await s.from('time_entries').select('clock_in,clock_out').gte('clock_in', input.from + 'T00:00:00-05:00').lte('clock_in', input.to + 'T23:59:59-04:00').order('clock_in');
      const rows = (data ?? []).map((r: any) => ({ ...r, hours: r.clock_out ? +((new Date(r.clock_out).getTime() - new Date(r.clock_in).getTime()) / 3600000).toFixed(2) : null }));
      return { entries: rows, total_hours: +rows.reduce((a: number, r: any) => a + (r.hours ?? 0), 0).toFixed(2) };
    }
    case 'get_policy': {
      const { data } = await s.from('policy_settings').select('points_expire_months,yellow_min,red_min,probation_trigger_points,probation_months,note_deadline_working_days').eq('id', 1).single();
      return data;
    }
    case 'file_appeal': {
      const ref = String(input.target_ref ?? '').trim().toUpperCase(); let type = 'other'; let id: string | null = null;
      if (ref.startsWith('ATT-')) { const { data } = await s.from('attendance_incidents').select('id').eq('ref_no', ref).maybeSingle(); if (!data) return { error: 'No attendance entry with that reference belongs to this employee.' }; type = 'attendance_incident'; id = data.id; }
      else if (ref.startsWith('DSC-')) { const { data } = await s.from('discipline_actions').select('id').eq('ref_no', ref).maybeSingle(); if (!data) return { error: 'No notice with that reference was found.' }; type = 'discipline_action'; id = data.id; }
      const { data, error } = await s.from('appeals').insert({ employee_id: emp.id, target_type: type, target_id: id, reason: String(input.reason ?? ''), filed_via: 'jobot' }).select('ref_no').single();
      return error ? { error: error.message } : { filed: true, appeal_ref: data.ref_no, note: 'Sent to management for review. The employee will be notified of the decision.' };
    }
    case 'request_time_off': {
      const { data, error } = await s.from('time_off_requests').insert({ employee_id: emp.id, leave_type: input.leave_type, start_date: input.start_date, end_date: input.end_date, hours: input.hours, reason: input.reason ?? null }).select('ref_no').single();
      return error ? { error: error.message } : { submitted: true, request_ref: data.ref_no, status: 'pending management approval' };
    }
    case 'request_form': {
      const { data, error } = await s.from('form_requests').insert({ employee_id: emp.id, form_type: input.form_type, details: input.details ?? null }).select('ref_no').single();
      return error ? { error: error.message } : { submitted: true, request_ref: data.ref_no };
    }
    case 'report_absence': {
      const { error } = await s.rpc('report_absence', { p_date: input.date, p_reason: input.reason ?? '' });
      return error ? { error: error.message } : { reported: true, note: 'An excuse note is due within the policy deadline. Upload it on the Attendance page.' };
    }
  }
  return { error: 'unknown tool' };
}

function fallback(msg: string, status: any) {
  const m = msg.toLowerCase();
  if (/point|standing|status|color|green|yellow|red/.test(m)) return `You currently have ${Number(status.points).toFixed(1)} active attendance point(s) and are in ${status.standing} standing.${status.next_points_expire ? ` Your next points expire on ${fmtDate(status.next_points_expire)}.` : ''}${status.on_probation ? ` You are on probation with ${status.probation_days_left} days left.` : ''}`;
  if (/pto|vacation|sick|balance|time off/.test(m)) return 'Your balances are on your dashboard, and you can request time off under Time off.';
  return 'JOBot\'s AI service is not switched on yet, so I can only share basic facts right now. Try asking about your points or standing, or use the menu to request time off, upload an excuse note, request a form, or file an appeal.';
}

export async function POST(req: NextRequest) {
  const c = await ctx();
  if (!c || c.role !== 'employee' || !c.emp) return NextResponse.json({ error: 'Employee login required.' }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const message = String(body.message ?? '').trim().slice(0, 2000);
  if (!message) return NextResponse.json({ error: 'Empty message.' }, { status: 400 });
  const { s, emp } = c;

  // cost and abuse guard: per-employee limits (counted from stored messages, so they hold across server instances)
  const since = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const [{ count: lastHour }, { count: lastDay }] = await Promise.all([
    s.from('jobot_messages').select('id', { count: 'exact', head: true }).eq('employee_id', emp.id).eq('role', 'user').gt('created_at', since(1)),
    s.from('jobot_messages').select('id', { count: 'exact', head: true }).eq('employee_id', emp.id).eq('role', 'user').gt('created_at', since(24))]);
  if ((lastHour ?? 0) >= 30 || (lastDay ?? 0) >= 120) return NextResponse.json({ reply: 'You have reached the message limit for now. Please try again later, or use the menu options.' });

  const { data: hist } = await s.from('jobot_messages').select('role,content').eq('employee_id', emp.id).order('created_at', { ascending: false }).limit(16);
  const history = (hist ?? []).reverse();
  await s.from('jobot_messages').insert({ employee_id: emp.id, role: 'user', content: message });

  const status = await runTool(c, 'get_my_status', {});
  let reply = '';
  if (!process.env.ANTHROPIC_API_KEY) {
    reply = fallback(message, status);
  } else {
    try {
      const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
      const system = `You are JOBot, the employee assistant for Shuda Enterprises LLC. You help ${emp.first_name} (${emp.emp_no}) understand their employment records and use the portal. Today is ${todayET()} (Eastern time).
Rules:
- Use tools for facts about this employee. Never guess points, dates, balances or policy. If a tool returns nothing, say so.
- You never make or promise decisions. Appeals, time off, excuse notes and forms are decided by the owner. You can only file the request and tell the employee what happens next.
- Before filing an appeal, time-off request, or absence report, confirm the details with the employee in one short message, then call the tool.
- Do not give legal, medical, tax or immigration advice. For those, say to consult a qualified professional or ask management.
- Never ask for or accept Social Security numbers, bank account numbers, or passwords. If the employee types one, tell them not to share it here.
- Conversations are visible to management. Say so if the employee asks about privacy.
- Be brief, plain, and kind. Excuse notes are due within the policy deadline (see get_policy) or the day is charged as unexcused.
Quick facts: ${JSON.stringify(status)}`;
      const messages: any[] = history.map((h: any) => ({ role: h.role, content: h.content }));
      while (messages.length && messages[0].role !== 'user') messages.shift();
      messages.push({ role: 'user', content: message });
      for (let i = 0; i < 6; i++) {
        const r: any = await client.messages.create({ model: MODEL, max_tokens: 900, system, tools: TOOLS, messages });
        const text = r.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n').trim();
        if (r.stop_reason !== 'tool_use') { reply = text; break; }
        messages.push({ role: 'assistant', content: r.content });
        const results: any[] = [];
        for (const b of r.content.filter((x: any) => x.type === 'tool_use')) {
          let out: any; try { out = await runTool(c, b.name, b.input ?? {}); } catch (e: any) { out = { error: String(e?.message ?? e) }; }
          results.push({ type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(out).slice(0, 8000) });
        }
        messages.push({ role: 'user', content: results });
      }
      if (!reply) reply = 'I could not finish that. Please try again or use the menu.';
    } catch (e: any) {
      reply = 'JOBot is having trouble right now. Please use the menu options, or try again in a few minutes.';
    }
  }
  await s.from('jobot_messages').insert({ employee_id: emp.id, role: 'assistant', content: reply });
  return NextResponse.json({ reply });
}
