/**
 * Static, lightweight night-road-and-truck picture (SVG + CSS, no three.js).
 * Shown while the 3D chunk loads, when WebGL is unavailable, or if the 3D scene fails.
 * The lane dashes move slowly unless the user prefers reduced motion.
 */
export default function Hero3DFallback({ className = '', dir = 'ltr' }: { className?: string; dir?: 'ltr' | 'rtl' }) {
  const flip = dir === 'rtl';
  return (
    <div className={`absolute inset-0 overflow-hidden ${className}`} style={{ background: '#06070b' }} aria-hidden="true">
      <style>{`
        @keyframes oc-h3d-dash { to { stroke-dashoffset: -64; } }
        .oc-h3d-dash { animation: oc-h3d-dash 1.1s linear infinite; }
        @media (prefers-reduced-motion: reduce) { .oc-h3d-dash { animation: none; } }
      `}</style>
      <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" style={flip ? { transform: 'scaleX(-1)' } : undefined}>
        <defs>
          <linearGradient id="oc-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#04050a" />
            <stop offset="0.48" stopColor="#140a0c" />
            <stop offset="0.6" stopColor="#4a1d0c" />
            <stop offset="0.62" stopColor="#1a0d0b" />
            <stop offset="1" stopColor="#07070a" />
          </linearGradient>
          <radialGradient id="oc-glow">
            <stop offset="0" stopColor="#ffd7a0" stopOpacity="1" />
            <stop offset="0.25" stopColor="#ff9a3c" stopOpacity="0.45" />
            <stop offset="1" stopColor="#ff7a20" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="oc-head">
            <stop offset="0" stopColor="#ffffff" />
            <stop offset="0.3" stopColor="#ffe9c8" stopOpacity="0.6" />
            <stop offset="1" stopColor="#ffd9a0" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="oc-road" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#1a1416" />
            <stop offset="1" stopColor="#0b0b0e" />
          </linearGradient>
          <linearGradient id="oc-cab" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#a8241b" />
            <stop offset="1" stopColor="#5a100e" />
          </linearGradient>
          <linearGradient id="oc-box" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#7d1914" />
            <stop offset="1" stopColor="#3a0b09" />
          </linearGradient>
          <pattern id="oc-ribs" width="14" height="10" patternUnits="userSpaceOnUse">
            <rect width="14" height="10" fill="url(#oc-box)" />
            <rect width="4" height="10" fill="#000" opacity="0.22" />
          </pattern>
          <clipPath id="oc-logo-clip">
            <circle cx="-120" cy="128" r="78" />
          </clipPath>
        </defs>
        <rect width="1600" height="900" fill="url(#oc-sky)" />
        {/* skyline */}
        <path d="M0 560 L0 500 L60 500 L60 470 L130 470 L130 520 L210 520 L210 450 L260 450 L260 530 L360 530 L360 490 L430 490 L430 545 L1600 545 L1600 480 L1530 480 L1530 520 L1440 520 L1440 455 L1380 455 L1380 530 L1290 530 L1290 500 L1200 500 L1200 548 Z" fill="#08080b" />
        {[...Array(40)].map((_, i) => (
          <circle key={i} cx={(i * 397) % 1600} cy={470 + ((i * 53) % 80)} r={2 + (i % 4)} fill={i % 3 ? '#ffb25c' : '#fff1d6'} opacity={0.35 + (i % 5) * 0.1} />
        ))}
        {/* road in perspective */}
        <path d="M770 548 L830 548 L1600 900 L0 900 Z" fill="url(#oc-road)" />
        <path d="M790 548 L120 900" stroke="#d9a531" strokeWidth="5" opacity="0.6" />
        <path d="M810 548 L1480 900" stroke="#e9e4d8" strokeWidth="5" opacity="0.5" />
        <path className="oc-h3d-dash" d="M800 548 L800 900" stroke="#e9e4d8" strokeWidth="6" strokeDasharray="28 36" opacity="0.6" />
        {/* lamps and their reflections */}
        {[
          [300, 300, 1],
          [560, 430, 0.6],
          [690, 500, 0.4],
          [1300, 300, 1],
          [1040, 430, 0.6],
          [910, 500, 0.4],
        ].map(([x, y, s], i) => (
          <g key={i}>
            <line x1={x} y1={y} x2={x + (x < 800 ? -40 : 40) * s} y2={548 + (352 * (1 - s)) / 2 + 200 * s} stroke="#16161a" strokeWidth={6 * s} />
            <circle cx={x} cy={y} r={120 * s} fill="url(#oc-glow)" />
            <ellipse cx={x} cy={900 - (y - 200) * 0.4} rx={30 * s} ry={140 * s} fill="url(#oc-glow)" opacity="0.55" />
          </g>
        ))}
        {/* truck silhouette (container + cab-over) */}
        <g transform="translate(980 420)">
          <polygon points="-360,40 120,10 120,250 -360,215" fill="url(#oc-ribs)" />
          {/* company logo (round badge); counter-flipped in RTL so the text never mirrors */}
          <g transform={flip ? 'matrix(-1 0 0 1 -240 0)' : undefined}>
            <circle cx="-120" cy="128" r="86" fill="#d4af37" opacity="0.9" />
            <image href={`${import.meta.env.BASE_URL}logo.png`} x="-202" y="46" width="164" height="164" clipPath="url(#oc-logo-clip)" />
          </g>
          <polygon points="120,10 300,40 300,300 120,280" fill="url(#oc-cab)" />
          <polygon points="140,40 290,62 290,150 140,135" fill="#07080c" />
          <rect x="170" y="190" width="100" height="60" fill="#0d0d10" />
          {[0, 1, 2, 3].map((i) => (
            <rect key={i} x="172" y={196 + i * 14} width="96" height="4" fill="#c9c9cf" />
          ))}
          <circle cx="150" cy="270" r="60" fill="url(#oc-head)" />
          <circle cx="285" cy="285" r="60" fill="url(#oc-head)" />
          {[-300, -230, 40, 90, 230].map((x, i) => (
            <circle key={i} cx={x} cy={i < 2 ? 240 : 295} r="34" fill="#0b0b0d" stroke="#2a2a30" strokeWidth="6" />
          ))}
          <path d="M290 300 L900 520 L-200 520 Z" fill="url(#oc-head)" opacity="0.18" />
        </g>
        <rect width="1600" height="900" fill="url(#oc-sky)" opacity="0.12" />
      </svg>
    </div>
  );
}
