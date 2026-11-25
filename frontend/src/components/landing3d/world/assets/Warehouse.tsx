import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { B, C, Cyl, Flat, Instanced, lightMat, Logo, mat, safe, SignPost, type AssetProps, type Inst, type Quality } from './shared';

/**
 * Footprint 80 (X) x 60 (Z). CUTAWAY: no roof, the front (+Z) wall is cut low so the
 * inside reads from an isometric camera at +X/+Z. Loading docks (red doors) on the -Z facade;
 * logo on the +X and -Z facades and inside the back wall.
 */
export const WAREHOUSE_SIZE = [80, 60] as const;

const WX = 35; // half width of the hall
const WZ = 24; // half depth
const WH = 10; // wall height
const CARD = [C.cardboard, C.cardboardLight, '#b98d58', C.cardboard, '#e2c79c', C.white];

function rand(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/* ------------------------------ racks ------------------------------ */

const RACK_ROWS = [-20.5, -17.5, -9.5, -6.5]; // back-to-back pairs with an aisle between
const RACK_X0 = -30;
const RACK_BAYS = 14;
const BAY = 2.8;
const LEVELS = [0.15, 2.0, 3.85, 5.7];

function Racks({ q }: { q: Quality }) {
  const { uprights, beams, parcels } = useMemo(() => {
    const r = rand(11);
    const up: Inst[] = [];
    const bm: Inst[] = [];
    const pc: Inst[] = [];
    const levels = q === 'high' ? LEVELS : LEVELS.slice(0, 3);
    for (const z of RACK_ROWS) {
      for (let b = 0; b <= RACK_BAYS; b++) {
        const x = RACK_X0 + b * BAY;
        up.push({ p: [x, 3.6, z - 0.55], s: [0.14, 7.2, 0.14] });
        up.push({ p: [x, 3.6, z + 0.55], s: [0.14, 7.2, 0.14] });
      }
      for (const y of levels) {
        bm.push({ p: [RACK_X0 + (RACK_BAYS * BAY) / 2, y + 0.05, z - 0.55], s: [RACK_BAYS * BAY, 0.14, 0.1] });
        bm.push({ p: [RACK_X0 + (RACK_BAYS * BAY) / 2, y + 0.05, z + 0.55], s: [RACK_BAYS * BAY, 0.14, 0.1] });
        for (let b = 0; b < RACK_BAYS; b++) {
          const bx = RACK_X0 + b * BAY + BAY / 2;
          // pallet
          if (r() < 0.12) continue;
          pc.push({ p: [bx, y + 0.2, z], s: [2.3, 0.15, 1.1], c: '#c7b299' });
          const n = 1 + Math.floor(r() * 3);
          let x = bx - 1.05;
          for (let k = 0; k < n && x < bx + 1.0; k++) {
            const w = 0.55 + r() * 0.35;
            const h = 0.5 + r() * 0.9;
            const d = 0.8 + r() * 0.25;
            pc.push({ p: [x + w / 2, y + 0.28 + h / 2, z], s: [w, h, d], c: CARD[Math.floor(r() * CARD.length)] });
            if (h < 0.8 && r() < 0.6) pc.push({ p: [x + w / 2, y + 0.28 + h + 0.22, z], s: [w * 0.8, 0.44, d * 0.8], c: CARD[Math.floor(r() * CARD.length)] });
            x += w + 0.06;
          }
        }
      }
    }
    return { uprights: up, beams: bm, parcels: pc };
  }, [q]);
  return (
    <>
      <Instanced items={uprights} material={mat(C.red, { rough: 0.6 })} />
      <Instanced items={beams} material={mat('#e7763a', { rough: 0.6 })} />
      <Instanced items={parcels} material={mat('#ffffff', { rough: 0.85 })} />
    </>
  );
}

/* ---------------------------- conveyor ----------------------------- */

const LOOP = { cx: -5, cz: 12, ls: 34, r: 5 };
const LOOP_LEN = 2 * LOOP.ls + 2 * Math.PI * LOOP.r;

function loopPoint(u: number, out: THREE.Vector3) {
  const { cx, cz, ls, r } = LOOP;
  let d = (((u % 1) + 1) % 1) * LOOP_LEN;
  if (d < ls) return { p: out.set(cx - ls / 2 + d, 0, cz + r), yaw: 0 };
  d -= ls;
  const arc = Math.PI * r;
  if (d < arc) {
    const a = d / r; // 0..PI, around right end
    return { p: out.set(cx + ls / 2 + Math.sin(a) * r, 0, cz + Math.cos(a) * r), yaw: a };
  }
  d -= arc;
  if (d < ls) return { p: out.set(cx + ls / 2 - d, 0, cz - r), yaw: Math.PI };
  d -= ls;
  const a = d / r;
  return { p: out.set(cx - ls / 2 - Math.sin(a) * r, 0, cz - Math.cos(a) * r), yaw: Math.PI + a };
}

const BELT_Y = 1.0;

function Conveyor({ q }: { q: Quality }) {
  const { belt, legs, rails } = useMemo(() => {
    const belt: Inst[] = [];
    const legs: Inst[] = [];
    const rails: Inst[] = [];
    const v = new THREE.Vector3();
    const N = q === 'high' ? 120 : 60;
    for (let i = 0; i < N; i++) {
      const { p, yaw } = loopPoint(i / N, v);
      belt.push({ p: [p.x, BELT_Y - 0.08, p.z], s: [LOOP_LEN / N + 0.05, 0.12, 1.4], r: [0, yaw, 0] });
      // side rails offset perpendicular
      const nx = Math.sin(yaw);
      const nz = Math.cos(yaw);
      for (const s of [-0.78, 0.78]) rails.push({ p: [p.x + nx * s, BELT_Y + 0.05, p.z + nz * s], s: [LOOP_LEN / N + 0.05, 0.2, 0.08], r: [0, yaw, 0] });
      if (i % 6 === 0) legs.push({ p: [p.x, (BELT_Y - 0.15) / 2, p.z], s: [0.12, BELT_Y - 0.15, 1.1], r: [0, yaw, 0] });
    }
    return { belt, legs, rails };
  }, [q]);

  const COUNT = q === 'high' ? 26 : 14;
  const sizes = useMemo(() => {
    const r = rand(5);
    return Array.from({ length: COUNT }, () => ({ w: 0.6 + r() * 0.4, h: 0.4 + r() * 0.4, d: 0.6 + r() * 0.3, c: CARD[Math.floor(r() * 4)] }));
  }, [COUNT]);
  const ref = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const m = useMemo(() => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 }), []);
  const tmp = useMemo(() => ({ o: new THREE.Object3D(), v: new THREE.Vector3(), col: new THREE.Color() }), []);
  const colored = useRef(false);
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (!mesh) return;
    const t = clock.elapsedTime;
    for (let i = 0; i < COUNT; i++) {
      const u = i / COUNT + t * 0.018;
      const { p, yaw } = loopPoint(u, tmp.v);
      const s = sizes[i];
      tmp.o.position.set(p.x, BELT_Y + s.h / 2, p.z);
      tmp.o.rotation.set(0, yaw, 0);
      tmp.o.scale.set(s.w, s.h, s.d);
      tmp.o.updateMatrix();
      mesh.setMatrixAt(i, tmp.o.matrix);
      if (!colored.current) mesh.setColorAt(i, tmp.col.set(s.c));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (!colored.current && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    colored.current = true;
  });

  const { cx, cz, ls, r } = LOOP;
  return (
    <group>
      <Instanced items={belt} material={mat(C.dark, { rough: 0.5 })} />
      <Instanced items={rails} material={mat(C.light, { rough: 0.5, metal: 0.3 })} />
      <Instanced items={legs} material={mat(C.grey, { metal: 0.3, rough: 0.5 })} />
      <instancedMesh ref={ref} args={[geo, m, COUNT]} castShadow frustumCulled={false} />
      {/* scanner arch at "Checked" */}
      <group position={[cx, 0, cz + r]}>
        <B p={[0, 1.6, -0.95]} s={[0.3, 3.2, 0.3]} c={C.white} />
        <B p={[0, 1.6, 0.95]} s={[0.3, 3.2, 0.3]} c={C.white} />
        <B p={[0, 3.2, 0]} s={[0.9, 0.5, 2.3]} c={C.red} />
        <B p={[0, 2.92, 0]} s={[0.5, 0.06, 1.6]} m={lightMat('#7fd6ff', 1.5)} cast={false} />
      </group>
      {/* labels along the loop */}
      <SignPost text="Received" position={[cx - ls / 2 + 3, 0, cz + r + 1.9]} />
      <SignPost text="Checked" position={[cx + 1.8, 0, cz + r + 1.9]} />
      <SignPost text="Shipped" position={[cx + ls / 2 - 3, 0, cz + r + 1.9]} />
      {/* packing tables inside the loop */}
      {[-14, -4, 6].map((x) => (
        <group key={x} position={[x, 0, cz]}>
          <B p={[0, 0.9, 0]} s={[5, 0.12, 2.4]} c={C.white} r={0.04} q={q} />
          <B p={[0, 0.45, 0]} s={[4.6, 0.9, 0.1]} c={C.light} />
          <B p={[-1.2, 1.25, 0]} s={[0.8, 0.6, 0.6]} c={C.cardboard} />
          <B p={[1.1, 1.2, 0.3]} s={[0.6, 0.5, 0.5]} c={C.cardboardLight} />
        </group>
      ))}
    </group>
  );
}

