import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { B, C, Cyl, Logo, lightMat, mat, safe, type AssetProps, type Quality } from './shared';
import { ModelOr } from './models';

/** Truck + trailer, ~17.7 m long, forward = +X; origin under the tractor's rear axles. */
export const TRUCK_LENGTH = 17.7;

/** Procedural red cab-over tractor with a white box trailer in the company livery. */
export function ProceduralTruck({ q = 'high' }: { q?: Quality }) {
  const red = mat(C.red, { rough: 0.45, metal: 0.15 });
  const white = mat(C.white, { rough: 0.6 });
  const dark = mat(C.black, { rough: 0.5 });
  const tyre = mat(C.black, { rough: 0.9 });
  const seg = q === 'high' ? 16 : 10;
  const wheels: [number, number][] = [
    [6.6, 1],
    [6.6, -1],
    [3.6, 1],
    [3.6, -1],
    [-5.2, 1],
    [-5.2, -1],
    [-6.5, 1],
    [-6.5, -1],
  ];
  return (
    <group position={[-3.6, 0, 0]}>
      {/* trailer */}
      <B p={[-2, 2.55, 0]} s={[12.4, 3, 2.5]} m={white} r={0.12} q={q} />
      <B p={[-2, 1.0, 0]} s={[12.4, 0.14, 2.3]} m={red} />
      <B p={[-2, 3.85, 1.26]} s={[12.3, 0.1, 0.03]} m={mat(C.gold, { rough: 0.35, metal: 0.6 })} cast={false} />
      <B p={[-2, 3.85, -1.26]} s={[12.3, 0.1, 0.03]} m={mat(C.gold, { rough: 0.35, metal: 0.6 })} cast={false} />
      <B p={[-2, 0.82, 0]} s={[11, 0.3, 1.6]} c={C.dark} />
      <Logo size={2.3} position={[-0.5, 2.55, 1.27]} />
      <Logo size={2.3} position={[-0.5, 2.55, -1.27]} rotation={[0, Math.PI, 0]} />
      {q === 'high' && <B p={[-8.22, 2.55, 0]} s={[0.04, 2.8, 2.3]} c={C.light} cast={false} />}
      {/* chassis */}
      <B p={[4.6, 0.85, 0]} s={[4.6, 0.35, 1.4]} m={dark} />
      <B p={[4.1, 1.2, 0]} s={[1.6, 0.2, 1.8]} c={C.grey} />
      {/* cab-over */}
      <group position={[6.75, 0, 0]}>
        <B p={[0, 2.35, 0]} s={[2.1, 2.7, 2.45]} m={red} r={0.25} q={q} />
        <B p={[-0.15, 3.9, 0]} s={[1.7, 0.5, 2.2]} m={red} r={0.2} q={q} />
        {/* windscreen + side windows */}
        <B p={[1.04, 2.95, 0]} s={[0.05, 1.0, 2.1]} m={mat(C.glassDark, { rough: 0.1, metal: 0.4 })} cast={false} />
        <B p={[0.55, 3.0, 1.23]} s={[0.8, 0.8, 0.04]} m={mat(C.glassDark, { rough: 0.1, metal: 0.4 })} cast={false} />
        <B p={[0.55, 3.0, -1.23]} s={[0.8, 0.8, 0.04]} m={mat(C.glassDark, { rough: 0.1, metal: 0.4 })} cast={false} />
        {/* grille + bumper + lights */}
        <B p={[1.06, 1.8, 0]} s={[0.05, 0.8, 1.7]} c={C.dark} cast={false} />
        <B p={[1.08, 1.85, 0]} s={[0.04, 0.06, 1.75]} m={mat(C.gold, { rough: 0.35, metal: 0.6 })} cast={false} />
        <B p={[1.0, 1.05, 0]} s={[0.3, 0.4, 2.45]} c={C.light} />
        {[-0.95, 0.95].map((z) => (
          <B key={z} p={[1.12, 1.35, z]} s={[0.05, 0.22, 0.4]} m={lightMat('#fff8e6', 1.2)} cast={false} />
        ))}
        {/* mirrors */}
        {q === 'high' &&
          [-1.4, 1.4].map((z) => (
            <B key={z} p={[0.9, 3.0, z]} s={[0.1, 0.5, 0.12]} c={C.dark} />
          ))}
        <B p={[-1.08, 2.4, 0]} s={[0.1, 2.4, 2.2]} c={C.dark} cast={false} />
      </group>
      {/* wheels */}
      {wheels.map(([x, z], i) => (
        <group key={i} name={`wheel_${i}`} position={[x, 0.52, z * 1.0]}>
          <Cyl p={[0, 0, 0]} r={0.52} h={0.42} m={tyre} rot={[Math.PI / 2, 0, 0]} seg={seg} />
          <Cyl p={[0, 0, z * 0.22]} r={0.28} h={0.02} c={C.light} rot={[Math.PI / 2, 0, 0]} seg={6} />
        </group>
      ))}
    </group>
  );
}

