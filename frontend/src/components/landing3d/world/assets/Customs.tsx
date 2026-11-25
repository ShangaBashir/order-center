import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { B, C, Cyl, Flat, glassMat, Instanced, Label, lightMat, Logo, mat, safe, type AssetProps, type Inst, type Quality } from './shared';

/** Footprint 50 (X) x 40 (Z). Traffic runs along X through 3 lanes; the sign faces +X (incoming traffic) and -X. */
export const CUSTOMS_SIZE = [50, 40] as const;

const LANES = [-6, 0, 6];
const LANE_W = 6;

/** Large sign board with a text label next to the logo. Faces +Z; text can be "CUSTOMS", "گومرگ" or "الجمارك". */
export function CustomsSign({ text = 'CUSTOMS', width = 18, height = 3.4, ...props }: { text?: string; width?: number; height?: number } & AssetProps) {
  return (
    <group {...props}>
      <B p={[0, 0, -0.15]} s={[width + 0.6, height + 0.6, 0.3]} c={C.red} />
      <Label text={text} width={width - height - 0.4} height={height - 0.6} position={[height / 2 + 0.1, 0, 0.02]} bg={C.red} fg={C.white} emissive={0.12} />
      <mesh position={[-width / 2 + height / 2 + 0.2, 0, 0.01]}>
        <circleGeometry args={[height / 2 - 0.1, 32]} />
        <meshStandardMaterial color={C.offWhite} roughness={0.7} />
      </mesh>
      <Logo size={height - 0.3} position={[-width / 2 + height / 2 + 0.2, 0, 0.02]} />
      <B p={[0, -height / 2 - 0.35, 0]} s={[width + 0.6, 0.1, 0.32]} m={mat(C.gold, { rough: 0.35, metal: 0.6 })} />
    </group>
  );
}

function Barrier({ z, phase }: { z: number; phase: number }) {
  const arm = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (!arm.current) return;
    const t = (clock.elapsedTime * 0.25 + phase) % 1; // 4 s cycle
    // closed .. lift .. open .. lower
    const k = t < 0.45 ? 0 : t < 0.55 ? (t - 0.45) / 0.1 : t < 0.85 ? 1 : t < 0.95 ? 1 - (t - 0.85) / 0.1 : 0;
    const e = k * k * (3 - 2 * k);
    arm.current.rotation.x = e * 1.35;
  });
  const stripes = useMemo(() => {
    const out: Inst[] = [];
    for (let i = 0; i < 5; i++) out.push({ p: [0, 0, -0.5 - i * 1.0], s: [0.17, 0.17, 0.5] });
    return out;
  }, []);
  return (
    <group position={[2, 0, z + LANE_W / 2 - 0.6]}>
      <B p={[0, 0.55, 0]} s={[0.6, 1.1, 0.6]} c={C.white} r={0.08} />
      <mesh position={[0, 1.15, 0]} material={lightMat('#ff4d3d', 1.2)}>
        <sphereGeometry args={[0.12, 8, 8]} />
      </mesh>
      <group ref={arm} position={[0, 1.0, 0]}>
        <B p={[0, 0, -2.6]} s={[0.15, 0.15, 5.2]} c={C.white} />
        <Instanced items={stripes} material={mat(C.red)} />
      </group>
    </group>
  );
}

function Booth({ z, q }: { z: number; q: Quality }) {
  return (
    <group position={[0, 0, z]}>
      <B p={[0, 0.15, 0]} s={[6, 0.3, 1.8]} c={C.light} />
      <B p={[-0.6, 1.5, 0]} s={[2.4, 2.6, 1.4]} m={glassMat()} />
      <B p={[-0.6, 0.55, 0]} s={[2.45, 0.8, 1.45]} c={C.white} r={0.08} q={q} />
      <B p={[-0.6, 2.95, 0]} s={[2.8, 0.3, 1.8]} c={C.white} r={0.08} q={q} />
      <B p={[-0.6, 2.75, 0]} s={[2.82, 0.12, 1.82]} c={C.red} />
    </group>
  );
}

