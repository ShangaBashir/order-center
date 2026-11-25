import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { B, C, Cyl, Flat, glassMat, Instanced, Label, lightMat, Logo, mat, safe, type AssetProps, type Inst, type Quality } from './shared';
import { Trees } from './Nature';

/**
 * Footprint 100 (X) x 80 (Z). The main street runs along X near the +Z edge (z = STREET_Z) with the
 * delivery door on its north side, facing +Z. A quieter back lane runs at z = -30.
 */
export const CITY_BLOCK_SIZE = [100, 80] as const;

function rand(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const roofCache = new Map<string, THREE.BufferGeometry>();
/** Gable roof prism: ridge along X, width `d` across Z, height `h`, length `w`. Sits on y=0. */
function roofGeo(w: number, h: number, d: number) {
  const key = `${w}|${h}|${d}`;
  let g = roofCache.get(key);
  if (!g) {
    const s = new THREE.Shape();
    s.moveTo(-d / 2 - 0.3, 0);
    s.lineTo(d / 2 + 0.3, 0);
    s.lineTo(0, h);
    s.lineTo(-d / 2 - 0.3, 0);
    g = new THREE.ExtrudeGeometry(s, { depth: w + 0.6, bevelEnabled: false });
    g.translate(0, 0, -(w + 0.6) / 2);
    g.rotateY(Math.PI / 2);
    roofCache.set(key, g);
  }
  return g;
}

type Lot = { x: number; w: number; kind: 'house' | 'shop'; wall: string; roof: string; floors: number; sign?: string };

const SHOP_SIGNS = ['Bakery', 'Café', 'Market', 'Books', 'Flowers', 'Pharmacy'];

function Building({ lot, side, q }: { lot: Lot; side: 1 | -1; q: Quality }) {
  // side: +1 = south row (front faces -Z toward street), -1 = north row (front faces +Z)
  const D = lot.kind === 'shop' ? 11 : 9;
  const H = lot.floors * 3.2;
  const zc = side * (8.5 + D / 2);
  const front = zc - side * (D / 2 + 0.02); // street-facing wall plane
  const ry = side > 0 ? Math.PI : 0;
  return (
    <group position={[lot.x, 0, 0]}>
      <B p={[0, H / 2, zc]} s={[lot.w, H, D]} c={lot.wall} r={0.15} q={q} />
      {lot.kind === 'house' ? (
        <mesh geometry={roofGeo(lot.w, 3.2, D)} position={[0, H, zc]} material={mat(lot.roof, { rough: 0.8 })} castShadow />
      ) : (
        <>
          <B p={[0, H + 0.25, zc]} s={[lot.w + 0.2, 0.5, D + 0.2]} c={C.offWhite} />
          <B p={[0, H + 0.52, zc]} s={[lot.w - 0.6, 0.06, D - 0.6]} c={C.grey} cast={false} />
          {q === 'high' && <B p={[lot.w / 4, H + 0.9, zc + side * 1.5]} s={[2, 0.9, 1.6]} c={C.light} />}
        </>
      )}
      {/* rear facade: windows (the back is what an isometric camera often sees) */}
      <group position={[0, 0, zc + side * (D / 2 + 0.02)]} rotation={[0, side > 0 ? 0 : Math.PI, 0]}>
        {Array.from({ length: lot.floors }, (_, f) =>
          [-lot.w / 3.2, 0, lot.w / 3.2].map((x, k) => (
            <B key={`${f}${k}`} p={[x, 1.7 + f * 3.2, 0.02]} s={[1.3, 1.4, 0.05]} m={(f + k + lot.w) % 3 === 0 ? mat('#ffe7c2', { emissive: C.warm, ei: 0.3 }) : glassMat()} cast={false} />
          )),
        )}
        {q === 'high' && <B p={[0, 0.5, 0.6]} s={[lot.w * 0.5, 1, 0.06]} c={C.light} />}
      </group>
      {/* street facade (built facing +Z, rotated for the south row; never mirrored) */}
      <group position={[0, 0, front]} rotation={[0, ry, 0]}>
        {lot.kind === 'shop' ? (
          <>
            <B p={[0, 1.6, 0.02]} s={[lot.w - 2, 2.6, 0.05]} m={mat('#ffe7c2', { emissive: C.warm, ei: 0.35, rough: 0.3 })} cast={false} />
            <B p={[-lot.w / 2 + 1.6, 1.3, 0.05]} s={[1.2, 2.4, 0.05]} c={C.dark} cast={false} />
            {/* awning */}
            <mesh position={[0, 3.2, 0.8]} rotation={[0.35, 0, 0]} material={mat(C.red)} castShadow>
              <boxGeometry args={[lot.w - 1.2, 0.08, 1.8]} />
            </mesh>
            {lot.sign && <Label text={lot.sign} width={Math.min(6, lot.w - 2)} height={0.8} position={[0, 4.1, 0.05]} bg={C.white} fg={C.red} />}
            {lot.floors > 1 &&
              [-lot.w / 4, lot.w / 4].map((x) => <B key={x} p={[x, 4.8 + 1, 0.02]} s={[1.6, 1.6, 0.05]} m={glassMat()} cast={false} />)}
          </>
        ) : (
          <>
            <B p={[0, 1.15, 0.03]} s={[1.2, 2.3, 0.06]} c={C.red} cast={false} />
            <B p={[0, 2.5, 0.4]} s={[2, 0.12, 0.8]} c={C.white} />
            {[-lot.w / 3.2, lot.w / 3.2].map((x) => (
              <B key={x} p={[x, 1.6, 0.02]} s={[1.4, 1.4, 0.05]} m={glassMat()} cast={false} />
            ))}
            {lot.floors > 1 &&
              [-lot.w / 3.2, 0, lot.w / 3.2].map((x) => <B key={x} p={[x, 4.8, 0.02]} s={[1.3, 1.3, 0.05]} m={mat('#ffe7c2', { emissive: C.warm, ei: 0.3 })} cast={false} />)}
          </>
        )}
      </group>
    </group>
  );
}

const STOP_X = 8; // the van stops in front of this door
export const STREET_Z = 28;
const LANE_Z = -30;

function Van({ q }: { q: Quality }) {
  const ref = useRef<THREE.Group>(null);
  const box = useRef<THREE.Mesh>(null);
  const wheels = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const g = ref.current;
    if (!g) return;
    // 18 s loop: drive in from -55, brake, stop 4 s at STOP_X, drive away to +55
    const t = clock.elapsedTime % 18;
    let x: number;
    let parcel = 0;
    if (t < 7) {
      const k = t / 7;
      x = -55 + (STOP_X + 55) * (1 - (1 - k) * (1 - k));
    } else if (t < 11) {
      x = STOP_X;
      parcel = Math.min(1, (t - 7) / 1.2);
    } else {
      const k = (t - 11) / 7;
      x = STOP_X + (55 - STOP_X) * k * k;
      parcel = 1;
    }
    g.position.x = x;
    g.visible = x < 52 && x > -52;
    if (box.current) {
      box.current.visible = t >= 7;
      box.current.position.set(STOP_X - 1, 0.3, -4.2 - parcel * 2.6);
    }
    if (wheels.current) for (const w of wheels.current.children) w.rotation.z = -x / 0.38;
  });
  return (
    <>
      <group ref={ref} position={[-55, 0, -2.2]}>
        <B p={[-0.4, 1.45, 0]} s={[4.2, 2.1, 2]} c={C.white} r={0.2} q={q} />
        <B p={[2.0, 1.05, 0]} s={[1.2, 1.3, 1.95]} c={C.white} r={0.25} q={q} />
        <B p={[2.35, 1.55, 0]} s={[0.6, 0.6, 1.8]} m={mat(C.glassDark, { rough: 0.1, metal: 0.4 })} cast={false} />
        <B p={[-0.4, 0.75, 1.01]} s={[4.2, 0.18, 0.02]} c={C.red} cast={false} />
        <B p={[-0.4, 0.75, -1.01]} s={[4.2, 0.18, 0.02]} c={C.red} cast={false} />
        <Logo size={1.3} position={[-0.6, 1.6, 1.02]} />
        <Logo size={1.3} position={[-0.6, 1.6, -1.02]} rotation={[0, Math.PI, 0]} />
        <B p={[2.62, 0.9, 0.7]} s={[0.04, 0.16, 0.3]} m={lightMat('#fff8e6', 1.2)} cast={false} />
        <B p={[2.62, 0.9, -0.7]} s={[0.04, 0.16, 0.3]} m={lightMat('#fff8e6', 1.2)} cast={false} />
        <group ref={wheels}>
          {[
            [1.7, 0.95],
            [1.7, -0.95],
            [-1.6, 0.95],
            [-1.6, -0.95],
          ].map(([x, z]) => (
            <group key={`${x}${z}`} position={[x, 0.38, z]}>
              <Cyl p={[0, 0, 0]} r={0.38} h={0.25} c={C.black} rot={[Math.PI / 2, 0, 0]} seg={12} />
            </group>
          ))}
        </group>
      </group>
      {/* the parcel being delivered to the door */}
      <mesh ref={box} position={[STOP_X, 0.3, -4.2]} material={mat(C.cardboard)} castShadow visible={false}>
        <boxGeometry args={[0.6, 0.5, 0.5]} />
      </mesh>
    </>
  );
}

