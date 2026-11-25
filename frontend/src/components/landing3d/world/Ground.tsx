import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { MAP, ROADS, ROAD_WIDTH, WATER, inWater, rand, type V2 } from './layout';

/**
 * The ground of the logistics world: a land slab with the sea cut out (diorama look, the land
 * edge shows a thin side wall at the shore), the water, the roads with white dashes, and gentle
 * green hills around the edge of the map.
 */

export type Palette = 'warm' | 'soft';

export const PALETTES: Record<
  Palette,
  {
    bg: string;
    land: string;
    landEdge: string;
    grass: string;
    grassDark: string;
    water: string;
    waterDeep: string;
    road: string;
    sky: string;
    groundLight: string;
    sun: string;
  }
> = {
  warm: {
    bg: '#f1f0ec',
    land: '#f7f6f3',
    landEdge: '#dcd6cb',
    grass: '#b9d39c',
    grassDark: '#9cc07f',
    water: '#86bfe0',
    waterDeep: '#5e9fca',
    road: '#5d6066',
    sky: '#f3f6fb',
    groundLight: '#e4e0d8',
    sun: '#fff6ea',
  },
  soft: {
    bg: '#eef2f6',
    land: '#f7f9fb',
    landEdge: '#d3d9e0',
    grass: '#bcd5a6',
    grassDark: '#a2c38c',
    water: '#8ec3e2',
    waterDeep: '#6aa6cf',
    road: '#5a6069',
    sky: '#eef4fb',
    groundLight: '#b9c4d2',
    sun: '#fff6ea',
  },
};

const OUTER = { w: 760, d: 620 }; // land slab beyond the map edge, fades into the fog

function Land({ color, edge }: { color: string; edge: string }) {
  const geo = useMemo(() => {
    const s = new THREE.Shape();
    // Shape lives in (x, -z) so that after rotating -90deg about X it lands on (x, z)
    s.moveTo(-OUTER.w / 2, -OUTER.d / 2);
    s.lineTo(OUTER.w / 2, -OUTER.d / 2);
    s.lineTo(OUTER.w / 2, OUTER.d / 2);
    s.lineTo(-OUTER.w / 2, OUTER.d / 2);
    s.closePath();
    // the sea: the WATER polygon, extended to the far west so it opens to the horizon
    const hole = new THREE.Path();
    const pts = WATER.map(([x, z]) => [x <= -279 ? -OUTER.w / 2 + 2 : x, z] as V2);
    const rounded = roundPolygon(pts, 14);
    rounded.forEach(([x, z], i) => (i === 0 ? hole.moveTo(x, -z) : hole.lineTo(x, -z)));
    hole.closePath();
    s.holes.push(hole);
    const g = new THREE.ExtrudeGeometry(s, {
      depth: 2.2,
      bevelEnabled: false,
      curveSegments: 8,
    });
    g.rotateX(-Math.PI / 2);
    g.translate(0, -2.2, 0);
    return g;
  }, []);
  // top face = land colour, sides = edge colour (ExtrudeGeometry groups: 0 = caps, 1 = sides)
  return (
    <mesh geometry={geo} receiveShadow>
      <meshStandardMaterial attach="material-0" color={color} roughness={0.95} />
      <meshStandardMaterial attach="material-1" color={edge} roughness={0.95} />
    </mesh>
  );
}

function roundPolygon(pts: V2[], r: number): V2[] {
  const out: V2[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const a = new THREE.Vector2(p0[0] - p1[0], p0[1] - p1[1]);
    const b = new THREE.Vector2(p2[0] - p1[0], p2[1] - p1[1]);
    const ra = Math.min(r, a.length() / 2);
    const rb = Math.min(r, b.length() / 2);
    a.normalize();
    b.normalize();
    const s: V2 = [p1[0] + a.x * ra, p1[1] + a.y * ra];
    const e: V2 = [p1[0] + b.x * rb, p1[1] + b.y * rb];
    for (let k = 0; k <= 4; k++) {
      const t = k / 4;
      // quadratic bezier s -> p1 -> e
      const x = (1 - t) * (1 - t) * s[0] + 2 * (1 - t) * t * p1[0] + t * t * e[0];
      const z = (1 - t) * (1 - t) * s[1] + 2 * (1 - t) * t * p1[1] + t * t * e[1];
      out.push([x, z]);
    }
  }
  return out;
}

