import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { PortraitFrame } from '../portraitFit';
import {
  BRAND,
  FitGroup,
  ObjectCanvas,
  StudioEnv,
  rng,
  smoothstep,
  useIdleClock,
  useLogo,
  useScene,
  type LogoTextures,
  type ObjectProps,
} from './shared';

/**
 * 20-40 Order Center parcels floating and slowly tumbling; with progress they
 * fly together into one neat stack on a pallet ("we consolidate your orders").
 * Mouse parallax tilts the whole cloud.
 */

const UNIT = new THREE.Vector3(0.62, 0.44, 0.52); // size of a box in the final stack
const GAP = 0.02;

/* ---------------- cardboard textures (real logo printed on) ---------------- */

function cardboardBase(x: CanvasRenderingContext2D, S: number, seed: number) {
  x.fillStyle = '#b98b57';
  x.fillRect(0, 0, S, S);
  const r = rng(seed);
  // fibres / speckle
  for (let i = 0; i < 900; i++) {
    const a = 0.04 + r() * 0.07;
    x.fillStyle = r() > 0.5 ? `rgba(80,50,20,${a})` : `rgba(255,235,200,${a})`;
    x.fillRect(r() * S, r() * S, 1 + r() * 2, 1);
  }
  // soft edge shading
  const g = x.createRadialGradient(S / 2, S / 2, S * 0.25, S / 2, S / 2, S * 0.75);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(60,35,10,0.28)');
  x.fillStyle = g;
  x.fillRect(0, 0, S, S);
}

function tape(x: CanvasRenderingContext2D, S: number) {
  const w = S * 0.22;
  x.fillStyle = BRAND.red;
  x.fillRect(S / 2 - w / 2, 0, w, S);
  x.fillStyle = 'rgba(255,255,255,0.08)';
  x.fillRect(S / 2 - w / 2, 0, w * 0.3, S);
  x.fillStyle = 'rgba(0,0,0,0.18)';
  x.fillRect(S / 2 - w / 2 - 1, 0, 1.5, S);
  x.fillRect(S / 2 + w / 2 - 0.5, 0, 1.5, S);
  return w;
}

