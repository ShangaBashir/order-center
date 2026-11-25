import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { CAMERA_SHOTS, OVERVIEW, ZONE_ORDER, type ZoneId } from './layout';

/**
 * Isometric-ish camera for the logistics world.
 * - Each zone has a framing (target, yaw, pitch, distance) in layout.ts.
 * - `progress` (0..1, scroll) travels through ZONE_ORDER; between two zones the camera
 *   pulls back a little (a short "flight" arc).
 * - `zone` jumps straight to that zone's framing (damped, ~1.2 s to settle).
 * - Whichever of the two changed last drives the camera.
 * - Gentle idle drift; desktop drag orbits a little (limited, springs back); off on touch.
 */

type Shot = { target: THREE.Vector3; yaw: number; pitch: number; dist: number };

function shotOf(z: ZoneId | 'overview', portrait: boolean): Shot {
  const s = z === 'overview' ? OVERVIEW : CAMERA_SHOTS[z];
  const yp = 'yawPortrait' in s && typeof s.yawPortrait === 'number' ? s.yawPortrait : s.yaw;
  return {
    target: new THREE.Vector3(...s.target),
    yaw: portrait ? yp : s.yaw,
    pitch: s.pitch,
    dist: portrait ? s.distPortrait : s.dist,
  };
}

export function zoneAtProgress(p: number): ZoneId {
  const n = ZONE_ORDER.length;
  const i = Math.round(Math.max(0, Math.min(1, p)) * (n - 1));
  return ZONE_ORDER[i];
}

export type WorldCameraProps = {
  progressRef?: React.MutableRefObject<number>;
  progress?: number;
  zone?: ZoneId;
  dir: 'ltr' | 'rtl';
  animate: boolean;
  interactive: boolean;
  onZone?: (z: ZoneId) => void;
};

