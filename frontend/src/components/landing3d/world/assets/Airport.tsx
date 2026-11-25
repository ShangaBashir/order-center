import { useMemo } from 'react';
import * as THREE from 'three';
import { B, C, Cyl, Flat, glassMat, Instanced, lightMat, Logo, mat, safe, type AssetProps, type Inst, type Quality } from './shared';
import { PlaneParked } from './PlaneParked';

/**
 * Footprint 160 (X) x 120 (Z). Runway along local X at the -Z edge; the terminal stands on the
 * -X side, airside facing +X (apron), landside facing -X. Parked 757s at the jet bridges, nose -X.
 */
export const AIRPORT_SIZE = [160, 120] as const;

const RW_Z = -40;
const RW_LEN = 150;
const RW_W = 22;
const TW_Z = -17;
/** Stand positions (z) of the planes at the jet bridges; plane centre x = STAND_X. */
const STANDS = [2, 42];
const STAND_X = -27;
const TERM = { x: -62, z: 25, w: 66 };

function Markings({ q }: { q: Quality }) {
  const items = useMemo(() => {
    const out: Inst[] = [];
    // centre line dashes
    for (let x = -RW_LEN / 2 + 18; x < RW_LEN / 2 - 18; x += 8) out.push({ p: [x, 0.06, RW_Z], s: [4.5, 0.02, 0.5] });
    // threshold piano keys at both ends
    for (const end of [-1, 1]) {
      for (let i = 0; i < 8; i++) {
        const z = RW_Z - RW_W / 2 + 2 + i * 2.6 + (i >= 4 ? 0.6 : 0);
        out.push({ p: [end * (RW_LEN / 2 - 5), 0.06, z], s: [7, 0.02, 1.1] });
      }
      // aiming point blocks
      out.push({ p: [end * (RW_LEN / 2 - 22), 0.06, RW_Z - 4.5], s: [8, 0.02, 1.6] });
      out.push({ p: [end * (RW_LEN / 2 - 22), 0.06, RW_Z + 4.5], s: [8, 0.02, 1.6] });
    }
    // side stripes
    out.push({ p: [0, 0.055, RW_Z - RW_W / 2 + 0.6], s: [RW_LEN - 4, 0.02, 0.3] });
    out.push({ p: [0, 0.055, RW_Z + RW_W / 2 - 0.6], s: [RW_LEN - 4, 0.02, 0.3] });
    return out;
  }, []);
  const yellow = useMemo(() => {
    const out: Inst[] = [];
    // taxiway centre line + lead-in lines to stands
    out.push({ p: [0, 0.055, TW_Z], s: [RW_LEN - 10, 0.02, 0.3] });
    for (const z of STANDS) out.push({ p: [-12, 0.055, z], s: [64, 0.02, 0.3] });
    out.push({ p: [20, 0.055, (STANDS[0] + TW_Z) / 2], s: [0.3, 0.02, STANDS[0] - TW_Z] });
    out.push({ p: [20, 0.055, (STANDS[0] + STANDS[1]) / 2], s: [0.3, 0.02, STANDS[1] - STANDS[0]] });
    out.push({ p: [-50, 0.055, -29], s: [0.3, 0.02, 15] });
    out.push({ p: [50, 0.055, -29], s: [0.3, 0.02, 15] });
    return out;
  }, []);
  const lights = useMemo(() => {
    const out: Inst[] = [];
    const step = q === 'high' ? 6 : 12;
    for (let x = -RW_LEN / 2 + 1; x <= RW_LEN / 2 - 1; x += step) {
      out.push({ p: [x, 0.2, RW_Z - RW_W / 2 - 0.6], s: [0.35, 0.4, 0.35] });
      out.push({ p: [x, 0.2, RW_Z + RW_W / 2 + 0.6], s: [0.35, 0.4, 0.35] });
    }
    return out;
  }, [q]);
  const blue = useMemo(() => {
    const out: Inst[] = [];
    const step = q === 'high' ? 8 : 16;
    for (let x = -RW_LEN / 2 + 6; x <= RW_LEN / 2 - 6; x += step) {
      out.push({ p: [x, 0.15, TW_Z - 5.6], s: [0.25, 0.3, 0.25] });
      out.push({ p: [x, 0.15, TW_Z + 5.6], s: [0.25, 0.3, 0.25] });
    }
    return out;
  }, [q]);
  const endLights = useMemo(() => {
    const out: Inst[] = [];
    for (let i = 0; i < 9; i++) {
      const z = RW_Z - RW_W / 2 + 1.5 + i * 2.4;
      out.push({ p: [-RW_LEN / 2 - 0.8, 0.2, z], s: [0.35, 0.4, 0.35] });
      out.push({ p: [RW_LEN / 2 + 0.8, 0.2, z], s: [0.35, 0.4, 0.35] });
    }
    return out;
  }, []);
  return (
    <>
      <Instanced items={items} material={mat('#ffffff', { rough: 0.6 })} />
      <Instanced items={yellow} material={mat(C.gold, { rough: 0.6 })} />
      <Instanced items={lights} material={lightMat('#fff3d6', 1.6)} />
      <Instanced items={blue} material={lightMat('#6aa8ff', 1.4)} />
      <Instanced items={endLights} material={lightMat('#47d27f', 1.4)} />
    </>
  );
}