/* ---------------------------- forklift ----------------------------- */

function Forklift({ q }: { q: Quality }) {
  const ref = useRef<THREE.Group>(null);
  const forks = useRef<THREE.Group>(null);
  const yawRef = useRef(0);
  const aisleZ = -2.2; // front cross-aisle, between the racks and the conveyor
  useFrame(({ clock }, dt) => {
    const g = ref.current;
    if (!g) return;
    const t = clock.elapsedTime * 0.22;
    // drive along the aisle with pauses at the ends
    const s = Math.sin(t);
    const x = 2 + Math.sign(s) * Math.pow(Math.abs(s), 0.6) * 20;
    const vx = Math.cos(t);
    g.position.set(x, 0, aisleZ);
    const target = vx >= 0 ? 0 : Math.PI;
    yawRef.current += (target - yawRef.current) * Math.min(1, dt * 3);
    g.rotation.y = yawRef.current;
    if (forks.current) forks.current.position.y = 0.25 + Math.max(0, Math.abs(s) - 0.85) * 18;
  });
  return (
    <group ref={ref}>
      <B p={[0, 0.75, 0]} s={[2.2, 0.9, 1.2]} c={C.red} r={0.12} q={q} />
      <B p={[-1.05, 0.95, 0]} s={[0.5, 1.1, 1.15]} c={C.dark} r={0.1} q={q} />
      {/* overhead guard */}
      {[
        [-0.7, -0.5],
        [-0.7, 0.5],
        [0.5, -0.5],
        [0.5, 0.5],
      ].map(([x, z]) => (
        <B key={`${x}${z}`} p={[x, 1.75, z]} s={[0.08, 1.2, 0.08]} c={C.dark} />
      ))}
      <B p={[-0.1, 2.38, 0]} s={[1.4, 0.08, 1.15]} c={C.white} />
      <B p={[-0.3, 1.45, 0]} s={[0.5, 0.5, 0.5]} c={C.black} />
      {/* wheels */}
      {[
        [0.7, 0.62],
        [0.7, -0.62],
        [-0.8, 0.62],
        [-0.8, -0.62],
      ].map(([x, z]) => (
        <Cyl key={`${x}${z}`} p={[x, 0.3, z]} r={0.3} h={0.22} c={C.black} rot={[Math.PI / 2, 0, 0]} seg={12} />
      ))}
      {/* mast + forks */}
      <B p={[1.2, 1.6, 0.35]} s={[0.12, 3.2, 0.12]} c={C.dark} />
      <B p={[1.2, 1.6, -0.35]} s={[0.12, 3.2, 0.12]} c={C.dark} />
      <group ref={forks}>
        <B p={[1.3, 0.4, 0]} s={[0.1, 0.8, 1]} c={C.dark} />
        <B p={[1.9, 0.05, 0.3]} s={[1.2, 0.06, 0.12]} c={C.dark} />
        <B p={[1.9, 0.05, -0.3]} s={[1.2, 0.06, 0.12]} c={C.dark} />
        <B p={[1.95, 0.15, 0]} s={[1.1, 0.12, 1]} c={'#c7b299'} />
        <B p={[1.95, 0.6, 0]} s={[0.9, 0.8, 0.9]} c={C.cardboard} />
      </group>
    </group>
  );
}

