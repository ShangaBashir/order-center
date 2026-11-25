import { Suspense, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import type { JourneyState } from './timeline';
import type { LogoTextures } from './textures';
import { glowTexture, trailTexture } from './textures';
import { ModelBoundary, useModelUrl } from './models';

/**
 * The Order Center cargo jet. Procedural (four-engine freighter with a swing-up
 * nose door), or the owner's /models/plane.glb when that file exists.
 * Local frame: forward = -Z, up = +Y, ~44 m long, wingspan ~43 m.
 */

const RED = new THREE.Color('#711612');
const GOLD = new THREE.Color('#d4af37');
const WHITE = new THREE.Color('#f3f1ec');

const R = 2.6;
const BODY_PROFILE: [number, number][] = [
  [0.0, -22.4],
  [0.35, -22.2],
  [0.9, -21],
  [1.5, -19],
  [2.1, -16],
  [2.5, -13],
  [R, -10.5],
  [R, 16],
];
const NOSE_PROFILE: [number, number][] = [
  [R, 16],
  [2.5, 17.6],
  [2.2, 19.1],
  [1.7, 20.4],
  [1.05, 21.4],
  [0.4, 21.95],
  [0, 22.1],
];

/** red belly + gold pinstripe that sweeps up towards the tail; white crown */
function livery(x: number, y: number, z: number) {
  const sweep = z > 6 ? (z - 6) * 0.32 : 0;
  const redTop = -0.25 + sweep;
  if (y < redTop) return RED;
  if (y < redTop + 0.3) return GOLD;
  void x;
  return WHITE;
}

function lathe(profile: [number, number][]) {
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(pts, 40);
  g.rotateX(-Math.PI / 2); // +Y (nose) -> -Z
  g.rotateZ(Math.PI / 2); // seam underneath
  return g;
}

function paint(g: THREE.BufferGeometry, fn: (x: number, y: number, z: number) => THREE.Color) {
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const c = fn(pos.getX(i), pos.getY(i), pos.getZ(i));
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function wingGeo(span: number, rootLE: number, rootTE: number, tipLE: number, tipTE: number, thick: number, dihedral: number) {
  const s = new THREE.Shape();
  s.moveTo(-span, tipLE);
  s.lineTo(0, rootLE);
  s.lineTo(span, tipLE);
  s.lineTo(span, tipTE);
  s.lineTo(0, rootTE);
  s.lineTo(-span, tipTE);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: true, bevelThickness: thick * 0.4, bevelSize: thick * 0.4, bevelSegments: 2 });
  g.rotateX(Math.PI / 2); // shape y -> z
  g.translate(0, thick / 2, 0);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const taper = 1 - (Math.abs(x) / span) * 0.6; // thinner towards the tip
    p.setY(i, p.getY(i) * taper + Math.abs(x) * dihedral);
  }
  g.computeVertexNormals();
  return g;
}

function finGeo() {
  const s = new THREE.Shape();
  s.moveTo(10.5, 1.6);
  s.lineTo(18.4, 12.4);
  s.lineTo(21.0, 12.4);
  s.lineTo(22.6, 1.4);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.5, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.12, bevelSegments: 2 });
  g.translate(0, 0, -0.25);
  g.rotateY(-Math.PI / 2); // shape x -> world z
  g.computeVertexNormals();
  return g;
}

/** A decal that hugs the fuselage cylinder. side +1 = right (+X), -1 = left. Never mirrored. */
function hullDecal(side: 1 | -1, zc: number, yc: number, w: number, h: number) {
  const segU = 12,
    segV = 8;
  const g = new THREE.PlaneGeometry(1, 1, segU, segV);
  const p = g.getAttribute('position');
  const rr = R + 0.03;
  const thc = Math.asin(THREE.MathUtils.clamp(yc / rr, -1, 1));
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5; // 0..1 left -> right as seen from outside
    const v = p.getY(i) + 0.5;
    const th = thc + ((v - 0.5) * h) / rr;
    const z = side === 1 ? zc + (0.5 - u) * w : zc + (u - 0.5) * w;
    p.setXYZ(i, side * rr * Math.cos(th), rr * Math.sin(th), z);
  }
  g.computeVertexNormals();
  return g;
}