function CustomsInner({ quality = 'high', label = 'CUSTOMS', ...props }: AssetProps & { label?: string }) {
  const q = quality;
  const laneLines = useMemo(() => {
    const out: Inst[] = [];
    for (let x = -24; x <= 24; x += 3) {
      if (Math.abs(x) < 4) continue;
      for (const z of [-3, 3]) out.push({ p: [x, 0.05, z], s: [1.6, 0.02, 0.2] });
    }
    for (const z of [-9, 9]) out.push({ p: [0, 0.05, z], s: [48, 0.02, 0.25] });
    // stop lines
    for (const z of LANES) out.push({ p: [4.5, 0.05, z], s: [0.45, 0.02, LANE_W - 0.6] });
    return out;
  }, []);
  return (
    <group {...props}>
      <Flat p={[0, 0.01, 0]} s={[50, 40]} c={C.grass} />
      <Flat p={[0, 0.03, 0]} s={[50, 19]} c={C.asphalt} />
      <Flat p={[0, 0.035, 0]} s={[12, 19]} c={C.asphaltLight} />
      <Instanced items={laneLines} material={mat('#ffffff', { rough: 0.6 })} />
      {/* booths between / beside lanes */}
      {[-9, -3, 3, 9].map((z) => (
        <Booth key={z} z={z} q={q} />
      ))}
      {LANES.map((z, i) => (
        <Barrier key={z} z={z} phase={i * 0.33} />
      ))}
      {/* canopy */}
      {[-10, 10].map((z) =>
        [-5, 5].map((x) => <Cyl key={`${x}${z}`} p={[x, 3.6, z]} r={0.3} h={7.2} c={C.white} seg={12} />),
      )}
      <B p={[0, 7.6, 0]} s={[13, 0.8, 23]} c={C.white} r={0.3} q={q} />
      <B p={[0, 7.15, 0]} s={[12.6, 0.1, 22.6]} m={lightMat('#fff6e8', 0.6)} cast={false} />
      {/* big signs on both fascias */}
      <CustomsSign text={label} position={[6.7, 9.7, 0]} rotation={[0, Math.PI / 2, 0]} width={20} height={3.4} />
      <CustomsSign text={label} position={[-6.7, 9.7, 0]} rotation={[0, -Math.PI / 2, 0]} width={20} height={3.4} />
      {/* office */}
      <group position={[-12, 0, 15]}>
        <B p={[0, 2.4, 0]} s={[16, 4.8, 7]} c={C.white} r={0.3} q={q} />
        <B p={[0, 2.6, -3.52]} s={[14, 2, 0.05]} m={glassMat()} cast={false} />
        <B p={[0, 2.6, 3.52]} s={[14, 2, 0.05]} m={glassMat()} cast={false} />
        <B p={[8.02, 2.6, 0]} s={[0.05, 2, 5]} m={glassMat()} cast={false} />
        <Logo size={2.2} position={[-6.2, 2.6, 3.56]} />
        <B p={[0, 4.95, 0]} s={[16.4, 0.3, 7.4]} c={C.red} />
        {q === 'high' && <B p={[4, 5.6, 0.5]} s={[3, 1, 2]} c={C.light} />}
      </group>
      {/* inspection shed */}
      <group position={[14, 0, -15]}>
        <B p={[0, 2.8, 0]} s={[14, 5.6, 8]} c={C.offWhite} r={0.3} q={q} />
        <B p={[0, 2.2, 4.02]} s={[4, 4, 0.05]} c={C.red} cast={false} />
        <B p={[-5, 2.2, 4.02]} s={[2.4, 4, 0.05]} c={C.grey} cast={false} />
        {[3.5, 5.5].map((x) => (
          <B key={x} p={[x, 4.2, 4.02]} s={[1.4, 0.9, 0.05]} m={glassMat()} cast={false} />
        ))}
        <B p={[7.02, 4.2, 0]} s={[0.05, 0.9, 6]} m={glassMat()} cast={false} />
      </group>
      {/* flag poles */}
      {[-20, -18, -16].map((x, i) => (
        <group key={x} position={[x, 0, -12]}>
          <Cyl p={[0, 4, 0]} r={0.07} h={8} c={C.grey} seg={6} />
          <B p={[0.8, 7.2, 0]} s={[1.6, 1, 0.04]} c={[C.red, C.white, C.gold][i]} />
        </group>
      ))}
    </group>
  );
}

/** Customs gate: 3 booth lanes, lifting barriers, a canopy with big signs. 50 x 40 m. `label` changes the sign text. */
export const Customs = safe(CustomsInner, 'Customs');