/* ------------------------------ shell ------------------------------ */

function Shell({ q }: { q: Quality }) {
  const wall = mat(C.white, { rough: 0.85 });
  const T = 0.6;
  const floorLines = useMemo(() => {
    const out: Inst[] = [];
    out.push({ p: [-4, 0.06, -13.5], s: [46, 0.02, 0.18] });
    out.push({ p: [-4, 0.06, -2.5], s: [52, 0.02, 0.18] });
    out.push({ p: [-4, 0.06, 20.5], s: [52, 0.02, 0.18] });
    out.push({ p: [21.5, 0.06, -10], s: [0.18, 0.02, 26] });
    return out;
  }, []);
  const pilasters = useMemo(() => {
    const out: Inst[] = [];
    for (let x = -WX; x <= WX; x += 7) out.push({ p: [x, WH / 2, -WZ - T / 2 - 0.25], s: [0.6, WH, 0.5] });
    for (let z = -WZ; z <= WZ; z += 8) out.push({ p: [-WX - T / 2 - 0.25, WH / 2, z], s: [0.5, WH, 0.6] });
    return out;
  }, []);
  return (
    <group>
      {/* apron + floor */}
      <Flat p={[0, 0.01, 0]} s={[80, 60]} c={'#cfcdc8'} />
      <B p={[0, 0.1, 0]} s={[WX * 2, 0.2, WZ * 2]} c={'#e9e7e2'} cast={false} />
      <Instanced items={floorLines} material={mat(C.gold, { rough: 0.6 })} />
      {/* back wall (-Z) + left wall (-X): full height */}
      <B p={[0, WH / 2, -WZ - T / 2]} s={[WX * 2 + T * 2, WH, T]} m={wall} />
      <B p={[-WX - T / 2, WH / 2, 0]} s={[T, WH, WZ * 2]} m={wall} />
      {q === 'high' && <Instanced items={pilasters} material={mat(C.offWhite)} />}
      {/* right wall (+X) with loading docks: full height, cut at the front corner */}
      <B p={[WX + T / 2, WH / 2, -4]} s={[T, WH, WZ * 2 - 8]} m={wall} />
      {/* front wall (+Z): cut low */}
      <B p={[0, 0.7, WZ + T / 2]} s={[WX * 2 + T * 2, 1.4, T]} m={wall} />
      <B p={[WX + T / 2, 0.7, WZ - 4]} s={[T, 1.4, 8]} m={wall} />
      {/* section-cut caps (red) on top of the cut walls */}
      <B p={[0, 1.42, WZ + T / 2]} s={[WX * 2 + T * 2, 0.06, T + 0.02]} c={C.red} cast={false} />
      <B p={[WX + T / 2, 1.42, WZ - 4]} s={[T + 0.02, 0.06, 8]} c={C.red} cast={false} />
      {/* red coping + gold line along full walls */}
      <B p={[0, WH + 0.2, -WZ - T / 2]} s={[WX * 2 + T * 2 + 0.2, 0.4, T + 0.2]} c={C.red} />
      <B p={[-WX - T / 2, WH + 0.2, 0]} s={[T + 0.2, 0.4, WZ * 2]} c={C.red} />
      <B p={[WX + T / 2, WH + 0.2, -4]} s={[T + 0.2, 0.4, WZ * 2 - 8]} c={C.red} />
      {/* grey plinth band outside */}
      <B p={[WX + T + 0.01, 0.6, -4]} s={[0.04, 1.2, WZ * 2 - 8]} c={C.grey} cast={false} />
      {/* logo on the +X facade and inside the back wall */}
      <Logo size={6.5} position={[WX + T + 0.04, 6.4, -14]} rotation={[0, Math.PI / 2, 0]} />
      <Logo size={6} position={[-24, 6.2, -WZ + 0.02]} />
      <Logo size={6.5} position={[-14, 6.2, -WZ - T - 0.3]} rotation={[0, Math.PI, 0]} />
      {/* sloped cut-roof hint: a few bare roof trusses */}
      {q === 'high' &&
        [-28, -14, 0, 14, 28].map((x) => (
          <group key={x}>
            <B p={[x, WH - 0.2, -WZ + 4]} s={[0.25, 0.4, 8]} c={C.grey} />
          </group>
        ))}
      {/* windows strip high on the back wall (inside view) */}
      {[-14, -4, 6, 16, 26].map((x) => (
        <B key={x} p={[x, 8.2, -WZ + 0.02]} s={[6, 1.2, 0.04]} m={mat(C.glass, { rough: 0.2, metal: 0.3 })} cast={false} />
      ))}
    </group>
  );
}