function Water({ color, deep, animate }: { color: string; deep: string; animate: boolean }) {
  const mat = useRef<THREE.MeshStandardMaterial>(null);
  const tex = useMemo(() => {
    // soft ripple texture: faint light streaks
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d')!;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 256, 256);
    const r = rand(3);
    g.strokeStyle = 'rgba(0,40,80,0.10)';
    g.lineWidth = 2;
    for (let i = 0; i < 70; i++) {
      const x = r() * 256;
      const y = r() * 256;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + 10, y - 3, x + 22 + r() * 16, y);
      g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(30, 30);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  useFrame((_, dt) => {
    if (!animate) return;
    tex.offset.x += dt * 0.004;
    tex.offset.y += dt * 0.002;
  });
  return (
    <group>
      {/* deep floor, gives a darker tint away from the shore */}
      <mesh rotation-x={-Math.PI / 2} position={[-200, -2.1, 40]}>
        <planeGeometry args={[700, 700]} />
        <meshBasicMaterial color={deep} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[-200, -0.7, 40]} receiveShadow>
        <planeGeometry args={[700, 700]} />
        <meshStandardMaterial ref={mat} color={color} map={tex} roughness={0.25} metalness={0.05} transparent opacity={0.88} />
      </mesh>
    </group>
  );
}

/** Rounded polyline helper shared with the trucks. */
export function roundedPolyline(pts: V2[], r = 8, steps = 5): V2[] {
  if (pts.length < 3) return pts.slice();
  const out: V2[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const a = new THREE.Vector2(p0[0] - p1[0], p0[1] - p1[1]);
    const b = new THREE.Vector2(p2[0] - p1[0], p2[1] - p1[1]);
    const ra = Math.min(r, a.length() / 2);
    const rb = Math.min(r, b.length() / 2);
    a.normalize();
    b.normalize();
    const s: V2 = [p1[0] + a.x * ra, p1[1] + a.y * ra];
    const e: V2 = [p1[0] + b.x * rb, p1[1] + b.y * rb];
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      out.push([(1 - t) * (1 - t) * s[0] + 2 * (1 - t) * t * p1[0] + t * t * e[0], (1 - t) * (1 - t) * s[1] + 2 * (1 - t) * t * p1[1] + t * t * e[1]]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** A flat ribbon along a polyline (Y = y), built as one BufferGeometry. */
function ribbonGeometry(pts: V2[], width: number, y: number) {
  const pos: number[] = [];
  const idx: number[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(n - 1, i + 1)];
    let dx = next[0] - prev[0];
    let dz = next[1] - prev[1];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    const nx = -dz * (width / 2);
    const nz = dx * (width / 2);
    pos.push(pts[i][0] + nx, y, pts[i][1] + nz, pts[i][0] - nx, y, pts[i][1] - nz);
    if (i < n - 1) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // make sure normals face up
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
  return g;
}

function Roads({ color }: { color: string }) {
  const { geos, dashes, joints } = useMemo(() => {
    const geos: THREE.BufferGeometry[] = [];
    const curb: THREE.BufferGeometry[] = [];
    const dashes: { x: number; z: number; a: number }[] = [];
    const joints: V2[] = [];
    for (const r of ROADS) {
      const pts = roundedPolyline(r.pts, 9, 6);
      geos.push(ribbonGeometry(pts, ROAD_WIDTH, 0.06));
      curb.push(ribbonGeometry(pts, ROAD_WIDTH + 1.6, 0.03));
      joints.push(r.pts[0], r.pts[r.pts.length - 1]);
      // dashes every 7 m along the centre line
      let carry = 3;
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i];
        const [bx, bz] = pts[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        const a = Math.atan2(bx - ax, bz - az);
        let d = carry;
        while (d < len) {
          const t = d / len;
          dashes.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, a });
          d += 7;
        }
        carry = d - len;
      }
    }
    return {
      geos: [...curb.map((g) => ({ g, curb: true })), ...geos.map((g) => ({ g, curb: false }))],
      dashes,
      joints,
    };
  }, []);

  const inst = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = inst.current;
    if (!m) return;
    const o = new THREE.Object3D();
    dashes.forEach((d, i) => {
      o.position.set(d.x, 0.09, d.z);
      o.rotation.set(-Math.PI / 2, 0, d.a);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  }, [dashes]);

  return (
    <group>
      {geos.map(({ g, curb }, i) => (
        <mesh key={i} geometry={g} receiveShadow renderOrder={curb ? 0 : 1}>
          <meshStandardMaterial color={curb ? '#e6e3dd' : color} roughness={0.9} polygonOffset polygonOffsetFactor={curb ? -1 : -2} />
        </mesh>
      ))}
      {/* round caps at road ends and junctions */}
      {joints.map(([x, z], i) => (
        <mesh key={`j${i}`} position={[x, 0.061, z]} rotation-x={-Math.PI / 2} receiveShadow>
          <circleGeometry args={[ROAD_WIDTH / 2, 20]} />
          <meshStandardMaterial color={color} roughness={0.9} polygonOffset polygonOffsetFactor={-2} />
        </mesh>
      ))}
      <instancedMesh ref={inst} args={[undefined, undefined, dashes.length]}>
        <planeGeometry args={[0.35, 3]} />
        <meshBasicMaterial color="#ffffff" polygonOffset polygonOffsetFactor={-3} />
      </instancedMesh>
    </group>
  );
}

/** Mix a colour toward another (softer, paler hills). */
function soften(a: string, b: string, k: number) {
  return '#' + new THREE.Color(a).lerp(new THREE.Color(b), k).getHexString();
}

/** Gentle green hills around the map edge (flattened spheres, instanced). */
function EdgeHills({ grass, grassDark }: { grass: string; grassDark: string }) {
  const hills = useMemo(() => {
    const r = rand(11);
    const out: {
      x: number;
      z: number;
      rx: number;
      rz: number;
      h: number;
      dark: boolean;
    }[] = [];
    let guard = 0;
    while (out.length < 46 && guard++ < 2000) {
      // ring outside the map rectangle
      const side = r();
      let x: number;
      let z: number;
      if (side < 0.4) {
        x = -230 + r() * 480;
        z = -MAP.depth / 2 - 85 - r() * 110; // north (further out)
      } else if (side < 0.75) {
        x = MAP.width / 2 + 85 + r() * 110; // east
        z = -200 + r() * 420;
      } else {
        x = -20 + r() * 270;
        z = MAP.depth / 2 + 85 + r() * 100; // south (east of the sea)
      }
      if (inWater(x, z) || x < -150) continue;
      const rx = 14 + r() * 16; // smaller and much flatter (design review)
      out.push({
        x,
        z,
        rx,
        rz: rx * (0.6 + r() * 0.5),
        h: 1.2 + r() * 2.4,
        dark: r() < 0.45,
      });
    }
    // (no grassy blobs inside the map edges: they looked clumsy near the camera)
    return out;
  }, []);

  const light = useRef<THREE.InstancedMesh>(null);
  const dark = useRef<THREE.InstancedMesh>(null);
  const lightList = hills.filter((h) => !h.dark);
  const darkList = hills.filter((h) => h.dark);
  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    [
      [light.current, lightList],
      [dark.current, darkList],
    ].forEach(([m, list]) => {
      const mesh = m as THREE.InstancedMesh | null;
      if (!mesh) return;
      (list as typeof hills).forEach((h, i) => {
        o.position.set(h.x, -0.5, h.z);
        o.scale.set(h.rx, h.h, h.rz);
        o.rotation.set(0, (h.x * 0.013) % Math.PI, 0);
        o.updateMatrix();
        mesh.setMatrixAt(i, o.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    });
  }, [lightList, darkList]);

  return (
    <group>
      <instancedMesh ref={light} args={[undefined, undefined, lightList.length]} castShadow receiveShadow>
        <sphereGeometry args={[1, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial color={grass} roughness={1} />
      </instancedMesh>
      <instancedMesh ref={dark} args={[undefined, undefined, darkList.length]} castShadow receiveShadow>
        <sphereGeometry args={[1, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial color={grassDark} roughness={1} />
      </instancedMesh>
    </group>
  );
}

/** Soft dark blob decal under a building (cheap ambient-occlusion look). */
let blobTex: THREE.Texture | null = null;
function getBlobTexture() {
  if (blobTex) return blobTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 10, 64, 64, 64);
  grd.addColorStop(0, 'rgba(30,40,60,0.55)');
  grd.addColorStop(0.55, 'rgba(30,40,60,0.28)');
  grd.addColorStop(1, 'rgba(30,40,60,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  blobTex = new THREE.CanvasTexture(c);
  return blobTex;
}

export function AOBlob({ position, size, strength = 0.6 }: { position: [number, number, number]; size: [number, number]; strength?: number }) {
  const tex = getBlobTexture();
  return (
    <mesh position={[position[0], 0.04, position[2]]} rotation-x={-Math.PI / 2} renderOrder={2}>
      <planeGeometry args={[size[0] * 1.25, size[1] * 1.25]} />
      <meshBasicMaterial map={tex} transparent opacity={strength} depthWrite={false} polygonOffset polygonOffsetFactor={-1} />
    </mesh>
  );
}

export default function Ground({ palette = 'warm', animate = true }: { palette?: Palette; animate?: boolean }) {
  const p = PALETTES[palette];
  return (
    <group>
      <Land color={p.land} edge={p.landEdge} />
      <Water color={p.water} deep={p.waterDeep} animate={animate} />
      <Roads color={p.road} />
      <EdgeHills grass={soften(p.grass, p.land, 0.45)} grassDark={soften(p.grassDark, p.land, 0.45)} />
    </group>
  );
}
