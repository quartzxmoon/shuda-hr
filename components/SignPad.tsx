'use client';
import { useEffect, useRef } from 'react';

export default function SignPad() {
  const ref = useRef<HTMLCanvasElement>(null); const hid = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const c = ref.current!; const ctx = c.getContext('2d')!; const r = c.getBoundingClientRect(); c.width = r.width * 2; c.height = r.height * 2; ctx.scale(2, 2);
    ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.strokeStyle = '#0B1220'; let drawing = false;
    const pos = (e: PointerEvent) => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    const down = (e: PointerEvent) => { drawing = true; const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); c.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => { if (!drawing) return; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); };
    const up = () => { if (!drawing) return; drawing = false; hid.current!.value = c.toDataURL('image/png'); };
    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up);
    return () => { c.removeEventListener('pointerdown', down); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); };
  }, []);
  const clear = () => { const c = ref.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); hid.current!.value = ''; };
  return (<div><label>Draw your signature (optional, finger or mouse)</label><canvas ref={ref} className="sig" /><input type="hidden" name="signature" ref={hid} />
    <button type="button" className="alt sm" onClick={clear} style={{ marginTop: 6 }}>Clear</button></div>);
}
