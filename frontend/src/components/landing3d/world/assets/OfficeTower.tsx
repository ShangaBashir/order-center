import { useMemo } from 'react';
import { B, C, Cyl, Flat, glassMat, Instanced, Logo, mat, safe, type AssetProps, type Inst, type Quality } from './shared';

/** Footprint 30 x 30 m, ~52 m tall. */
export const OFFICE_TOWER_SIZE = [30, 30] as const;

const S = 16; // shaft width
const FLOOR = 3.6;
const FLOORS = 11;
const Y0 = 6; // top of podium

function rand(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function Facade({ q }: { q: Quality }) {
  const { lit, dark, slabs, fins } = useMemo(() => {
    const r = rand(3);
    const lit: Inst[] = [];
    const dark: Inst[] = [];
    const slabs: Inst[] = [];
    const fins: Inst[] = [];
    const cols = q === 'high' ? 6 : 4;
    const cw = (S - 1) / cols;
    const faces: { n: [number, number]; t: [number, number] }[] = [
      { n: [0, 1], t: [1, 0] },
      { n: [1, 0], t: [0, -1] },
      { n: [0, -1], t: [-1, 0] },
      { n: [-1, 0], t: [0, 1] },
    ];
    for (let f = 0; f < FLOORS; f++) {
      const y = Y0 + f * FLOOR + FLOOR / 2 + 0.2;
      slabs.push({ p: [0, Y0 + f * FLOOR + 0.2, 0], s: [S + 0.5, 0.45, S + 0.5] });
      for (const face of faces) {
        for (let c = 0; c < cols; c++) {
          const u = -S / 2 + 0.5 + cw * (c + 0.5);
          const x = face.n[0] * (S / 2 + 0.01) + face.t[0] * u;
          const z = face.n[1] * (S / 2 + 0.01) + face.t[1] * u;
          const ry = Math.atan2(face.n[0], face.n[1]);
          (r() < 0.62 ? lit : dark).push({ p: [x, y, z], s: [cw - 0.25, FLOOR - 0.75, 0.05], r: [0, ry, 0] });
        }
      }
    }
    slabs.push({ p: [0, Y0 + FLOORS * FLOOR + 0.2, 0], s: [S + 0.5, 0.45, S + 0.5] });
    // vertical fins
    for (const face of faces) {
      for (let c = 0; c <= cols; c++) {
        const u = -S / 2 + 0.5 + cw * c;
        const x = face.n[0] * (S / 2 + 0.2) + face.t[0] * u;
        const z = face.n[1] * (S / 2 + 0.2) + face.t[1] * u;
        fins.push({ p: [x, Y0 + (FLOORS * FLOOR) / 2, z], s: [face.n[0] ? 0.4 : 0.18, FLOORS * FLOOR, face.n[1] ? 0.4 : 0.18] });
      }
    }
    return { lit, dark, slabs, fins };
  }, [q]);
  return (
    <>
      <Instanced items={lit} material={mat('#ffe2b0', { emissive: C.warm, ei: 0.75, rough: 0.4 })} />
      <Instanced items={dark} material={mat(C.glassDark, { rough: 0.15, metal: 0.4 })} />
      <Instanced items={slabs} material={mat(C.white, { rough: 0.7 })} />
      <Instanced items={fins} material={mat(C.offWhite, { rough: 0.7 })} />
    </>
  );
}

function OfficeTowerInner({ quality = 'high', ...props }: AssetProps) {
  const q = quality;
  const top = Y0 + FLOORS * FLOOR;
  return (
    <group {...props}>
      {/* plaza */}
      <Flat p={[0, 0.01, 0]} s={[30, 30]} c={'#e4e2dd'} />
      <B p={[0, 0.1, 0]} s={[28, 0.2, 28]} c={C.offWhite} cast={false} />
      {/* podium: glass lobby under a white slab */}
      <B p={[0, 2.8, 0]} s={[22, 5.2, 22]} m={glassMat()} />
      <B p={[0, 5.6, 0]} s={[23, 0.8, 23]} c={C.white} r={0.3} q={q} />
      <B p={[0, 5.15, 11.52]} s={[23, 0.12, 0.05]} m={mat(C.gold, { rough: 0.35, metal: 0.6 })} cast={false} />
      {[-10.6, -5, 5, 10.6].map((x) => (
        <B key={x} p={[x, 2.8, 10.6]} s={[0.5, 5.2, 0.5]} c={C.white} />
      ))}
      {/* entrance canopy */}
      <B p={[0, 3.6, 13]} s={[8, 0.3, 3]} c={C.red} />
      {/* shaft core */}
      <B p={[0, Y0 + (FLOORS * FLOOR) / 2, 0]} s={[S - 0.2, FLOORS * FLOOR, S - 0.2]} c={C.light} />
      <Facade q={q} />
      {/* red vertical accent blade on the +Z/+X corner */}
      <B p={[S / 2 + 0.3, Y0 + (FLOORS * FLOOR) / 2 + 3, S / 2 + 0.3]} s={[1.2, FLOORS * FLOOR + 6, 1.2]} c={C.red} r={0.2} q={q} />
      {/* crown: setback, logo panel, rooftop units */}
      <B p={[0, top + 2.4, 0]} s={[S - 2, 4.4, S - 2]} c={C.white} r={0.3} q={q} />
      <B p={[0, top + 4.75, 0]} s={[S - 1.6, 0.3, S - 1.6]} c={C.red} />
      <Logo size={3.6} position={[0, top + 2.4, (S - 2) / 2 + 0.02]} />
      <Logo size={3.6} position={[(S - 2) / 2 + 0.02, top + 2.4, 0]} rotation={[0, Math.PI / 2, 0]} />
      {q === 'high' && (
        <>
          <B p={[-3, top + 5.6, -2.5]} s={[4, 1.4, 3]} c={C.light} r={0.15} q={q} />
          <Cyl p={[-4, top + 6.4, -2.5]} r={0.7} h={0.25} c={C.grey} />
          <Cyl p={[-2, top + 6.4, -2.5]} r={0.7} h={0.25} c={C.grey} />
          <B p={[3, top + 5.4, 2.5]} s={[2.5, 1, 2.5]} c={C.offWhite} />
          {/* railing */}
          {[
            [0, -(S - 2) / 2 + 0.2, S - 2.4, 0.06],
            [0, (S - 2) / 2 - 0.2, S - 2.4, 0.06],
          ].map(([x, z, w, d], i) => (
            <B key={i} p={[x, top + 5.6, z]} s={[w, 0.06, d]} c={C.grey} cast={false} />
          ))}
        </>
      )}
      <Cyl p={[4, top + 9, -3]} r={0.12} h={8} c={C.grey} seg={6} />
      <mesh position={[4, top + 13.1, -3]} material={mat('#ff3b30', { emissive: '#ff3b30', ei: 2 })}>
        <sphereGeometry args={[0.25, 8, 8]} />
      </mesh>
      {/* plaza planters */}
      {[
        [-12, 12],
        [12, -12],
        [-12, -12],
      ].map(([x, z]) => (
        <group key={`${x}${z}`} position={[x, 0, z]}>
          <B p={[0, 0.4, 0]} s={[3, 0.8, 3]} c={C.offWhite} r={0.15} q={q} />
          <mesh position={[0, 1.8, 0]} material={mat(C.mint, { rough: 0.9 })} castShadow>
            <icosahedronGeometry args={[1.2, 0]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** Elegant office tower: warm-lit windows, red vertical accent, rooftop units, logo near the top. 30 x 30 m. */
export const OfficeTower = safe(OfficeTowerInner, 'OfficeTower');