type Parts = ReturnType<typeof buildParts>;
function buildParts() {
  const body = paint(lathe(BODY_PROFILE), livery);
  const nose = paint(lathe(NOSE_PROFILE), livery);
  nose.translate(0, -(R - 0.15), 16); // hinge at the crown of the cut
  const wing = paint(wingGeo(21.5, -5.5, 6.5, 8.5, 11.2, 0.55, 0.085), () => new THREE.Color('#c6c8cd'));
  const stab = paint(wingGeo(8.2, 15.2, 19.6, 19.4, 21.4, 0.3, 0.05), () => new THREE.Color('#c6c8cd'));
  const fin = paint(finGeo(), (_x, y) => (y > 11.6 ? GOLD : RED));
  return { body, nose, wing, stab, fin };
}

const ENGINES: [number, number][] = [
  [-13.2, 1.9],
  [-7.4, -0.8],
  [7.4, -0.8],
  [13.2, 1.9],
];

export type PlaneProps = { S: JourneyState; logo: LogoTextures };

function ProceduralAirframe({ S, logo, parts }: PlaneProps & { parts: Parts }) {
  const noseRef = useRef<THREE.Group>(null);
  const gearRef = useRef<THREE.Group>(null);
  const fans = useRef<THREE.Group>(null);
  const bodyMat = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.22, envMapIntensity: 1.1 }), []);
  const greyMat = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.45 }), []);
  const darkMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#0d0f13', roughness: 0.3, metalness: 0.4 }), []);
  const nacMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#f1efe9', roughness: 0.3, metalness: 0.3 }), []);
  const lipMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#d4af37', roughness: 0.25, metalness: 0.85 }), []);
  const inside = useMemo(() => new THREE.MeshStandardMaterial({ color: '#3a3d44', roughness: 0.8, side: THREE.BackSide }), []);
  const tyre = useMemo(() => new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.9 }), []);
  const metal = useMemo(() => new THREE.MeshStandardMaterial({ color: '#9aa0a8', roughness: 0.35, metalness: 0.9 }), []);
  const logoMat = useMemo(
    () => new THREE.MeshStandardMaterial({ map: logo.gold, transparent: true, roughness: 0.3, metalness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide, depthWrite: false }),
    [logo],
  );
  const finLogoW = 5.4;
  const aspect = 1.6; // logo canvases are 512x320, wordmark fitted inside
  const hullR = useMemo(() => hullDecal(1, -8.4, -1.35, 4.3, 4.3 / 1.6), []);
  const hullL = useMemo(() => hullDecal(-1, -8.4, -1.35, 4.3, 4.3 / 1.6), []);
  const fanGeo = useMemo(() => new THREE.CircleGeometry(0.95, 16), []);

  useFrame((_s, dt) => {
    if (noseRef.current) noseRef.current.rotation.x = S.noseDoor * 1.15;
    if (gearRef.current) {
      gearRef.current.visible = S.gear > 0.02;
      gearRef.current.scale.setScalar(Math.max(0.001, S.gear));
    }
    if (fans.current && !S.reduced) fans.current.children.forEach((c) => (c.rotation.z += dt * (4 + S.thrust * 30)));
  });

  return (
    <group>
      <mesh geometry={parts.body} material={bodyMat} />
      <mesh geometry={parts.body} material={inside} scale={0.985} />
      <group ref={noseRef} position={[0, R - 0.15, -16]}>
        <mesh geometry={parts.nose} material={bodyMat} />
        <mesh geometry={parts.nose} material={inside} scale={0.985} />
        {/* cockpit windows */}
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * 0.75, -0.75, -2.9]} rotation={[0.55, s * 0.5, 0]} material={darkMat}>
            <boxGeometry args={[1.1, 0.45, 0.2]} />
          </mesh>
        ))}
        {[-1, 1].map((s) => (
          <mesh key={'s' + s} position={[s * 1.55, -1.0, -2.0]} rotation={[0, s * 1.2, 0]} material={darkMat}>
            <boxGeometry args={[0.9, 0.42, 0.2]} />
          </mesh>
        ))}
      </group>
      <mesh position={[0, -1.2, 0]} geometry={parts.wing} material={greyMat} />
      <mesh position={[0, 0.9, 0]} geometry={parts.stab} material={greyMat} />
      <mesh geometry={parts.fin} material={bodyMat} />
      {/* real logo on the fin, both sides, each facing outwards (never mirrored) */}
      <mesh position={[0.4, 6.7, 18.0]} rotation={[0, Math.PI / 2, 0]} material={logoMat}>
        <planeGeometry args={[finLogoW, finLogoW / aspect]} />
      </mesh>
      <mesh position={[-0.4, 6.7, 18.0]} rotation={[0, -Math.PI / 2, 0]} material={logoMat}>
        <planeGeometry args={[finLogoW, finLogoW / aspect]} />
      </mesh>
      <mesh geometry={hullR} material={logoMat} />
      <mesh geometry={hullL} material={logoMat} />
      {/* engines */}
      <group ref={fans}>
        {ENGINES.map(([x, z]) => (
          <mesh key={'f' + x} geometry={fanGeo} material={metal} position={[x, -2.55 + Math.abs(x) * 0.085, z - 2.35]} rotation={[0, Math.PI, 0]} />
        ))}
      </group>
      {ENGINES.map(([x, z]) => {
        const y = -2.55 + Math.abs(x) * 0.085;
        return (
          <group key={x} position={[x, y, z]}>
            <mesh rotation={[Math.PI / 2, 0, 0]} material={nacMat}>
              <cylinderGeometry args={[0.95, 1.18, 5.2, 24, 1, true]} />
            </mesh>
            <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, -2.6]} material={lipMat}>
              <torusGeometry args={[1.15, 0.12, 8, 24]} />
            </mesh>
            <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 2.85]} material={darkMat}>
              <cylinderGeometry args={[0.55, 0.9, 0.9, 16]} />
            </mesh>
            <mesh position={[0, 1.15, 0.6]} material={greyMat}>
              <boxGeometry args={[0.35, 1.5, 3.4]} />
            </mesh>
          </group>
        );
      })}
      {/* landing gear */}
      <group ref={gearRef}>
        {[
          [0, -17.5, 1],
          [-3.2, 2.5, 2],
          [3.2, 2.5, 2],
          [-1.6, 4.0, 2],
          [1.6, 4.0, 2],
        ].map(([x, z, n], i) => (
          <group key={i} position={[x, -2.4, z]}>
            <mesh position={[0, -0.9, 0]} material={metal}>
              <cylinderGeometry args={[0.14, 0.14, 1.9, 8]} />
            </mesh>
            {Array.from({ length: n }).map((_, j) => (
              <mesh key={j} position={[0, -2.0, n === 1 ? 0 : (j - 0.5) * 1.3]} rotation={[0, 0, Math.PI / 2]} material={tyre}>
                <cylinderGeometry args={[0.55, 0.55, 0.9, 14]} />
              </mesh>
            ))}
          </group>
        ))}
      </group>
    </group>
  );
}