const DOORS = [10.5, 17.5, 24.5, 31.5];

function Docks({ q }: { q: Quality }) {
  const cx = 21;
  const zf = -WZ - T_OUT; // outer face of the back wall
  return (
    <group>
      {/* dock apron + canopy */}
      <Flat p={[cx, 0.03, zf - 2.6]} s={[28, 4.6]} c={C.asphalt} />
      <B p={[cx, 5.2, zf - 2.2]} s={[28, 0.3, 4]} c={C.white} r={0.1} q={q} />
      <B p={[cx, 5.2, zf - 4.15]} s={[28, 0.32, 0.1]} c={C.red} />
      <B p={[cx, 0.08, zf - 5]} s={[28, 0.16, 0.25]} c={C.gold} cast={false} />
      {DOORS.map((x) => (
        <group key={x}>
          {/* outside (built facing +X, turned to face -Z) */}
          <group position={[x, 0, zf]} rotation={[0, Math.PI / 2, 0]}>
            <B p={[0.02, 2.4, 0]} s={[0.06, 3.6, 3.4]} c={C.red} r={0.03} q={q} />
            {q === 'high' && [1.2, 1.9, 2.6, 3.3].map((y) => <B key={y} p={[0.06, y, 0]} s={[0.02, 0.04, 3.3]} c={C.redBright} cast={false} />)}
            <B p={[0.04, 4.4, 0]} s={[0.12, 0.3, 3.8]} c={C.dark} />
            <B p={[0.6, 0.6, 0]} s={[1.2, 1.2, 3.4]} c={C.light} />
            {[-1.4, 1.4].map((dz) => (
              <B key={dz} p={[0.2, 1.3, dz]} s={[0.35, 0.5, 0.3]} c={C.black} />
            ))}
            <mesh position={[0.3, 4.75, 0]} material={lightMat('#7cff9a', 1.2)}>
              <sphereGeometry args={[0.1, 8, 8]} />
            </mesh>
          </group>
          {/* inside face of the same door */}
          <B p={[x, 2.4, -WZ + 0.03]} s={[3.4, 3.6, 0.06]} c={C.red} cast={false} />
          <B p={[x, 0.25, -WZ + 1.2]} s={[3.2, 0.06, 2]} c={C.gold} cast={false} />
        </group>
      ))}
    </group>
  );
}
const T_OUT = 0.6;

