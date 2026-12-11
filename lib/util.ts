export const TZ = 'America/New_York';
export function todayET(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
export function fmtDate(d?: string | null) {
  if (!d) return '-';
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
}
export function fmtTime(t?: string | null) {
  if (!t) return '-';
  return new Date(t).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
export function daysBetween(a: string, b: string) {
  const A = Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
  const B = Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10));
  return Math.round((B - A) / 86400000);
}
export function hoursBetween(a: string, b?: string | null) {
  const end = b ? new Date(b).getTime() : Date.now();
  return Math.max(0, (end - new Date(a).getTime()) / 3600000);
}
export function fmtHours(h: number) { return h.toFixed(2); }
export function weekStart(d: string) {
  const dt = new Date(d + 'T00:00:00Z'); const dow = (dt.getUTCDay() + 6) % 7;
  dt.setUTCDate(dt.getUTCDate() - dow); return dt.toISOString().slice(0, 10);
}
export const LEAVE_LABEL: Record<string, string> = { pto: 'PTO', vacation: 'Vacation', sick: 'Sick', other_excused: 'Other excused' };
export const STATUS_LABEL: Record<string, string> = {
  assessed: 'Assessed', pending_note: 'Awaiting note', note_submitted: 'Note under review', excused: 'Excused', voided: 'Voided',
};
export function str(fd: FormData, k: string) { return String(fd.get(k) ?? '').trim(); }
export function errMsg(e: any) { return encodeURIComponent(String(e?.message ?? e).replace(/^.*?:\s*/, '').slice(0, 200)); }
export async function sha256Hex(buf: ArrayBuffer | Uint8Array) {
  const d = await crypto.subtle.digest('SHA-256', buf as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export function renderTemplate(html: string, vars: Record<string, string>) {
  return html.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (k in vars ? escapeHtml(vars[k]) : ''));
}
export function escapeHtml(s: string) { return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)); }
export function stripScripts(html: string) { return html.replace(/<\/?(script|iframe|object|embed|style|link|meta)[^>]*>/gi, '').replace(/\son\w+="[^"]*"/gi, ''); }
export function addDays(d: string, n: number) { const dt = new Date(d + 'T00:00:00Z'); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); }
export function dowLabel(d: string, long = false) { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: long ? 'long' : 'short', month: 'short', day: 'numeric' }); }
export function hm(t?: string | null) { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}${m ? ':' + String(m).padStart(2, '0') : ''}${h < 12 ? 'a' : 'p'}`; }
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