function makeTex(draw: (x: CanvasRenderingContext2D, S: number) => void) {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const x = c.getContext('2d')!;
  draw(x, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function boxMaterials(logo: LogoTextures | null) {
  const goldImg = logo?.gold.image as CanvasImageSource | undefined;
  const origImg = logo?.original.image as CanvasImageSource | undefined;
  // +-x faces: tape running over the box, gold wordmark printed on the tape
  const taped = makeTex((x, S) => {
    cardboardBase(x, S, 1);
    const w = tape(x, S);
    if (goldImg && logo) {
      const lw = w * 0.86;
      const lh = lw / logo.wordAspect;
      for (const cy of [S * 0.25, S * 0.75]) x.drawImage(goldImg, S / 2 - lw / 2, cy - lh / 2, lw, lh);
    }
  });
  // +-z faces: the real logo label (light surface -> original colors)
  const label = makeTex((x, S) => {
    cardboardBase(x, S, 2);
    if (origImg) {
      const d = S * 0.56;
      x.save();
      x.shadowColor = 'rgba(0,0,0,0.25)';
      x.shadowBlur = 6;
      x.drawImage(origImg, S / 2 - d / 2, S / 2 - d / 2, d, d);
      x.restore();
    }
    // "fragile"-style gold arrows in the corner
    x.fillStyle = BRAND.gold;
    x.beginPath();
    x.moveTo(S * 0.12, S * 0.2);
    x.lineTo(S * 0.17, S * 0.12);
    x.lineTo(S * 0.22, S * 0.2);
    x.closePath();
    x.fill();
    x.fillRect(S * 0.155, S * 0.2, S * 0.03, S * 0.07);
  });
  // top/bottom: the same tape, turned 90 degrees so it runs along x and down the +-x faces
  const top = makeTex((x, S) => {
    x.translate(S / 2, S / 2);
    x.rotate(Math.PI / 2);
    x.translate(-S / 2, -S / 2);
    cardboardBase(x, S, 3);
    const w = tape(x, S);
    if (goldImg && logo) {
      const lw = w * 0.86;
      const lh = lw / logo.wordAspect;
      x.drawImage(goldImg, S / 2 - lw / 2, S / 2 - lh / 2, lw, lh);
    }
  });
  const mk = (map: THREE.Texture) => new THREE.MeshStandardMaterial({ map, roughness: 0.85, metalness: 0 });
  const t = mk(taped);
  const l = mk(label);
  const tp = mk(top);
  return [t, t, tp, tp, l, l];
}

/* ---------------- layout ---------------- */

function stackSlots(layers: [number, number][]) {
  const slots: THREE.Vector3[] = [];
  layers.forEach(([nx, nz], ly) => {
    for (let ix = 0; ix < nx; ix++)
      for (let iz = 0; iz < nz; iz++)
        slots.push(
          new THREE.Vector3(
            (ix - (nx - 1) / 2) * (UNIT.x + GAP),
            ly * (UNIT.y + GAP) + UNIT.y / 2,
            (iz - (nz - 1) / 2) * (UNIT.z + GAP),
          ),
        );
  });
  return slots;
}

type Parcel = {
  scatter: THREE.Vector3;
  size: THREE.Vector3;
  slot: THREE.Vector3;
  spinAxis: THREE.Vector3;
  spinSpeed: number;
  q0: THREE.Quaternion;
  phase: number;
  delay: number;
};

function useParcels(count: 'high' | 'low') {
  return useMemo(() => {
    const layers: [number, number][] = count === 'high' ? [[4, 3], [4, 3], [3, 2]] : [[3, 3], [3, 3], [2, 1]];
    const slots = stackSlots(layers);
    const r = rng(42);
    const sizes = [
      new THREE.Vector3(0.62, 0.44, 0.52),
      new THREE.Vector3(0.8, 0.36, 0.55),
      new THREE.Vector3(0.45, 0.45, 0.45),
      new THREE.Vector3(0.7, 0.3, 0.42),
      new THREE.Vector3(0.38, 0.52, 0.34),
    ];
    const list: Parcel[] = slots.map((slot, i) => {
      // scatter in a wide flat ellipsoid, keeping the middle a bit open
      const a = r() * Math.PI * 2;
      const rad = 0.45 + Math.sqrt(r()) * 0.55;
      const scatter = new THREE.Vector3(Math.cos(a) * rad * 3.7, (r() - 0.5) * 3.1, Math.sin(a) * rad * 2.4 - 0.4);
      const s = sizes[Math.floor(r() * sizes.length)].clone().multiplyScalar(0.85 + r() * 0.35);
      const q0 = new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6.28, r() * 6.28, r() * 6.28));
      return {
        scatter,
        size: s,
        slot,
        spinAxis: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
        spinSpeed: 0.15 + r() * 0.35,
        q0,
        phase: r() * 6.28,
        delay: (i / slots.length) * 0.32,
      };
    });
    return { list, height: layers.length * (UNIT.y + GAP), w: layers[0][0] * (UNIT.x + GAP), d: layers[0][1] * (UNIT.z + GAP) };
  }, [count]);
}

/* ---------------- scene ---------------- */

const _q = new THREE.Quaternion();
const _id = new THREE.Quaternion();
const _v = new THREE.Vector3();