function Terminal({ q }: { q: Quality }) {
  const W = TERM.w;
  const D = 16;
  const H = 12;
  const mullions = useMemo(() => {
    const out: Inst[] = [];
    for (let x = -W / 2 + 2; x <= W / 2 - 2; x += q === 'high' ? 3 : 6) out.push({ p: [x, H / 2, -D / 2 - 0.15], s: [0.25, H - 1, 0.3] });
    out.push({ p: [0, H * 0.5, -D / 2 - 0.15], s: [W - 2, 0.3, 0.3] });
    return out;
  }, [q]);
  return (
    // built along local X with airside on local -Z, then turned so airside faces +X
    <group position={[TERM.x, 0, TERM.z]} rotation={[0, -Math.PI / 2, 0]}>
      {/* plinth */}
      <B p={[0, 0.4, 0]} s={[W + 2, 0.8, D + 2]} c={C.offWhite} />
      {/* glass hall */}
      <B p={[0, H / 2 + 0.4, 0]} s={[W - 2, H - 0.8, D - 1]} m={glassMat()} />
      <Instanced items={mullions} material={mat(C.white, { rough: 0.6 })} />
      {/* solid end cores */}
      <B p={[-W / 2 + 3, H / 2, 0]} s={[6, H, D]} c={C.white} r={0.4} q={q} />
      <B p={[W / 2 - 3, H / 2, 0]} s={[6, H, D]} c={C.white} r={0.4} q={q} />
      {/* floating wing roof with overhang + red fascia + gold line */}
      <B p={[0, H + 0.6, -1.5]} s={[W + 6, 1.2, D + 7]} c={C.white} r={0.5} q={q} />
      <B p={[0, H + 0.6, -D / 2 - 5.05]} s={[W + 5, 0.6, 0.1]} c={C.red} />
      <B p={[0, H + 0.15, -D / 2 - 5.05]} s={[W + 5, 0.12, 0.1]} m={mat(C.gold, { rough: 0.35, metal: 0.6 })} />
      {/* skylights + landside fascia + logo */}
      {[-6, 2].map((z) => (
        <B key={z} p={[0, H + 1.22, z]} s={[W - 6, 0.06, 1.6]} m={glassMat()} cast={false} />
      ))}
      <B p={[0, H + 0.6, D / 2 + 2.05]} s={[W + 5, 0.6, 0.1]} c={C.red} />
      <Logo size={5} position={[W / 2 - 3, H / 2 + 1, D / 2 + 0.02]} />
      <B p={[-W / 2 + 3, H / 2 + 1, D / 2 + 0.02]} s={[4, 1.2, 0.04]} c={C.red} cast={false} />
      {/* roof columns */}
      {[-30, -15, 0, 15, 30].map((x) => (
        <Cyl key={x} p={[x, H / 2, -D / 2 - 4]} r={0.35} h={H} c={C.white} seg={10} />
      ))}
      {/* rooftop units */}
      {q === 'high' &&
        [-20, 0, 20].map((x) => (
          <group key={x} position={[x, H + 1.2, 2]}>
            <B p={[0, 0.8, 0]} s={[6, 1.6, 4]} c={C.light} r={0.2} q={q} />
            <Cyl p={[-1.5, 1.7, 0]} r={0.8} h={0.2} c={C.grey} />
            <Cyl p={[1.5, 1.7, 0]} r={0.8} h={0.2} c={C.grey} />
          </group>
        ))}
      {/* logo on the end core facing the apron */}
      <Logo size={5} position={[W / 2 - 3, H / 2 + 1, -D / 2 - 0.02]} rotation={[0, Math.PI, 0]} />
      {/* jet bridges */}
      {STANDS.map((zs) => (
        <group key={zs} position={[zs - TERM.z + 3.6, 4.5, -D / 2]}>
          <B p={[0, 0, -4.5]} s={[2.6, 2.6, 9]} c={C.offWhite} r={0.3} q={q} />
          <B p={[0, 0, -9.5]} s={[3.4, 3, 2]} c={C.white} r={0.3} q={q} />
          <B p={[0, 1.31, -4.5]} s={[2.6, 0.04, 9]} c={C.red} cast={false} />
          <Cyl p={[0, -2.25, -8.5]} r={0.25} h={4.5} c={C.grey} seg={8} />
        </group>
      ))}
    </group>
  );
}