/**
 * The owner's model (Boeing 757-200PF in Order Center livery): nose +X, Y up, origin
 * near the CG, ground at y = -4.15 with the gear down, ~47.3 m long. Meshopt-compressed.
 * Rotated to our -Z forward and lifted so the wheels sit on our ground (GEAR_H).
 */
function GlbAirframe({ S, logo, url }: PlaneProps & { url: string }) {
  const gltf = useGLTF(url, false, true);
  const { scene, gears, fans } = useMemo(() => {
    const sc = gltf.scene.clone(true);
    const box = new THREE.Box3().setFromObject(sc);
    const len = Math.max(1, box.max.x - box.min.x);
    const k = Math.abs(len - 47.3) < 6 ? 1 : 47.3 / len;
    sc.scale.setScalar(k);
    const holder = new THREE.Group();
    holder.rotation.y = Math.PI / 2; // +X nose -> -Z
    holder.position.y = 4.15 * k - 4.95; // tyres on our ground
    holder.add(sc);
    const gears: { o: THREE.Object3D; axis: 'x' | 'z'; sign: number; base: THREE.Euler }[] = [];
    const fans: THREE.Object3D[] = [];
    sc.traverse((o) => {
      const n = o.name.toLowerCase();
      if (/^gear_/.test(n)) gears.push({ o, axis: n.includes('nose') ? 'z' : 'x', sign: n.endsWith('_l') ? -1 : 1, base: o.rotation.clone() });
      if (/^engine_.*_fan/.test(n)) fans.push(o);
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && /^tail_logo_[lr]/.test(n)) {
        // the panel's own material is fin red; put the gold wordmark on top of it
        const m = (mesh.material as THREE.MeshStandardMaterial).clone();
        m.map = logo.tail;
        m.color.set('#ffffff');
        m.transparent = true;
        m.metalness = 0.6;
        m.roughness = 0.3;
        mesh.material = m;
      }
    });
    return { scene: holder, gears, fans };
  }, [gltf, logo]);
  useFrame((_s, dt) => {
    const up = 1 - S.gear;
    for (const g of gears) {
      // pivot is at the strut top: swing the leg up into the bay, hide once stowed
      g.o.rotation.copy(g.base);
      if (g.axis === 'z') g.o.rotation.z += up * (Math.PI / 2);
      else g.o.rotation.x += g.sign * up * (Math.PI / 2);
      g.o.visible = S.gear > 0.03;
    }
    if (!S.reduced) for (const f of fans) f.rotation.x += dt * (4 + S.thrust * 30);
  });
  return <primitive object={scene} />;
}

