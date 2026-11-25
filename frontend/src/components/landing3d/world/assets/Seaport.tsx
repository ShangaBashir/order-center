import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { B, Beam, C, Cyl, glassMat, Instanced, lightMat, Logo, mat, safe, type AssetProps, type Inst, type Quality } from './shared';

/**
 * Footprint 140 (X) x 100 (Z). Water and the ship on local -X (x < -20; the water surface itself
 * is the layout's), quay edge along Z at x = -20, land (deck y = 0) from x = -20 to +70.
 * Internally built with the quay along X (water on -Z) and turned a quarter.
 */
export const SEAPORT_SIZE = [140, 100] as const;

const CONTAINER_COLORS = [C.white, C.white, C.offWhite, C.light, C.grey, C.white, C.red, C.light, C.mid, C.white, C.red];

function rand(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function Crane({ x, q }: { x: number; q: Quality }) {
  const W = mat(C.white, { rough: 0.6 });
  const R = mat(C.red, { rough: 0.6 });
  const legs: [number, number][] = [
    [-7, 3],
    [7, 3],
    [-7, 19],
    [7, 19],
  ];
  return (
    <group position={[x, 0, 0]}>
      {/* sill beams + bogies */}
      {[-7, 7].map((lx) => (
        <group key={lx}>
          <B p={[lx, 0.8, 11]} s={[1.4, 1.2, 18]} m={R} />
          {[3, 19].map((z) => (
            <B key={z} p={[lx, 0.5, z]} s={[2.2, 1, 3.6]} c={C.dark} />
          ))}
        </group>
      ))}
      {legs.map(([lx, lz]) => (
        <B key={`${lx}${lz}`} p={[lx, 15.5, lz]} s={[1.5, 29, 1.5]} m={W} r={0.2} q={q} />
      ))}
      {/* portal beams */}
      {[3, 19].map((z) => (
        <B key={z} p={[0, 29, z]} s={[15.5, 1.8, 1.6]} m={W} />
      ))}
      {[-7, 7].map((lx) => (
        <B key={lx} p={[lx, 12, 11]} s={[1, 1, 16]} m={W} />
      ))}
      {q === 'high' && [-7, 7].map((lx) => <Beam key={lx} a={[lx, 1.5, 3.5]} b={[lx, 28, 18.5]} t={0.5} m={W} />)}
      {/* boom over the water (-Z) + back-reach */}
      {[-2.4, 2.4].map((bx) => (
        <B key={bx} p={[bx, 33, -10]} s={[1.2, 2.2, 66]} m={W} />
      ))}
      {[-30, -20, -10, 0, 10, 20].map((z) => (
        <B key={z} p={[0, 32.2, z]} s={[6, 0.4, 0.5]} m={W} />
      ))}
      <B p={[0, 33.2, -42.6]} s={[6, 2.6, 0.8]} m={R} />
      {/* A-frame apex + forestays */}
      {[-2.4, 2.4].map((bx) => (
        <group key={bx}>
          <Beam a={[bx, 34, 3]} b={[bx, 50, 11]} t={0.9} m={W} />
          <Beam a={[bx, 34, 19]} b={[bx, 50, 11]} t={0.9} m={W} />
          <Beam a={[bx, 50, 11]} b={[bx, 34.2, -40]} t={0.3} m={R} />
          <Beam a={[bx, 50, 11]} b={[bx, 34.2, -18]} t={0.25} m={W} />
          <Beam a={[bx, 50, 11]} b={[bx, 34.2, 22]} t={0.3} m={R} />
        </group>
      ))}
      <B p={[0, 50.4, 11]} s={[6, 1.2, 1.6]} m={R} />
      {/* machinery house on the back-reach */}
      <B p={[0, 36.5, 17]} s={[7, 4.2, 8]} m={W} r={0.3} q={q} />
      <B p={[0, 36.5, 12.95]} s={[7.02, 0.6, 0.1]} m={R} cast={false} />
      {/* operator cab + trolley + spreader */}
      <group position={[0, 0, -16]}>
        <B p={[0, 33.6, 0]} s={[5.6, 1.2, 3.4]} c={C.light} />
        <B p={[-2, 30.8, 1.4]} s={[2.2, 2.6, 2.4]} m={W} r={0.2} q={q} />
        <B p={[-2, 30.9, 0.18]} s={[2, 1.4, 0.06]} m={glassMat()} cast={false} />
        {[-1.5, 1.5].map((sx) => (
          <Cyl key={sx} p={[sx, 26, 0]} r={0.05} h={14} c={C.dark} seg={4} />
        ))}
        <B p={[0, 18.8, 0]} s={[12.4, 0.8, 2.6]} m={R} />
      </group>
      {/* aircraft warning light */}
      <mesh position={[0, 51.3, 11]} material={lightMat('#ff3b30', 2)}>
        <sphereGeometry args={[0.35, 8, 8]} />
      </mesh>
    </group>
  );
}

function hullGeometry(L: number, Bm: number, H: number) {
  const s = new THREE.Shape();
  const h = Bm / 2;
  s.moveTo(-L / 2, -h * 0.92);
  s.lineTo(L / 2 - 16, -h);
  s.quadraticCurveTo(L / 2 - 2, -h, L / 2, 0);
  s.quadraticCurveTo(L / 2 - 2, h, L / 2 - 16, h);
  s.lineTo(-L / 2, h * 0.92);
  s.lineTo(-L / 2, -h * 0.92);
  const g = new THREE.ExtrudeGeometry(s, { depth: H, bevelEnabled: true, bevelSize: 0.3, bevelThickness: 0.3, bevelSegments: 1, curveSegments: 10 });
  g.rotateX(-Math.PI / 2); // extrude upwards (+Y)
  return g;
}

function Ship({ q }: { q: Quality }) {
  const ref = useRef<THREE.Group>(null);
  const L = 92;
  const BM = 20;
  const hull = useMemo(() => hullGeometry(L, BM, 9), []);
  const band = useMemo(() => hullGeometry(L + 0.4, BM + 0.4, 1.6), []);
  const containers = useMemo(() => {
    const r = rand(7);
    const out: Inst[] = [];
    const bays = 5;
    const rows = 7;
    for (let b = 0; b < bays; b++) {
      for (let w = 0; w < rows; w++) {
        const tiersMax = q === 'high' ? 5 : 3;
        const edge = w === 0 || w === rows - 1;
        const tiers = Math.max(1, Math.round(tiersMax - (edge ? 1 : 0) - r() * 1.4));
        for (let t = 0; t < tiers; t++) {
          out.push({
            p: [-24 + b * 13.2, 4.6 + 1.3 + t * 2.62, -BM / 2 + 2.1 + w * 2.62],
            s: [12.1, 2.55, 2.5],
            c: CONTAINER_COLORS[Math.floor(r() * CONTAINER_COLORS.length)],
          });
        }
      }
    }
    return out;
  }, [q]);
  useFrame(({ clock }) => {
    const g = ref.current;
    if (!g) return;
    const t = clock.elapsedTime;
    g.position.y = Math.sin(t * 0.6) * 0.18;
    g.rotation.x = Math.sin(t * 0.45) * 0.006;
    g.rotation.z = Math.sin(t * 0.37 + 1) * 0.004;
  });
  return (
    <group position={[0, 0, -20]}>
      <group ref={ref}>
        {/* hull: dark-grey body, red boot-top band at the waterline, white sheer line */}
        <mesh geometry={hull} position={[0, -4.4, 0]} material={mat(C.dark, { rough: 0.6 })} castShadow receiveShadow />
        <mesh geometry={band} position={[0, -0.9, 0]} material={mat(C.red, { rough: 0.6 })} />
        <mesh position={[0, 4.62, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mat(C.light)} receiveShadow>
          <planeGeometry args={[L - 4, BM - 0.6]} />
        </mesh>
        <Instanced items={containers} material={mat('#ffffff', { rough: 0.75 })} />
        {/* accommodation block at the stern */}
        <group position={[-L / 2 + 9, 4.6, 0]}>
          <B p={[0, 6, 0]} s={[9, 12, 16]} c={C.white} r={0.3} q={q} />
          <B p={[0, 12.8, 0]} s={[8, 1.6, 22]} c={C.white} r={0.2} q={q} />
          {[3, 6, 9].map((y) => (
            <B key={y} p={[4.52, y, 0]} s={[0.05, 0.8, 14]} m={glassMat()} cast={false} />
          ))}
          <B p={[4.05, 12.9, 0]} s={[0.05, 0.9, 21]} m={glassMat()} cast={false} />
          {/* funnel with logo */}
          <B p={[-3.5, 16.5, 0]} s={[3.8, 6, 4.6]} c={C.red} r={0.3} q={q} />
          <B p={[-3.5, 18.6, 0]} s={[3.85, 0.4, 4.65]} m={mat(C.gold, { rough: 0.35, metal: 0.6 })} />
          <Logo size={3} position={[-3.5, 16, 2.33]} />
          <Logo size={3} position={[-3.5, 16, -2.33]} rotation={[0, Math.PI, 0]} />
          <Cyl p={[-3.5, 22, 0]} r={0.1} h={3} c={C.grey} seg={6} />
        </group>
        {/* forecastle */}
        <B p={[L / 2 - 8, 5.6, 0]} s={[6, 2, 12]} c={C.white} r={0.2} q={q} />
      </group>
    </group>
  );
}

function SeaportInner({ quality = 'high', ...props }: AssetProps) {
  const q = quality;
  const bollards = useMemo(() => {
    const out: Inst[] = [];
    for (let x = -48; x <= 48; x += q === 'high' ? 8 : 16) out.push({ p: [x, 0.45, 1.2], s: [1, 1, 1] });
    return out;
  }, [q]);
  const fenders = useMemo(() => {
    const out: Inst[] = [];
    for (let x = -46; x <= 46; x += 12) out.push({ p: [x, -0.9, -0.25], s: [1.6, 1.6, 0.5] });
    return out;
  }, []);
  const yard = useMemo(() => {
    const r = rand(42);
    const out: Inst[] = [];
    const rowsZ = q === 'high' ? [30, 33, 36, 45, 48, 51, 60, 63, 66] : [33, 48, 63];
    for (const z of rowsZ) {
      for (let x = -42; x <= 42; x += 13) {
        if (x > -8 && x < 6) continue; // gate road
        const tiers = 1 + Math.floor(r() * (q === 'high' ? 4 : 2));
        for (let t = 0; t < tiers; t++) out.push({ p: [x, 1.3 + t * 2.62, z], s: [12.1, 2.55, 2.5], c: CONTAINER_COLORS[Math.floor(r() * CONTAINER_COLORS.length)] });
      }
    }
    return out;
  }, [q]);
  const lane = useMemo(() => {
    const out: Inst[] = [];
    for (let x = -48; x <= 48; x += 6) out.push({ p: [x, 0.02, 24.5], s: [3, 0.02, 0.25] });
    out.push({ p: [0, 0.02, 1.9], s: [98, 0.02, 0.3] });
    for (let z = 28; z <= 86; z += 6) out.push({ p: [-1, 0.02, z], s: [0.25, 0.02, 3] });
    return out;
  }, []);
  const bollardGeo = useMemo(() => new THREE.CylinderGeometry(0.28, 0.36, 0.9, 10), []);
  return (
    <group {...props}>
     <group position={[-20, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
      {/* quay deck + wall */}
      <B p={[0, -1.5, 45]} s={[100, 3, 90]} c={C.concrete} cast={false} />
      <B p={[0, -3, -0.3]} s={[100, 5, 0.6]} c={C.grey} cast={false} />
      <mesh position={[0, 0.02, 45]} rotation={[-Math.PI / 2, 0, 0]} material={mat('#cfcdc8')} receiveShadow>
        <planeGeometry args={[100, 90]} />
      </mesh>
      {/* crane rails */}
      {[3, 19].map((z) => <B key={z} p={[0, 0.06, z]} s={[100, 0.12, 0.4]} c={C.mid} cast={false} />)}
      <Instanced items={lane} material={mat(C.gold, { rough: 0.6 })} />
      <Instanced items={bollards} geometry={bollardGeo} material={mat(C.dark, { rough: 0.5 })} />
      <Instanced items={fenders} material={mat(C.black)} />
      {/* edge safety railing posts at the yard side */}
      <Instanced items={yard} material={mat('#ffffff', { rough: 0.75 })} />
      {[-32, 0, 32].map((x) => (
        <Crane key={x} x={x} q={q} />
      ))}
      <Ship q={q} />
      {/* port office with logo */}
      <group position={[0, 0, 78]}>
        <B p={[0, 3, 0]} s={[12, 6, 7]} c={C.white} r={0.3} q={q} />
        <B p={[0, 3.6, -3.52]} s={[10, 1.4, 0.05]} m={glassMat()} cast={false} />
        <B p={[0, 6.2, 0]} s={[12.4, 0.4, 7.4]} c={C.red} />
        <Logo size={2.4} position={[4.3, 3.6, -3.55]} rotation={[0, Math.PI, 0]} />
        <Logo size={2.4} position={[-4.3, 3.6, 3.55]} />
      </group>
     </group>
    </group>
  );
}

/** Seaport: quay with bollards, 3 ship-to-shore cranes, a bobbing container ship and a container yard. 140 x 100 m. */
export const Seaport = safe(SeaportInner, 'Seaport');