function Tower({ q }: { q: Quality }) {
  const seg = q === 'high' ? 24 : 12;
  return (
    <group position={[68, 0, 46]}>
      <B p={[0, 2, 0]} s={[12, 4, 10]} c={C.white} r={0.4} q={q} />
      <B p={[0, 2, -5.02]} s={[11, 1.6, 0.05]} m={glassMat()} cast={false} />
      <Cyl p={[0, 13, 0]} r={2.2} rTop={1.8} h={22} c={C.white} seg={seg} />
      <Cyl p={[0, 13, 0]} r={2.25} rTop={1.85} h={0.6} c={C.red} seg={seg} />
      <Cyl p={[0, 24.3, 0]} r={2.6} rTop={3.6} h={1.2} c={C.white} seg={seg} />
      {/* glass cab */}
      <Cyl p={[0, 26.6, 0]} r={3.4} rTop={3.9} h={3.4} m={glassMat()} seg={q === 'high' ? 10 : 8} />
      <Cyl p={[0, 28.6, 0]} r={4.2} rTop={3.6} h={0.6} c={C.white} seg={seg} />
      <Cyl p={[0, 29.1, 0]} r={3.6} h={0.4} c={C.red} seg={seg} />
      <Cyl p={[0, 30.8, 0]} r={0.08} h={3} c={C.grey} seg={6} />
      <mesh position={[0, 32.4, 0]} material={lightMat('#ff3b30', 2)}>
        <sphereGeometry args={[0.25, 8, 8]} />
      </mesh>
      <mesh position={[1.4, 29.8, 0.6]} material={mat(C.white)} castShadow>
        <sphereGeometry args={[0.8, 12, 10]} />
      </mesh>
    </group>
  );
}

function AirportInner({ quality = 'high', planes = 2, ...props }: AssetProps & { planes?: number }) {
  const q = quality;
  const grassStripes = useMemo(() => new THREE.Color(C.grass), []);
  return (
    <group {...props}>
      {/* site */}
      <Flat p={[0, 0.01, 0]} s={[160, 120]} c={'#' + grassStripes.getHexString()} />
      {/* runway */}
      <Flat p={[0, 0.03, RW_Z]} s={[RW_LEN + 4, RW_W + 6]} c={C.concrete} />
      <Flat p={[0, 0.04, RW_Z]} s={[RW_LEN, RW_W]} c={C.asphalt} />
      {/* taxiway + connectors */}
      <Flat p={[0, 0.035, TW_Z]} s={[RW_LEN - 6, 10]} c={C.asphaltLight} />
      <Flat p={[-50, 0.035, -29]} s={[10, 16]} c={C.asphaltLight} />
      <Flat p={[50, 0.035, -29]} s={[10, 16]} c={C.asphaltLight} />
      {/* apron */}
      <Flat p={[2, 0.03, 22]} s={[112, 64]} c={'#c9c8c4'} />
      {/* landside forecourt + kerb road */}
      <Flat p={[-76, 0.03, TERM.z]} s={[8, TERM.w + 4]} c={C.asphaltLight} />
      <Markings q={q} />
      <Terminal q={q} />
      <Tower q={q} />
      {/* parked freighters, nose to the terminal */}
      {planes >= 1 && <PlaneParked quality={q} position={[STAND_X, 0, STANDS[0]]} rotation={[0, Math.PI, 0]} />}
      {planes >= 2 && <PlaneParked quality={q} position={[STAND_X, 0, STANDS[1]]} rotation={[0, Math.PI, 0]} />}
      {planes >= 3 && q === 'high' && <PlaneParked quality={q} position={[34, 0, 24]} rotation={[0, Math.PI, 0]} />}
      {/* ground service: a few baggage carts + a tug */}
      {q === 'high' &&
        STANDS.slice(0, planes).map((z) => (
          <group key={z} position={[-4, 0, z + 12]}>
            <B p={[0, 0.8, 0]} s={[3, 1.2, 1.8]} c={C.red} r={0.2} q={q} />
            {[0, 1, 2].map((i) => (
              <B key={i} p={[-3.5 - i * 3, 0.9, 0]} s={[2.6, 1.4, 1.6]} c={C.white} r={0.15} q={q} />
            ))}
          </group>
        ))}
      {/* windsock */}
      <group position={[70, 0, -24]}>
        <Cyl p={[0, 3, 0]} r={0.08} h={6} c={C.grey} seg={6} />
        <mesh position={[1.2, 5.8, 0]} rotation={[0, 0, Math.PI / 2 + 0.2]} material={mat('#e8792a')}>
          <coneGeometry args={[0.5, 2.4, 10, 1, true]} />
        </mesh>
      </group>
    </group>
  );
}

/** Airport: runway, taxiway, apron, glass terminal, control tower, `planes` (0-3, default 2) parked 757 freighters. 160 x 120 m. */
export const Airport = safe(AirportInner, 'Airport');
