import { useMemo } from 'react';
import * as THREE from 'three';
import { C, Instanced, safe, type AssetProps, type Inst } from './shared';

function rand(seed: number) {
  let s = seed % 2147483647 || 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const crownMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, flatShading: true });
const trunkMat = new THREE.MeshStandardMaterial({ color: C.trunk, roughness: 0.9 });
const hillMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, flatShading: true });

type Pt = [number, number] | [number, number, number];
/** [x, z] or [x, y, z] -> [x, y, z] */
const to3 = (p: Pt): [number, number, number] => (p.length === 2 ? [p[0], 0, p[1]] : p);

const MINTS = [C.mint, C.mintDark, '#b6e3cf', '#86cdb0', C.mint];

export type TreesProps = AssetProps & {
  /** Explicit tree positions, [x, z] or [x, y, z] (local). If omitted, `count` trees are scattered over `area`. */
  positions?: Pt[];
  count?: number;
  area?: [number, number];
  seed?: number;
  /** Average tree height in metres (default 7). */
  height?: number;
};

function TreesInner({ quality = 'high', positions, count = 40, area = [60, 60], seed = 1, height = 7, ...props }: TreesProps) {
  const crownGeo = useMemo(() => new THREE.IcosahedronGeometry(1, quality === 'high' ? 1 : 0), [quality]);
  const trunkGeo = useMemo(() => new THREE.CylinderGeometry(0.12, 0.18, 1, 6), []);
  const { crowns, trunks } = useMemo(() => {
    const r = rand(seed * 977 + 3);
    const pts: [number, number, number][] = positions ? positions.map(to3) : Array.from({ length: count }, () => [(r() - 0.5) * area[0], 0, (r() - 0.5) * area[1]] as [number, number, number]);
    const crowns: Inst[] = [];
    const trunks: Inst[] = [];
    for (const [x, y, z] of pts) {
      const h = height * (0.7 + r() * 0.6);
      const tall = r() < 0.35; // some slim cypress-like trees
      const trunkH = h * 0.35;
      trunks.push({ p: [x, y + trunkH / 2, z], s: [h / 7, trunkH, h / 7] });
      const c = MINTS[Math.floor(r() * MINTS.length)];
      if (tall) {
        crowns.push({ p: [x, y + trunkH + h * 0.38, z], s: [h * 0.2, h * 0.45, h * 0.2], r: [0, r() * 3, 0], c });
      } else {
        crowns.push({ p: [x, y + trunkH + h * 0.28, z], s: [h * 0.32, h * 0.3, h * 0.32], r: [0, r() * 3, 0], c });
        if (quality === 'high' && r() < 0.5) crowns.push({ p: [x + h * 0.1, y + trunkH + h * 0.5, z - h * 0.05], s: [h * 0.2, h * 0.2, h * 0.2], r: [r(), r() * 3, 0], c });
      }
    }
    return { crowns, trunks };
  }, [positions, count, area, seed, height, quality]);
  return (
    <group {...props}>
      <Instanced items={trunks} geometry={trunkGeo} material={trunkMat} />
      <Instanced items={crowns} geometry={crownGeo} material={crownMat} />
    </group>
  );
}

export type HillsProps = AssetProps & {
  /** Number of hills (default 14). */
  count?: number;
  /** By default hills sit on a ring just outside a map of this size (x, z), leaving the middle free. */
  area?: [number, number];
  /** 'ring' (default: around the edge of `area`) or 'scatter' (anywhere inside `area`). */
  mode?: 'ring' | 'scatter';
  seed?: number;
  height?: number;
  positions?: Pt[];
};

function HillsInner({ quality = 'high', count = 14, area = [420, 320], mode = 'ring', seed = 1, height = 12, positions, ...props }: HillsProps) {
  const geo = useMemo(() => {
    const g = new THREE.IcosahedronGeometry(1, quality === 'high' ? 2 : 1);
    // flatten the bottom half so hills sit on the ground
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) < 0) pos.setY(i, 0);
    g.computeVertexNormals();
    return g;
  }, [quality]);
  const items = useMemo(() => {
    const r = rand(seed * 131 + 7);
    const pts: [number, number, number][] = positions
      ? positions.map(to3)
      : Array.from({ length: count }, (_, i) => {
          if (mode === 'scatter') return [(r() - 0.5) * area[0], 0, (r() - 0.5) * area[1]] as [number, number, number];
          const a = (i / count) * Math.PI * 2 + r() * 0.3;
          const k = 1.08 + r() * 0.12;
          return [Math.cos(a) * (area[0] / 2) * k, 0, Math.sin(a) * (area[1] / 2) * k] as [number, number, number];
        });
    const cols = ['#cfe8da', '#bfe1cf', '#d9eee2', '#b3dac6'];
    return pts.map(([x, y, z]) => {
      const rad = height * (1.6 + r() * 1.6);
      return { p: [x, y - 0.2, z], s: [rad, height * (0.6 + r() * 0.6), rad * (0.7 + r() * 0.5)], r: [0, r() * 6, 0], c: cols[Math.floor(r() * cols.length)] } as Inst;
    });
  }, [positions, count, area, mode, seed, height]);
  return (
    <group {...props}>
      <Instanced items={items} geometry={geo} material={hillMat} />
    </group>
  );
}

/** Instanced stylised mint-green trees. */
export const Trees = safe(TreesInner, 'Trees');
/** Soft low-poly hills (instanced). */
export const Hills = safe(HillsInner, 'Hills');
