import { fq } from "./kit";

function niceStep(max: number, ticks = 4) {
  if (max <= 0) return 1;
  const raw = max / ticks;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw)!;
}
const short = (v: number) => (Math.abs(v) >= 1e6 ? +(v / 1e6).toFixed(2) + "M" : Math.abs(v) >= 1e3 ? +(v / 1e3).toFixed(1) + "k" : +v.toFixed(2) + "");

interface Series { name: string; values: number[]; color: string; kind: "bar" | "line" }

/** Months on x; bars and lines on one shared y scale. */
export function ComboChart({ labels, series, height = 260, label }: { labels: string[]; series: Series[]; height?: number; label: string }) {
  const W = 800, H = height, L = 62, R = 14, T = 12, B = 28;
  const n = Math.max(labels.length, 1);
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const x = (k: number) => L + ((k + 0.5) * (W - L - R)) / n;
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const bars = series.filter((s) => s.kind === "bar");
  const bw = Math.max(3, (((W - L - R) / n) * 0.7) / Math.max(1, bars.length));
  const every = Math.ceil(n / 12);
  const ticks = [];
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);
  return (
    <>
      <div className="legend">{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--line)" /><text x={L - 6} y={y(v) + 4} textAnchor="end">{short(v)}</text></g>)}
        {bars.map((s, bi) => s.values.map((v, k) => (
          <rect key={s.name + k} x={x(k) - (bw * bars.length) / 2 + bi * bw} y={y(Math.max(0, v))} width={bw - 1} height={Math.max(0, y(0) - y(Math.max(0, v)))} fill={s.color} opacity={0.8}>
            <title>{`${labels[k]} · ${s.name}: ${fq(v)}`}</title>
          </rect>
        )))}
        {series.filter((s) => s.kind === "line").map((s) => (
          <g key={s.name}>
            <polyline fill="none" stroke={s.color} strokeWidth={2} points={s.values.map((v, k) => `${x(k)},${y(v)}`).join(" ")} />
            {s.values.length > 0 && <circle cx={x(s.values.length - 1)} cy={y(s.values[s.values.length - 1])} r={3.5} fill={s.color} />}
          </g>
        ))}
        {labels.map((l, k) => (k % every === 0 ? <text key={k} x={x(k)} y={H - 8} textAnchor="middle">{l}</text> : null))}
      </svg>
    </>
  );
}

export function BarChart({ labels, values, unit, note }: { labels: string[]; values: number[]; unit: string; note?: string }) {
  return (
    <>
      <ComboChart labels={labels} label={`Monthly ${unit}`} series={[{ name: `${unit} per month`, values, color: "var(--accent)", kind: "bar" }]} height={220} />
      {note && <p className="note">{note}</p>}
    </>
  );
}
