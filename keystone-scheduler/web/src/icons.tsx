/** Small P6-style toolbar icons (16×16, drawn with simple strokes/fills). */
import React from 'react';

const B = '#2f6db5'; // blue
const G = '#3a9a4b'; // green
const R = '#d2483c'; // red
const Y = '#e0a526'; // amber
const K = '#4a5262'; // dark grey

const P: Record<string, React.ReactNode> = {
  print: (
    <>
      <rect x="4" y="1.5" width="8" height="4" fill="#fff" stroke={K} />
      <rect x="1.5" y="5.5" width="13" height="6" rx="1" fill="#c9d1dc" stroke={K} />
      <rect x="4" y="9.5" width="8" height="5" fill="#fff" stroke={K} />
      <path d="M5.5 11.5h5M5.5 13h4" stroke={K} />
    </>
  ),
  preview: (
    <>
      <path d="M2.5 1.5h7l3 3v10h-10z" fill="#fff" stroke={K} />
      <circle cx="7" cy="8" r="2.6" fill="#dbe9f8" stroke={B} strokeWidth="1.3" />
      <path d="M9 10l3 3" stroke={B} strokeWidth="1.8" />
    </>
  ),
  table: (
    <>
      <rect x="1.5" y="2.5" width="13" height="11" fill="#fff" stroke={K} />
      <path d="M1.5 5.5h13M1.5 8.5h13M1.5 11h13M6 2.5v11" stroke={K} />
      <rect x="2" y="3" width="12" height="2.3" fill={B} opacity=".55" />
    </>
  ),
  gantt: (
    <>
      <rect x="1.5" y="1.5" width="13" height="13" fill="#fff" stroke={K} />
      <rect x="3" y="3.5" width="6" height="2.2" fill={B} />
      <rect x="6" y="7" width="6" height="2.2" fill={R} />
      <rect x="9" y="10.5" width="4" height="2.2" fill={G} />
    </>
  ),
  network: (
    <>
      <rect x="1" y="2" width="5" height="4" fill="#fff" stroke={K} />
      <rect x="10" y="2" width="5" height="4" fill="#fff" stroke={K} />
      <rect x="5.5" y="10" width="5" height="4" fill="#fff" stroke={K} />
      <path d="M6 4h4M3.5 6v6h2M12.5 6v6h-2" stroke={B} />
    </>
  ),
  trace: (
    <>
      <rect x="1" y="2" width="5" height="3" fill={B} />
      <rect x="6" y="7" width="5" height="3" fill={R} />
      <rect x="10" y="12" width="5" height="3" fill={G} />
      <path d="M3.5 5v3.5H6M8.5 10v3.5H10" stroke={K} fill="none" />
    </>
  ),
  usage: (
    <>
      <path d="M1.5 14.5h13" stroke={K} />
      <rect x="2.5" y="9" width="2.4" height="5.5" fill={G} />
      <rect x="6" y="5" width="2.4" height="9.5" fill={G} />
      <rect x="9.5" y="7" width="2.4" height="7.5" fill={G} />
      <path d="M2 8l4-4 4 2 4-4" stroke={R} fill="none" />
    </>
  ),
  details: (
    <>
      <rect x="1.5" y="1.5" width="13" height="13" fill="#fff" stroke={K} />
      <rect x="2" y="2" width="12" height="5" fill="#dbe9f8" />
      <path d="M1.5 7.5h13" stroke={K} />
      <rect x="3" y="9" width="4" height="1.4" fill={B} />
      <rect x="3" y="11.5" width="7" height="1.4" fill={B} />
    </>
  ),
  bars: (
    <>
      <rect x="1.5" y="2.5" width="9" height="3" fill={B} />
      <rect x="4.5" y="7" width="10" height="3" fill={G} />
      <rect x="2.5" y="11.5" width="6" height="2" fill={Y} />
    </>
  ),
  columns: (
    <>
      <rect x="1.5" y="2.5" width="13" height="11" fill="#fff" stroke={K} />
      <path d="M5.8 2.5v11M10.2 2.5v11" stroke={K} />
      <rect x="6.2" y="3" width="3.6" height="10" fill={B} opacity=".6" />
    </>
  ),
  timescale: (
    <>
      <rect x="1.5" y="3.5" width="13" height="9" fill="#fff" stroke={K} />
      <path d="M1.5 7h13M5 7v5.5M8 7v5.5M11 7v5.5" stroke={K} />
      <path d="M3 5.2h10" stroke={B} strokeWidth="1.4" />
    </>
  ),
  filter: <path d="M1.5 2.5h13l-5 6v5l-3 1.5v-6.5z" fill="#dbe9f8" stroke={B} strokeLinejoin="round" />,
  groupsort: (
    <>
      <rect x="1.5" y="2" width="8" height="2.4" fill={B} />
      <rect x="3.5" y="6.5" width="6" height="2.4" fill={B} opacity=".6" />
      <rect x="3.5" y="11" width="6" height="2.4" fill={B} opacity=".6" />
      <path d="M12.5 3v10M10.5 11l2 2.2 2-2.2" stroke={K} fill="none" />
    </>
  ),
  hash: <text x="8" y="12.5" textAnchor="middle" fontSize="12" fontWeight="700" fill={K} fontFamily="Arial">#</text>,
  layouts: (
    <>
      <rect x="1.5" y="1.5" width="13" height="13" fill="#fff" stroke={K} />
      <path d="M1.5 5h13M6.5 5v9.5" stroke={K} />
      <rect x="7.5" y="7" width="5" height="1.6" fill={B} />
      <rect x="7.5" y="10" width="4" height="1.6" fill={R} />
    </>
  ),
  schedule: (
    <>
      <circle cx="8" cy="8.5" r="6" fill="#fff" stroke={K} />
      <path d="M8 4.5v4l3 2" stroke={R} strokeWidth="1.5" fill="none" />
      <path d="M6 1h4" stroke={K} strokeWidth="1.5" />
    </>
  ),
  level: (
    <>
      <path d="M1.5 14.5h13" stroke={K} />
      <rect x="2" y="6" width="3" height="8.5" fill={G} />
      <rect x="6.5" y="6" width="3" height="8.5" fill={G} />
      <rect x="11" y="6" width="3" height="8.5" fill={G} />
      <path d="M1 5.5h14" stroke={R} strokeDasharray="2 1.2" />
    </>
  ),
  progress: (
    <>
      <rect x="1.5" y="5" width="13" height="5" fill="#fff" stroke={K} />
      <rect x="2" y="5.5" width="7.5" height="4" fill={G} />
      <path d="M10 1.5v13" stroke={B} strokeDasharray="1.6 1.2" strokeWidth="1.3" />
    </>
  ),
  period: (
    <>
      <rect x="1.5" y="2.5" width="13" height="12" fill="#fff" stroke={K} />
      <path d="M1.5 5.5h13" stroke={K} />
      <rect x="2" y="3" width="12" height="2.3" fill={R} opacity=".8" />
      <path d="M4 8h2M7 8h2M10 8h2M4 11h2M7 11h2" stroke={K} />
      <rect x="9.6" y="10.2" width="2.8" height="2.2" fill={B} />
    </>
  ),
  baseline: (
    <>
      <rect x="2" y="3" width="11" height="3.5" fill={B} />
      <rect x="3" y="7.5" width="11" height="2" fill={Y} />
      <rect x="2" y="11" width="7" height="3.5" fill={G} />
      <rect x="3" y="14" width="8" height="1.5" fill={Y} />
    </>
  ),
  resources: (
    <>
      <circle cx="5.5" cy="5" r="2.5" fill="#f1c9a5" stroke={K} />
      <path d="M1.5 14c0-3 1.8-5 4-5s4 2 4 5z" fill={B} />
      <circle cx="11.5" cy="5.5" r="2.2" fill="#f1c9a5" stroke={K} />
      <path d="M8.8 14c.2-2.6 1.3-4.3 2.7-4.3S14.3 11.4 14.5 14z" fill={G} />
    </>
  ),
  relationships: (
    <>
      <rect x="1" y="2.5" width="6" height="3" fill={B} />
      <rect x="9" y="10.5" width="6" height="3" fill={B} />
      <path d="M7 4h2.5v5" stroke={K} fill="none" />
      <path d="M8 8l1.5 2.3L11 8" fill={K} />
    </>
  ),
  codes: (
    <>
      <path d="M1.5 3.5h7l5 5-5 5h-7z" fill="#dbe9f8" stroke={B} />
      <circle cx="4.5" cy="8.5" r="1.3" fill={B} />
    </>
  ),
  notebook: (
    <>
      <rect x="3" y="1.5" width="10" height="13" fill="#fff8d6" stroke={K} />
      <path d="M5 5h6M5 7.5h6M5 10h4" stroke={K} />
      <path d="M2 4h2M2 7h2M2 10h2M2 13h2" stroke={R} strokeWidth="1.2" />
    </>
  ),
  zoomIn: (
    <>
      <circle cx="6.5" cy="6.5" r="4.5" fill="#fff" stroke={K} strokeWidth="1.3" />
      <path d="M10 10l4.5 4.5" stroke={K} strokeWidth="2" />
      <path d="M4.3 6.5h4.4M6.5 4.3v4.4" stroke={B} strokeWidth="1.4" />
    </>
  ),
  zoomOut: (
    <>
      <circle cx="6.5" cy="6.5" r="4.5" fill="#fff" stroke={K} strokeWidth="1.3" />
      <path d="M10 10l4.5 4.5" stroke={K} strokeWidth="2" />
      <path d="M4.3 6.5h4.4" stroke={B} strokeWidth="1.4" />
    </>
  ),
  zoomFit: (
    <>
      <circle cx="6.5" cy="6.5" r="4.5" fill="#fff" stroke={K} strokeWidth="1.3" />
      <path d="M10 10l4.5 4.5" stroke={K} strokeWidth="2" />
      <path d="M4 6.5h5M4 6.5l1.4-1.3M4 6.5l1.4 1.3M9 6.5L7.6 5.2M9 6.5L7.6 7.8" stroke={B} />
    </>
  ),
  dataDate: (
    <>
      <rect x="1.5" y="3.5" width="13" height="10" fill="#fff" stroke={K} />
      <path d="M8 1v15" stroke={B} strokeWidth="1.5" strokeDasharray="2 1.3" />
      <rect x="2.5" y="6" width="5" height="2.5" fill={G} />
      <rect x="9" y="9.5" width="4.5" height="2.5" fill={R} />
    </>
  ),
  expand: (
    <>
      <rect x="1.5" y="1.5" width="13" height="13" fill="#fff" stroke={K} />
      <path d="M4.5 8h7M8 4.5v7" stroke={K} strokeWidth="1.5" />
    </>
  ),
  collapse: (
    <>
      <rect x="1.5" y="1.5" width="13" height="13" fill="#fff" stroke={K} />
      <path d="M4.5 8h7" stroke={K} strokeWidth="1.5" />
    </>
  ),
  spotlight: (
    <>
      <path d="M2 2l4 4M14 2l-4 4" stroke={Y} strokeWidth="1.4" />
      <path d="M5 6h6l3 8.5H2z" fill="#fff4c7" stroke={Y} />
      <rect x="5.5" y="10.5" width="5" height="2.2" fill={B} />
    </>
  ),
  help: (
    <>
      <circle cx="8" cy="8" r="6.5" fill={Y} stroke="#b7811a" />
      <text x="8" y="12" textAnchor="middle" fontSize="10" fontWeight="700" fill="#fff" fontFamily="Arial">?</text>
    </>
  ),
  undo: <path d="M5 3L1.5 6.5 5 10M1.8 6.5H10a4.5 4.5 0 010 9H7" stroke={B} strokeWidth="1.6" fill="none" />,
  redo: <path d="M11 3l3.5 3.5L11 10M14.2 6.5H6a4.5 4.5 0 000 9h3" stroke={B} strokeWidth="1.6" fill="none" />,
  addAct: (
    <>
      <rect x="1" y="5" width="9" height="4" fill={B} />
      <path d="M12.5 9.5v6M9.5 12.5h6" stroke={G} strokeWidth="2" />
    </>
  ),
  addWbs: (
    <>
      <rect x="1.5" y="2" width="8" height="3" fill="#b78a2e" />
      <path d="M3 5v5h3" stroke={K} fill="none" />
      <rect x="6" y="8.5" width="4" height="3" fill="#d9b25d" />
      <path d="M12.5 9.5v6M9.5 12.5h6" stroke={G} strokeWidth="2" />
    </>
  ),
  del: <path d="M3 3l10 10M13 3L3 13" stroke={R} strokeWidth="2.2" />,
  cut: (
    <>
      <circle cx="4.5" cy="12" r="2.2" fill="none" stroke={K} strokeWidth="1.3" />
      <circle cx="11.5" cy="12" r="2.2" fill="none" stroke={K} strokeWidth="1.3" />
      <path d="M6 10.4L12 1.5M10 10.4L4 1.5" stroke={K} strokeWidth="1.3" />
    </>
  ),
  copy: (
    <>
      <rect x="1.5" y="1.5" width="8" height="10" fill="#fff" stroke={K} />
      <rect x="6.5" y="4.5" width="8" height="10" fill="#fff" stroke={K} />
      <path d="M8.5 8h4M8.5 10.5h4" stroke={B} />
    </>
  ),
  paste: (
    <>
      <rect x="2" y="2.5" width="10" height="12" rx="1" fill="#d9b25d" stroke="#8d6a1f" />
      <rect x="4.5" y="1" width="5" height="3" rx="1" fill="#fff" stroke={K} />
      <rect x="7" y="6.5" width="7.5" height="8.5" fill="#fff" stroke={K} />
    </>
  ),
  promote: <path d="M2 2.5v11M14 8H5M8.5 4.5L5 8l3.5 3.5" stroke={B} strokeWidth="1.6" fill="none" />,
  demote: <path d="M14 2.5v11M2 8h9M7.5 4.5L11 8l-3.5 3.5" stroke={B} strokeWidth="1.6" fill="none" />,
  moveUp: <path d="M8 2.5L3 8.5h3v5h4v-5h3z" fill={B} />,
  moveDown: <path d="M8 13.5L3 7.5h3v-5h4v5h3z" fill={B} />,
  back: <path d="M10.5 2.5L4.5 8l6 5.5" stroke={K} strokeWidth="2" fill="none" />,
  fwd: <path d="M5.5 2.5l6 5.5-6 5.5" stroke={K} strokeWidth="2" fill="none" />,
  drivPred: (
    <>
      <rect x="9" y="6" width="6" height="4" fill={R} />
      <path d="M8 8H2M4.8 5L1.8 8l3 3" stroke={R} strokeWidth="1.8" fill="none" />
    </>
  ),
  drivSucc: (
    <>
      <rect x="1" y="6" width="6" height="4" fill={R} />
      <path d="M8 8h6M11.2 5l3 3-3 3" stroke={R} strokeWidth="1.8" fill="none" />
    </>
  ),
  excel: (
    <>
      <rect x="1.5" y="1.5" width="13" height="13" rx="1.5" fill="#1f7a45" />
      <path d="M5 4.5l6 7M11 4.5l-6 7" stroke="#fff" strokeWidth="1.8" />
    </>
  ),
};

export function Icon(props: { name: string; size?: number }) {
  const s = props.size ?? 16;
  return (
    <svg width={s} height={s} viewBox="0 0 16 16" aria-hidden="true" style={{ display: 'block' }}>
      {P[props.name] ?? <rect x="2" y="2" width="12" height="12" fill="none" stroke={K} />}
    </svg>
  );
}
