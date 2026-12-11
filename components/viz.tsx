'use client';
import { Fragment, useEffect, useRef, useState } from 'react';

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Counts up to a number once on mount. */
export function CountUp({ to, decimals = 0, suffix = '', ms = 900 }: { to: number; decimals?: number; suffix?: string; ms?: number }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (reduced()) { setV(to); return; }
    let raf = 0; const t0 = performance.now();
    const tick = (t: number) => { const p = Math.min(1, (t - t0) / ms); setV(to * (1 - Math.pow(1 - p, 3))); if (p < 1) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [to, ms]);
  return <>{v.toFixed(decimals)}{suffix}</>;
}

/** Animated circular gauge. value/max drives the arc. */
export function Ring({ value, max, size = 150, stroke = 13, color = 'var(--accent)', big, small, track = 'var(--mist)' }:
  { value: number; max: number; size?: number; stroke?: number; color?: string; big?: React.ReactNode; small?: string; track?: string }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, max > 0 ? value / max : 0));
  const [off, setOff] = useState(c);
  useEffect(() => { const id = setTimeout(() => setOff(c * (1 - frac)), 60); return () => clearTimeout(id); }, [c, frac]);
  return (
    <div className="ring" style={{ width: size, height: size, ['--ringglow' as any]: color }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${small ?? ''} ${Math.round(frac * 100)} percent`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle className="arc" cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={off} />
      </svg>
      <div className="mid"><b>{big}</b>{small && <span>{small}</span>}</div>
    </div>
  );
}

export function ProgressBar({ frac, color }: { frac: number; color?: string }) {
  const [w, setW] = useState(0);
  useEffect(() => { const id = setTimeout(() => setW(Math.max(0, Math.min(1, frac)) * 100), 60); return () => clearTimeout(id); }, [frac]);
  return <div className="pbar"><i style={{ width: `${w}%`, background: color }} /></div>;
}

export function Meter({ value, max, color }: { value: number; max: number; color?: string }) {
  const f = max > 0 ? Math.min(1, value / max) : 0;
  const col = color ?? (f >= 1 ? 'var(--red)' : f >= 0.75 ? 'var(--yellow)' : 'var(--green)');
  return <div className="meter"><i style={{ width: `${f * 100}%`, background: col }} /></div>;
}

type Datum = { label: string; value: number; color?: string };

export function BarChart({ data, height = 190, unit = '' }: { data: Datum[]; height?: number; unit?: string }) {
  const W = 560, padL = 28, padB = 24, padT = 10, H = height;
  const mx = Math.max(1, ...data.map((d) => d.value));
  const top = Math.ceil(mx / (mx > 8 ? 4 : 1)) * (mx > 8 ? 4 : 1), step = (W - padL) / Math.max(1, data.length);
  const ticks = [0, 0.5, 1].map((t) => Math.round(top * t * 10) / 10);
  const [hov, setHov] = useState<number | null>(null);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="img">
      <g className="grid">{ticks.map((t) => { const y = padT + (H - padB - padT) * (1 - t / top); return <g key={t}><line x1={padL} x2={W} y1={y} y2={y} /><text x={padL - 5} y={y + 3} textAnchor="end">{t}</text></g>; })}</g>
      {data.map((d, i) => {
        const h = (H - padB - padT) * (d.value / top), x = padL + i * step + step * 0.18, w = step * 0.64, y = H - padB - h;
        return (<g key={i} onMouseEnter={() => setHov(i)} onMouseLeave={() => setHov(null)}>
          <rect className="bar" x={x} y={y} width={w} height={Math.max(0, h)} rx={5} fill={d.color ?? 'var(--chart1)'} opacity={hov === null || hov === i ? 1 : 0.55} style={{ animationDelay: `${i * 40}ms`, transformBox: 'fill-box' }} />
          <text x={x + w / 2} y={H - 8} textAnchor="middle">{d.label}</text>
          {hov === i && <text x={x + w / 2} y={y - 5} textAnchor="middle" style={{ fill: 'var(--ink)', fontWeight: 700, fontSize: 11 }}>{d.value}{unit}</text>}
        </g>);
      })}
    </svg>
  );
}

export function LineChart({ labels, series, height = 200 }: { labels: string[]; series: { name: string; color: string; points: number[] }[]; height?: number }) {
  const W = 560, padL = 30, padB = 24, padT = 12, H = height;
  const mx = Math.max(1, ...series.flatMap((s) => s.points)); const top = Math.ceil(mx);
  const n = Math.max(2, labels.length), dx = (W - padL - 10) / (n - 1);
  const X = (i: number) => padL + i * dx, Y = (v: number) => padT + (H - padB - padT) * (1 - v / top);
  const ref = useRef<SVGSVGElement>(null); const [on, setOn] = useState(false);
  useEffect(() => { const id = setTimeout(() => setOn(true), 60); return () => clearTimeout(id); }, []);
  return (
    <svg ref={ref} className="chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="img">
      <defs>{series.map((s, k) => (<linearGradient key={k} id={`lg${k}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={s.color} stopOpacity=".35" /><stop offset="1" stopColor={s.color} stopOpacity="0" /></linearGradient>))}</defs>
      <g className="grid">{[0, 0.5, 1].map((t) => { const y = padT + (H - padB - padT) * (1 - t); return <g key={t}><line x1={padL} x2={W} y1={y} y2={y} /><text x={padL - 5} y={y + 3} textAnchor="end">{Math.round(top * t * 10) / 10}</text></g>; })}</g>
      {labels.map((l, i) => (i % Math.ceil(n / 8) === 0 ? <text key={i} x={X(i)} y={H - 8} textAnchor="middle">{l}</text> : null))}
      {series.map((s, k) => {
        const d = s.points.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
        const area = `${d} L${X(s.points.length - 1)},${H - padB} L${X(0)},${H - padB} Z`;
        return (<g key={k}>
          <path d={area} fill={`url(#lg${k})`} opacity={on ? 1 : 0} style={{ transition: 'opacity 1.2s .3s' }} />
          <path d={d} fill="none" stroke={s.color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray={1} strokeDashoffset={on ? 0 : 1} style={{ transition: 'stroke-dashoffset 1.4s cubic-bezier(.22,1,.36,1)' }} />
          {s.points.map((v, i) => <circle key={i} cx={X(i)} cy={Y(v)} r={3} fill={s.color} opacity={on ? 1 : 0} style={{ transition: `opacity .4s ${0.6 + i * 0.04}s` }}><title>{`${s.name}: ${v}`}</title></circle>)}
        </g>);
      })}
    </svg>
  );
}

