'use client';
import { useEffect, useRef, useState } from 'react';

type M = { role: 'user' | 'assistant'; content: string };
export default function JobotChat({ initial }: { initial: M[] }) {
  const [msgs, setMsgs] = useState<M[]>(initial); const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs, busy]);
  async function send(e: React.FormEvent) {
    e.preventDefault(); const t = text.trim(); if (!t || busy) return; setText(''); setBusy(true); setMsgs((m) => [...m, { role: 'user', content: t }]);
    try { const r = await fetch('/api/jobot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: t }) }); const j = await r.json(); setMsgs((m) => [...m, { role: 'assistant', content: j.reply ?? j.error ?? 'Something went wrong.' }]); }
    catch { setMsgs((m) => [...m, { role: 'assistant', content: 'Connection problem. Please try again.' }]); } finally { setBusy(false); }
  }
  return (<div className="card"><div className="chat">
    {msgs.length === 0 && <div className="bubble assistant">Hi, I'm JOBot. Ask me about your points, standing, time off balances, or timecards. I can also file an appeal, request time off or a form, or report an absence for you. Management reviews every request and appeal.</div>}
    {msgs.map((m, i) => <div key={i} className={`bubble ${m.role}`}>{m.content}</div>)}{busy && <div className="bubble assistant muted">JOBot is thinking...</div>}<div ref={end} /></div>
    <form onSubmit={send} className="row" style={{ marginTop: 12 }}><div style={{ flex: 5 }}><input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask JOBot anything about your employment..." maxLength={2000} /></div><div><button disabled={busy}>Send</button></div></form>
    <p className="small muted">JOBot is an AI assistant. It does not make decisions and can make mistakes. Do not share Social Security numbers, bank details or passwords. Chats are visible to management.</p></div>);
}