function Storm() {
  const { progress, pointer, quality } = useScene();
  const clock = useIdleClock();
  const logo = useLogo();
  const { list, height, w, d } = useParcels(quality);
  const mats = useMemo(() => boxMaterials(logo), [logo]);
  const geo = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  const root = useRef<THREE.Group>(null);
  const pallet = useRef<THREE.Group>(null);
  const palletMats = useRef<THREE.MeshStandardMaterial[]>([]);
  const baseY = -height / 2 - 0.25;

  useFrame((_, dt) => {
    const t = clock(_.clock.elapsedTime);
    const p = progress.current;
    list.forEach((it, i) => {
      const m = refs.current[i];
      if (!m) return;
      const k = smoothstep(0.08 + it.delay, 0.5 + it.delay, p);
      const float = 1 - k;
      // floating position with a gentle bob and slow orbit
      const orbit = t * 0.05;
      _v.copy(it.scatter).applyAxisAngle(THREE.Object3D.DEFAULT_UP, orbit);
      _v.y += Math.sin(t * 0.8 + it.phase) * 0.12;
      const sx = _v.x, sy = _v.y, sz = _v.z;
      m.position.set(
        THREE.MathUtils.lerp(sx, it.slot.x, k),
        THREE.MathUtils.lerp(sy, it.slot.y + baseY, k) + Math.sin(k * Math.PI) * 0.6,
        THREE.MathUtils.lerp(sz, it.slot.z, k),
      );
      _q.setFromAxisAngle(it.spinAxis, t * it.spinSpeed * float + it.phase).premultiply(it.q0);
      m.quaternion.slerpQuaternions(_q, _id, k);
      m.scale.lerpVectors(it.size, UNIT, k);
    });
    // pallet fades / rises in as the stack forms
    const pk = smoothstep(0.55, 0.9, p);
    if (pallet.current) {
      pallet.current.position.y = baseY - 0.09 - (1 - pk) * 0.4;
      pallet.current.visible = pk > 0.01;
    }
    palletMats.current.forEach((pm) => (pm.opacity = pk));
    // mouse parallax + slow drift of the whole group
    const g = root.current;
    if (g) {
      g.scale.setScalar(1 + 0.75 * smoothstep(0.3, 1, p));
      const tx = pointer.current.y * 0.18 + 0.12;
      const ty = pointer.current.x * 0.3 + Math.sin(t * 0.1) * 0.08 * (1 - p) - 0.95 * p + 0.25;
      const f = 1 - Math.exp(-Math.min(dt, 0.1) * 3);
      g.rotation.x += (tx - g.rotation.x) * f;
      g.rotation.y += (ty - g.rotation.y) * f;
    }
  });

  return (
    <group ref={root} rotation={[0.12, 0.25, 0]}>
      {list.map((_, i) => (
        <mesh
          key={i}
          ref={(m) => {
            refs.current[i] = m;
          }}
          geometry={geo}
          material={mats}
        />
      ))}
      <group ref={pallet} visible={false}>
        <mesh>
          <boxGeometry args={[w + 0.25, 0.16, d + 0.25]} />
          <meshStandardMaterial
            ref={(m) => {
              if (m && !palletMats.current.includes(m)) palletMats.current.push(m);
            }}
            color={BRAND.navy}
            metalness={0.4}
            roughness={0.45}
            transparent
          />
        </mesh>
        <mesh position={[0, 0.082, 0]}>
          <boxGeometry args={[w + 0.27, 0.012, d + 0.27]} />
          <meshStandardMaterial
            ref={(m) => {
              if (m && !palletMats.current.includes(m)) palletMats.current.push(m);
            }}
            color={BRAND.gold}
            metalness={0.9}
            roughness={0.25}
            transparent
          />
        </mesh>
      </group>
    </group>
  );
}

export default function ParcelStorm3D(props: ObjectProps) {
  const subject = useRef<THREE.Group>(null);
  return (
    <ObjectCanvas {...props} camera={{ position: [0, 0.9, 10], fov: 36 }}>
      <StudioEnv intensity={0.5} />
      <hemisphereLight args={['#fff1dc', '#1a1030', 0.85]} />
      <directionalLight position={[3, 6, 5]} intensity={2.1} color="#fff4e2" />
      <directionalLight position={[-5, 1, -3]} intensity={1.1} color={BRAND.gold} />
      <pointLight position={[0, -3, 3]} intensity={6} distance={12} color={BRAND.redBright} />
      <FitGroup baseAspect={1.5} strength={0.55}>
        <group ref={subject}>
          <Storm />
        </group>
      </FitGroup>
      <PortraitFrame subject={subject} />
    </ObjectCanvas>
  );
}
