import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import { HOTSPOTS, type ZoneId } from './layout';

/**
 * Hotspots: pulsing white dots at key spots of the active zone (click -> onHotspot(id), hover tooltip).
 * Data cards (VeloHub style): glassy cards anchored to a 3D spot with a thin leader line and a
 * pulsing dot, shown only in the active zone, fading in/out on zone change.
 * Cards only show the text the page passes in (real data only; nothing is invented here).
 */

export type WorldCard = {
  id: string;
  zone: string;
  anchor: [number, number, number];
  title: string;
  value?: string;
  sub?: string;
};

const CSS = `
.lw-dot{position:relative;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 2px 8px rgba(20,30,50,.35),0 0 0 3px rgba(212,175,55,.9);cursor:pointer;border:none;padding:0;transform:translate(-50%,-50%)}
.lw-dot::before{content:"";position:absolute;inset:-13px;border-radius:50%}
.lw-dot::after{content:"";position:absolute;inset:-3px;border-radius:50%;border:2px solid #fff;animation:lw-pulse 1.8s ease-out infinite}
.lw-dot.sm{width:10px;height:10px;box-shadow:0 1px 4px rgba(20,30,50,.35),0 0 0 2px rgba(113,22,18,.85);cursor:default}
@keyframes lw-pulse{0%{transform:scale(1);opacity:.9}100%{transform:scale(2.6);opacity:0}}
.lw-tip{position:absolute;left:50%;bottom:calc(100% + 10px);transform:translateX(-50%);white-space:nowrap;background:rgba(255,255,255,.96);color:#1d2330;font:600 12px/1.2 system-ui,sans-serif;padding:6px 10px;border-radius:8px;box-shadow:0 6px 18px rgba(20,30,50,.18);border-inline-start:3px solid #711612;pointer-events:none;opacity:0;transition:opacity .2s}
.lw-hs:hover .lw-tip,.lw-hs:focus-within .lw-tip{opacity:1}
.lw-wrap{transition:opacity .6s ease, transform .6s ease}
.lw-card{min-width:150px;max-width:220px;padding:10px 14px;border-radius:14px;background:rgba(255,255,255,.62);backdrop-filter:blur(10px) saturate(1.3);-webkit-backdrop-filter:blur(10px) saturate(1.3);border:1px solid rgba(255,255,255,.8);box-shadow:0 10px 30px rgba(30,45,70,.18);color:#1d2330;font-family:system-ui,sans-serif;transform:translate(-50%,-100%)}
.lw-card .t{font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#5b6475;font-weight:600}
.lw-card .v{font-size:22px;font-weight:700;color:#711612;margin-top:2px}
.lw-card .s{font-size:12px;color:#5b6475;margin-top:2px}
.lw-card .bar{height:2px;width:28px;background:#d4af37;border-radius:2px;margin-bottom:6px}
`;

function useStyle() {
  useEffect(() => {
    if (document.getElementById('lw-style')) return;
    const el = document.createElement('style');
    el.id = 'lw-style';
    el.textContent = CSS;
    document.head.appendChild(el);
  }, []);
}

/** Keeps items mounted for a fade-out after they leave the active zone. */
function useFade(active: boolean, ms = 600) {
  const [mounted, setMounted] = useState(active);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (active) {
      setMounted(true);
      const r = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(r);
    }
    setShown(false);
    const t = window.setTimeout(() => setMounted(false), ms);
    return () => window.clearTimeout(t);
  }, [active, ms]);
  return { mounted, shown };
}

/** True while a 3D point projects into the section headline area (top-left, top-right in RTL, top band on phones). */
function useInTextArea(pos: [number, number, number]) {
  const [inside, setInside] = useState(false);
  const v = useMemo(() => new THREE.Vector3(), []);
  const last = useRef(false);
  useFrame(({ camera, size, gl }) => {
    v.set(pos[0], pos[1], pos[2]).project(camera);
    const rtl = gl.domElement.closest('[dir]')?.getAttribute('dir') === 'rtl';
    const portrait = size.width / size.height < 0.9;
    const x = (v.x + 1) / 2; // 0..1 from the left
    const y = (1 - v.y) / 2; // 0..1 from the top
    const hit = portrait ? y < 0.3 : y < 0.42 && (rtl ? x > 0.5 : x < 0.5);
    if (hit !== last.current) {
      last.current = hit;
      setInside(hit);
    }
  });
  return inside;
}

function Hotspot({
  id,
  pos,
  label,
  active,
  onHotspot,
}: {
  id: string;
  pos: [number, number, number];
  label: string;
  active: boolean;
  onHotspot?: (id: string) => void;
}) {
  const { mounted, shown: fadeShown } = useFade(active);
  const inText = useInTextArea(pos);
  const shown = fadeShown && !inText;
  if (!mounted) return null;
  return (
    <Html position={pos} zIndexRange={[20, 0]} style={{ pointerEvents: shown ? 'auto' : 'none' }}>
      <div className="lw-wrap lw-hs" style={{ opacity: shown ? 1 : 0 }}>
        <button
          type="button"
          className="lw-dot"
          aria-label={label}
          onClick={(e) => {
            e.stopPropagation();
            onHotspot?.(id);
          }}
        >
          <span className="lw-tip">{label}</span>
        </button>
      </div>
    </Html>
  );
}

function Card({ card, active, occluders }: { card: WorldCard; active: boolean; occluders?: React.RefObject<THREE.Object3D>[] }) {
  const { mounted, shown } = useFade(active);
  const [x, y, z] = card.anchor;
  const top: [number, number, number] = [x, y + 22, z];
  if (!mounted) return null;
  return (
    <group>
      <Line points={[card.anchor, top]} color="#ffffff" lineWidth={1.5} transparent opacity={shown ? 0.95 : 0} />
      <Html position={card.anchor} zIndexRange={[15, 0]} style={{ pointerEvents: 'none' }}>
        <div className="lw-wrap" style={{ opacity: shown ? 1 : 0 }}>
          <div className="lw-dot sm" />
        </div>
      </Html>
      <Html position={top} occlude={occluders} zIndexRange={[30, 0]} style={{ pointerEvents: 'none' }}>
        <div
          className="lw-wrap"
          style={{
            opacity: shown ? 1 : 0,
            transform: `translateY(${shown ? 0 : 8}px)`,
          }}
        >
          <div className="lw-card">
            <div className="bar" />
            <div className="t">{card.title}</div>
            {card.value && <div className="v">{card.value}</div>}
            {card.sub && <div className="s">{card.sub}</div>}
          </div>
        </div>
      </Html>
    </group>
  );
}

export default function Hotspots({
  zone,
  onHotspot,
  cards,
  labels,
  occluders,
}: {
  zone: ZoneId;
  onHotspot?: (id: string) => void;
  cards?: WorldCard[];
  labels?: Record<string, string>;
  /** Objects that may hide the cards (big buildings). */
  occluders?: React.RefObject<THREE.Object3D>[];
}) {
  useStyle();
  const list = useMemo(() => HOTSPOTS, []);
  return (
    <group>
      {list.map((h) => (
        <Hotspot key={h.id} id={h.id} pos={h.pos} label={labels?.[h.id] ?? h.label} active={h.zone === zone} onHotspot={onHotspot} />
      ))}
      {cards?.map((c) => (
        <Card key={c.id} card={c} active={c.zone === zone} occluders={occluders} />
      ))}
    </group>
  );
}