function CityBlockInner({ quality = 'high', ...props }: AssetProps) {
  const q = quality;
  const lots = useMemo(() => {
    const r = rand(21);
    const walls = [C.white, C.offWhite, '#f3ede4', C.white, '#ece7e1'];
    const roofs = [C.red, C.grey, '#8a3a30', C.mid, C.red];
    const make = (row: number): Lot[] => {
      const out: Lot[] = [];
      let x = -47;
      let i = 0;
      while (x < 44) {
        const shop = (i + row) % 3 === 1;
        const w = shop ? 11 + Math.floor(r() * 3) : 9 + Math.floor(r() * 3);
        if (x + w > 48) break;
        out.push({
          x: x + w / 2,
          w,
          kind: shop ? 'shop' : 'house',
          wall: walls[Math.floor(r() * walls.length)],
          roof: roofs[Math.floor(r() * roofs.length)],
          floors: shop ? 1 + Math.floor(r() * 2) : 1 + Math.floor(r() * 2),
          sign: shop ? SHOP_SIGNS[(i + row * 3) % SHOP_SIGNS.length] : undefined,
        });
        x += w + 1.5 + r() * 1.5;
        i++;
      }
      return out;
    };
    // keep the lot at STOP_X free for the delivery house (north side of the main street)
    const north = make(0).filter((l) => Math.abs(l.x - STOP_X) > l.w / 2 + 5);
    const south = make(1);
    return { north, south };
  }, []);
  const markings = useMemo(() => {
    const out: Inst[] = [];
    for (let x = -48; x <= 48; x += 6) out.push({ p: [x, 0.06, 0], s: [3, 0.02, 0.18] });
    // zebra crossing
    for (let z = -3.6; z <= 3.6; z += 1.2) out.push({ p: [-30, 0.06, z], s: [3, 0.02, 0.6] });
    return out;
  }, []);
  const lamps = useMemo(() => {
    const out: Inst[] = [];
    for (let x = -44; x <= 44; x += 16) {
      out.push({ p: [x, 2.5, -5.2], s: [0.12, 5, 0.12] });
      out.push({ p: [x + 8, 2.5, 5.2], s: [0.12, 5, 0.12] });
    }
    return out;
  }, []);
  const lampHeads = useMemo(() => lamps.map((l) => ({ p: [l.p[0], 5.05, l.p[2] + (l.p[2] < 0 ? 0.5 : -0.5)], s: [0.5, 0.15, 1.1] }) as Inst), [lamps]);
  const streetTrees = useMemo(() => {
    const pts: [number, number, number][] = [];
    for (let x = -40; x <= 44; x += 16) {
      pts.push([x, 0, -6.3]);
      pts.push([x - 8, 0, 6.3]);
    }
    // gardens between the two rows (street frame: z = -STREET_Z .. )
    for (let x = -42; x <= 42; x += 10.5) {
      pts.push([x + 3, 0, -33]);
      if (x % 21 === 0) pts.push([x - 2, 0, -27]);
    }
    return pts;
  }, []);
  return (
    <group {...props}>
      <Flat p={[0, 0.01, 0]} s={[100, 80]} c={C.grass} />
      {/* back lane frame: row of houses facing the lane (-Z) */}
      <group position={[0, 0, LANE_Z]}>
        <Flat p={[0, 0.03, 0]} s={[100, 6]} c={C.asphaltLight} />
        <B p={[0, 0.1, 4.5]} s={[100, 0.2, 3]} c={C.concrete} cast={false} />
        {lots.south.map((l, i) => (
          <Building key={`s${i}`} lot={l} side={1} q={q} />
        ))}
      </group>
      {/* main street frame */}
      <group position={[0, 0, STREET_Z]}>
      <Flat p={[0, 0.03, 0]} s={[100, 9]} c={C.asphalt} />
      {[-6, 6].map((z) => (
        <B key={z} p={[0, 0.1, z]} s={[100, 0.2, 3]} c={C.concrete} cast={false} />
      ))}
      <Instanced items={markings} material={mat('#ffffff', { rough: 0.6 })} />
      {/* home lot at the van stop: a house with the parcel door (north side, door faces +Z) */}
      <group position={[STOP_X, 0, 0]}>
        <B p={[0, 3.2, -13]} s={[9, 6.4, 9]} c={C.white} r={0.15} q={q} />
        <mesh geometry={roofGeo(9, 3.2, 9)} position={[0, 6.4, -13]} material={mat(C.red)} castShadow />
        <B p={[-1, 1.15, -8.47]} s={[1.2, 2.3, 0.06]} c={C.red} cast={false} />
        <B p={[2.4, 1.6, -8.47]} s={[1.6, 1.4, 0.06]} m={glassMat()} cast={false} />
        <B p={[-1, 2.5, -8.1]} s={[2, 0.12, 0.8]} c={C.white} />
        <B p={[-1, 0.1, -7.5]} s={[1.6, 0.2, 1.4]} c={C.light} cast={false} />
        {[-2.8, 0, 2.8].map((x) =>
          [1.7, 4.9].map((y) => <B key={`${x}${y}`} p={[x, y, -17.52]} s={[1.3, 1.4, 0.05]} m={y > 3 && x === 0 ? mat('#ffe7c2', { emissive: C.warm, ei: 0.3 }) : glassMat()} cast={false} />),
        )}
      </group>
      {lots.north.map((l, i) => (
        <Building key={`n${i}`} lot={l} side={-1} q={q} />
      ))}
      {q === 'high' && (
        <>
          <Instanced items={lamps} material={mat(C.mid, { metal: 0.3, rough: 0.5 })} />
          <Instanced items={lampHeads} material={lightMat('#fff3d6', 0.8)} />
        </>
      )}
      <Trees quality={q} positions={streetTrees} height={6} seed={4} />
      <Van q={q} />
      </group>
    </group>
  );
}

/** City block: houses + shops along a street at the +Z edge, a delivery van stopping at a door. 100 x 80 m. */
export const CityBlock = safe(CityBlockInner, 'CityBlock');