/** Nav lights, strobes, landing lights, engine glow, contrails. Shared by both airframes. */
function PlaneLights({ S, glb }: { S: JourneyState; glb: boolean }) {
  // light positions for the procedural 4-engine jet or the 757 model (span 37.8 m, 2 engines)
  const tip = glb ? 18.9 : 21.8;
  const wy = glb ? 0.2 : -1.2 + 21.5 * 0.085;
  const tipZ = glb ? 7.5 : 9.6;
  const engines: [number, number, number][] = glb
    ? [
        [-5.9, -2.1, -1.5],
        [5.9, -2.1, -1.5],
      ]
    : ENGINES.map(([x, z]) => [x, -2.55 + Math.abs(x) * 0.085, z]);
  const glow = useMemo(() => glowTexture(), []);
  const warm = useMemo(() => glowTexture('rgba(255,236,200,1)', 'rgba(255,140,60,0.35)'), []);
  const trail = useMemo(() => trailTexture(), []);
  const mk = (color: string, map = glow) => new THREE.SpriteMaterial({ map, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const mats = useMemo(
    () => ({ red: mk('#ff2a2a'), green: mk('#2aff6a'), white: mk('#ffffff'), beacon: mk('#ff3020'), land: mk('#fff6e0', warm), exhaust: mk('#ffb070', warm) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const trailMat = useMemo(() => new THREE.MeshBasicMaterial({ map: trail, transparent: true, depthWrite: false, opacity: 0, side: THREE.DoubleSide, toneMapped: false, color: '#fff6ea' }), [trail]);
  const trailGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(420, 1.8);
    g.rotateY(-Math.PI / 2);
    g.translate(0, 0, 210 + 6);
    return g;
  }, []);
  const strobes = useRef<THREE.Sprite[]>([]);
  const beacons = useRef<THREE.Sprite[]>([]);
  const lands = useRef<THREE.Sprite[]>([]);
  const ex = useRef<THREE.Sprite[]>([]);
  const spot = useRef<THREE.SpotLight>(null);
  const flood = useRef<THREE.PointLight>(null);

  useFrame(() => {
    const t = S.t;
    const st = t % 1.2 < 0.06 || (t % 1.2 > 0.14 && t % 1.2 < 0.2) ? 1 : 0;
    strobes.current.forEach((s) => s && (s.material.opacity = st * (S.reduced ? 0 : 1), s.scale.setScalar(3.4)));
    const bc = 0.25 + 0.75 * Math.max(0, Math.sin(t * 5.5)) ** 4;
    beacons.current.forEach((s) => s && (s.material.opacity = bc));
    lands.current.forEach((s) => {
      if (!s) return;
      s.material.opacity = S.landingLights * (0.5 + 0.5 * S.night);
      s.scale.setScalar(4 + 6 * S.night);
    });
    ex.current.forEach((s) => {
      if (!s) return;
      s.material.opacity = (0.1 + S.thrust * 0.35) * (1 - 0.6 * S.night);
      s.scale.setScalar(1.4 + S.thrust * 1.4);
    });
    trailMat.opacity = S.contrail * 0.55;
    if (spot.current) spot.current.intensity = S.landingLights * S.night * 9000;
    if (flood.current) flood.current.intensity = S.night * 140;
  });
  return (
    <group>
      <sprite position={[-tip, wy, tipZ]} scale={2.4} material={mats.red} />
      <sprite position={[tip, wy, tipZ]} scale={2.4} material={mats.green} />
      <sprite ref={(s) => s && (strobes.current[0] = s)} position={[-tip - 0.2, wy, tipZ + 1]} material={mats.white.clone()} />
      <sprite ref={(s) => s && (strobes.current[1] = s)} position={[tip + 0.2, wy, tipZ + 1]} material={mats.white.clone()} />
      <sprite ref={(s) => s && (strobes.current[2] = s)} position={[0, 1.6, 22.6]} material={mats.white.clone()} />
      <sprite ref={(s) => s && (beacons.current[0] = s)} position={[0, R + 0.25, 1]} scale={2.2} material={mats.beacon.clone()} />
      <sprite ref={(s) => s && (beacons.current[1] = s)} position={[0, -R - 0.25, 4]} scale={2.2} material={mats.beacon.clone()} />
      {[
        [-4.2, -1.5, -4.6],
        [4.2, -1.5, -4.6],
        [0, -3.6, -17.9],
      ].map((p, i) => (
        <sprite key={i} ref={(s) => s && (lands.current[i] = s)} position={p as [number, number, number]} material={mats.land.clone()} />
      ))}
      {engines.map(([x, y, z], i) => (
        <sprite key={x} ref={(s) => s && (ex.current[i] = s)} position={[x, y, z + 3.4]} material={mats.exhaust.clone()} />
      ))}
      {engines.map(([x, y, z]) => (
        <group key={'c' + x} position={[x, y, z]}>
          <mesh geometry={trailGeo} material={trailMat} />
          <mesh geometry={trailGeo} material={trailMat} rotation={[0, 0, Math.PI / 2]} />
        </group>
      ))}
      {S.quality === 'high' && (
        <>
          <spotLight ref={spot} position={[0, -2, -20]} angle={0.45} penumbra={0.6} distance={600} decay={1.4} color="#fff1d6" intensity={0}>
            <object3D attach="target" position={[0, -12, -120]} />
          </spotLight>
          <pointLight ref={flood} position={[0, 3, 12]} color="#ffd9a0" distance={18} decay={2} intensity={0} />
        </>
      )}
    </group>
  );
}

export default function Plane({ S, logo }: PlaneProps) {
  const ref = useRef<THREE.Group>(null);
  const parts = useMemo(buildParts, []);
  useEffect(() => () => Object.values(parts).forEach((g) => g.dispose()), [parts]);
  const url = useModelUrl(S.quality === 'low' ? ['/models/plane-low.glb', '/models/plane.glb'] : ['/models/plane.glb']);
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    g.visible = S.planeVisible;
    g.position.copy(S.planePos);
    g.quaternion.copy(S.planeQuat);
  }, -1);
  const procedural = <ProceduralAirframe S={S} logo={logo} parts={parts} />;
  return (
    <group ref={ref}>
      {url ? (
        <ModelBoundary fallback={procedural}>
          <Suspense fallback={procedural}>
            <GlbAirframe S={S} logo={logo} url={url} />
          </Suspense>
        </ModelBoundary>
      ) : (
        procedural
      )}
      <PlaneLights S={S} glb={!!url} />
    </group>
  );
}