/** Pallets of parcels waiting near the docks. */
function Staging({ q }: { q: Quality }) {
  const items = useMemo(() => {
    const r = rand(99);
    const out: Inst[] = [];
    for (let i = 0; i < (q === 'high' ? 4 : 2); i++) {
      for (let j = 0; j < 3; j++) {
        const x = 15 + j * 3.4;
        const z = -19.5 + i * 4.2;
        out.push({ p: [x, 0.28, z], s: [2.4, 0.16, 2.4], c: '#c7b299' });
        const layers = 1 + Math.floor(r() * 3);
        for (let l = 0; l < layers; l++)
          for (const [dx, dz] of [[-0.55, -0.55], [0.55, -0.55], [-0.55, 0.55], [0.55, 0.55]])
            if (r() > 0.15) out.push({ p: [x + dx, 0.36 + 0.45 + l * 0.9, z + dz], s: [1.05, 0.88, 1.05], c: CARD[Math.floor(r() * 4)] });
      }
    }
    return out;
  }, [q]);
  return <Instanced items={items} material={mat('#ffffff', { rough: 0.85 })} />;
}

function WarehouseInner({ quality = 'high', ...props }: AssetProps) {
  const q = quality;
  return (
    <group {...props}>
      <Shell q={q} />
      <Racks q={q} />
      <Conveyor q={q} />
      <Forklift q={q} />
      <Staging q={q} />
      <Docks q={q} />
      {/* small office pod in the front-right corner */}
      <group position={[29, 0, 15]}>
        <B p={[0, 1.6, 0]} s={[10, 3.2, 9]} c={C.offWhite} r={0.2} q={q} />
        <B p={[0, 1.8, 4.52]} s={[8, 1.6, 0.05]} m={mat(C.glass, { rough: 0.2, metal: 0.3 })} cast={false} />
        <B p={[0, 3.3, 0]} s={[10.2, 0.2, 9.2]} c={C.red} />
      </group>
    </group>
  );
}

/** Cutaway warehouse: racks of parcels, a moving conveyor loop with Received/Checked/Shipped signs, a forklift, red loading docks on -Z. 80 x 60 m. */
export const Warehouse = safe(WarehouseInner, 'Warehouse');