export function Donut({ data, size = 160, center }: { data: Datum[]; size?: number; center?: React.ReactNode }) {
  const total = data.reduce((a, d) => a + d.value, 0) || 1, stroke = 22, r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const [on, setOn] = useState(false); useEffect(() => { const id = setTimeout(() => setOn(true), 60); return () => clearTimeout(id); }, []);
  let acc = 0;
  return (
    <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
      <div className="ring" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--mist)" strokeWidth={stroke} />
          {data.map((d, i) => { const len = (d.value / total) * c, off = -acc; acc += len; return (
            <circle key={i} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={d.color ?? 'var(--chart1)'} strokeWidth={stroke} strokeDasharray={`${on ? len : 0} ${c}`} strokeDashoffset={off} style={{ transition: `stroke-dasharray 1s ${i * 0.15}s` }}><title>{`${d.label}: ${d.value}`}</title></circle>); })}
        </svg>
        <div className="mid">{center}</div>
      </div>
      <div className="legend" style={{ flexDirection: 'column', gap: 6 }}>{data.map((d, i) => <span key={i}><i style={{ background: d.color }} />{d.label} <b style={{ color: 'var(--ink)' }}>{d.value}</b></span>)}</div>
    </div>
  );
}

export function Heatmap({ rows, cols, values }: { rows: string[]; cols: string[]; values: number[][] }) {
  const mx = Math.max(1, ...values.flat());
  return (
    <div className="heat" style={{ gridTemplateColumns: `90px repeat(${cols.length},1fr)` }}>
      <div />{cols.map((c) => <div key={c} style={{ color: 'var(--slate)' }}>{c}</div>)}
      {rows.map((r, i) => (<Fragment key={r}>
        <div style={{ justifyContent: 'start', color: 'var(--slate)' }}>{r}</div>
        {cols.map((c, j) => { const v = values[i]?.[j] ?? 0; return <div key={r + c} title={`${r} ${c}: ${v}`} style={{ background: v ? `color-mix(in srgb,var(--chart1) ${Math.round(18 + 70 * (v / mx))}%,transparent)` : 'var(--mist)' }}>{v || ''}</div>; })}
      </Fragment>))}
    </div>
  );
}

export function Sparkline({ points, color = 'var(--chart1)', w = 110, h = 30 }: { points: number[]; color?: string; w?: number; h?: number }) {
  const mx = Math.max(1, ...points), n = Math.max(2, points.length);
  const d = points.map((v, i) => `${i ? 'L' : 'M'}${(i * (w - 4)) / (n - 1) + 2},${h - 3 - (h - 6) * (v / mx)}`).join(' ');
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}><path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