type WheelInfo = { node: THREE.Object3D; radius: number };

/** Wheel nodes (wheel_*): origin at the wheel centre, axle = local Z (real model and procedural alike). */
function collectWheels(root: THREE.Object3D): WheelInfo[] {
  const out: WheelInfo[] = [];
  root.traverse((o) => {
    if (!/^wheel[_-]/i.test(o.name)) return;
    let p = o.parent;
    while (p && p !== root) {
      if (/^wheel[_-]/i.test(p.name)) return;
      p = p.parent;
    }
    out.push({ node: o, radius: 0.52 });
  });
  return out;
}

export type TruckProps = AssetProps & {
  /** Points the truck drives through (local space). Treated as a closed loop (a repeated last point is fine). */
  path: THREE.Vector3[];
  /** Set false for an open path (the truck restarts from the first point). Default true. */
  closed?: boolean;
  /** Speed in m/s (default 12). */
  speed?: number;
  /** Start offset along the path, 0..1 (lets several trucks share one path). */
  offset?: number;
};

function TruckInner({ quality = 'high', path, speed = 12, offset = 0, closed: closedProp = true, ...props }: TruckProps) {
  const curve = useMemo(() => {
    if (!path || path.length < 2) return null;
    const closed = closedProp && path.length > 2;
    const pts = closed && path[0].distanceTo(path[path.length - 1]) < 1 ? path.slice(0, -1) : path;
    if (pts.length < 2) return null;
    return { c: new THREE.CatmullRomCurve3(pts, closed, 'centripetal', 0.5), closed };
  }, [path, closedProp]);
  const length = useMemo(() => (curve ? curve.c.getLength() : 1), [curve]);
  const body = useRef<THREE.Group>(null);
  const inner = useRef<THREE.Group>(null);
  const wheels = useRef<{ key: THREE.Object3D | null; list: WheelInfo[] }>({ key: null, list: [] });
  const tmp = useMemo(() => ({ p: new THREE.Vector3(), t: new THREE.Vector3() }), []);
  const dist = useRef(0);

  useFrame((_, dt) => {
    const g = body.current;
    if (!g || !curve) return;
    const d = Math.min(dt, 0.1) * speed;
    dist.current += d;
    let u = offset + dist.current / length;
    u = curve.closed ? ((u % 1) + 1) % 1 : ((u % 1) + 1) % 1; // open paths restart from the beginning
    curve.c.getPointAt(u, tmp.p);
    curve.c.getTangentAt(u, tmp.t);
    g.position.copy(tmp.p);
    g.rotation.set(0, Math.atan2(-tmp.t.z, tmp.t.x), 0);
    // wheels
    const holder = inner.current;
    if (holder) {
      const key = holder.children[0] ?? null;
      if (key !== wheels.current.key) wheels.current = { key, list: key ? collectWheels(holder) : [] };
      for (const w of wheels.current.list) w.node.rotation.z -= d / w.radius;
    }
  });

  if (!curve) return null;
  return (
    <group {...props}>
      <group ref={body}>
        <group ref={inner}>
          <ModelOr kind="truck" quality={quality} fallback={<ProceduralTruck q={quality} />} />
        </group>
      </group>
    </group>
  );
}

/** A truck (real model when available) that drives along `path` (CatmullRom), facing its direction of travel. */
export const Truck = safe(TruckInner, 'Truck');