export default function WorldCamera({ progressRef, progress, zone, dir, animate, interactive, onZone }: WorldCameraProps) {
  const { camera, size, gl } = useThree();
  const cur = useRef<Shot | null>(null);
  const goal = useRef<Shot>(shotOf(zone ?? ZONE_ORDER[0], false));
  const driver = useRef<'progress' | 'zone'>(zone ? 'zone' : 'progress');
  const lastP = useRef<number | null>(null);
  const lastZone = useRef<ZoneId | undefined>(zone);
  const reported = useRef<ZoneId | null>(null);
  const drag = useRef({ on: false, x: 0, y: 0, yaw: 0, pitch: 0 });
  const tmp = useRef(new THREE.Vector3());

  // `zone` prop: jump there (and let it drive until progress moves again)
  useEffect(() => {
    if (zone && zone !== lastZone.current) driver.current = 'zone';
    if (zone && !lastZone.current) driver.current = 'zone';
    lastZone.current = zone;
  }, [zone]);

  // drag to orbit (desktop only)
  useEffect(() => {
    if (!interactive) return;
    const el = gl.domElement;
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      drag.current.on = true;
      drag.current.x = e.clientX;
      drag.current.y = e.clientY;
      el.style.cursor = 'grabbing';
    };
    const move = (e: PointerEvent) => {
      if (!drag.current.on) return;
      const dx = e.clientX - drag.current.x;
      const dy = e.clientY - drag.current.y;
      drag.current.x = e.clientX;
      drag.current.y = e.clientY;
      drag.current.yaw = THREE.MathUtils.clamp(drag.current.yaw - dx * 0.004, -0.45, 0.45);
      drag.current.pitch = THREE.MathUtils.clamp(drag.current.pitch + dy * 0.003, -0.16, 0.16);
    };
    const up = () => {
      drag.current.on = false;
      el.style.cursor = 'grab';
    };
    el.style.cursor = 'grab';
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
    return () => {
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      el.style.cursor = '';
    };
  }, [gl, interactive]);

  useFrame((state, dt) => {
    const portrait = size.width / size.height < 0.9;
    const p = progressRef ? progressRef.current : progress;
    if (typeof p === 'number' && lastP.current !== null && Math.abs(p - lastP.current) > 1e-4) driver.current = 'progress';
    if (typeof p === 'number') lastP.current = p;

    let active: ZoneId;
    if (driver.current === 'zone' && zone) {
      goal.current = shotOf(zone, portrait);
      active = zone;
    } else {
      const pp = Math.max(0, Math.min(1, typeof p === 'number' ? p : 0));
      const n = ZONE_ORDER.length;
      const f = pp * (n - 1);
      const i = Math.min(n - 2, Math.floor(f));
      // ease inside a segment so each zone "holds" a little around its stop
      let t = f - i;
      t = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const a = shotOf(ZONE_ORDER[i], portrait);
      const b = shotOf(ZONE_ORDER[i + 1], portrait);
      goal.current = {
        target: a.target.clone().lerp(b.target, t),
        yaw: a.yaw + (b.yaw - a.yaw) * t,
        pitch: a.pitch + (b.pitch - a.pitch) * t + Math.sin(Math.PI * t) * 0.08,
        dist: (a.dist + (b.dist - a.dist) * t) * (1 + Math.sin(Math.PI * t) * 0.45),
      };
      // the card and nav follow the camera: switch zone at the middle of each flight, not its start
      active = f - i < 0.5 ? ZONE_ORDER[i] : ZONE_ORDER[i + 1];
    }
    if (active !== reported.current) {
      reported.current = active;
      onZone?.(active);
    }

    const g = goal.current;
    if (!cur.current)
      cur.current = {
        target: g.target.clone(),
        yaw: g.yaw,
        pitch: g.pitch,
        dist: g.dist,
      };
    const c = cur.current;
    // damped: ~95% of the way in about 1.2 s
    const k = animate ? 1 - Math.exp(-Math.min(dt, 0.1) * 2.6) : 1;
    c.target.lerp(g.target, k);
    c.yaw += (g.yaw - c.yaw) * k;
    c.pitch += (g.pitch - c.pitch) * k;
    c.dist += (g.dist - c.dist) * k;

    // drag springs back slowly once released
    if (!drag.current.on) {
      const s = 1 - Math.exp(-Math.min(dt, 0.1) * 0.8);
      drag.current.yaw -= drag.current.yaw * s;
      drag.current.pitch -= drag.current.pitch * s;
    }

    const t = animate ? state.clock.elapsedTime : 0;
    const m = dir === 'rtl' ? -1 : 1;
    const yaw = c.yaw + Math.sin(t * 0.09) * 0.035 + drag.current.yaw * m;
    const pitch = THREE.MathUtils.clamp(c.pitch + Math.sin(t * 0.07 + 1) * 0.012 + drag.current.pitch, 0.32, 1.25);
    const d = c.dist;
    tmp.current.set(Math.cos(pitch) * Math.sin(yaw) * d, Math.sin(pitch) * d, Math.cos(pitch) * Math.cos(yaw) * d).add(c.target);
    camera.position.copy(tmp.current);
    camera.lookAt(c.target);

    // Leave room for the section headline: desktop pushes the scene into the right two-thirds
    // (left in RTL, where the headline sits on the right); portrait pushes it below the headline.
    const persp = camera as THREE.PerspectiveCamera;
    if (persp.isPerspectiveCamera) {
      const W = size.width;
      const H = size.height;
      const ox = portrait ? 0 : Math.round((dir === 'rtl' ? 1 : -1) * W * 0.2);
      const oy = portrait ? Math.round(-H * 0.12) : 0;
      const v = persp.view;
      if (!v || !v.enabled || v.offsetX !== ox || v.offsetY !== oy || v.fullWidth !== W || v.fullHeight !== H) persp.setViewOffset(W, H, ox, oy, W, H);
    }
  });

  return null;
}
