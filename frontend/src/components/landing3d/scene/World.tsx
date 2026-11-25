import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { makeAsphaltTexture, makeGlowTexture, makeStreakTexture } from './textures';
import { story } from './story';

/** Road, lane markings, street lamps, skyline bokeh, rain. Everything that scrolls uses modulo offsets. */

const ROAD_W = 16;
const ROAD_LEN = 420;
const ROAD_START = 210; // road runs from z = +210 (ahead of the truck) to -210 (behind)
const DASH_PERIOD = 9;
const LAMP_PERIOD = 26;
const LAMP_COUNT = 16;
const LAMP_AHEAD = 6; // lamps placed ahead of the truck (seen during the 360 orbit)
const LAMP_X = ROAD_W / 2 + 2.4;

type P = { quality: 'high' | 'low'; speed: number; animate: boolean };

export function Road({ quality, speed, animate }: P) {
  const asphalt = useMemo(() => {
    const t = makeAsphaltTexture();
    t.repeat.set(4, ROAD_LEN / 4);
    return t;
  }, []);
  const dashes = useRef<THREE.Group>(null);

  useFrame((_, dt) => {
    if (!animate) return;
    const d = Math.min(dt, 0.05) * speed * story.speedK;
    if (dashes.current) {
      dashes.current.position.z -= d;
      if (dashes.current.position.z < -DASH_PERIOD) dashes.current.position.z += DASH_PERIOD;
    }
    asphalt.offset.y -= d / 4;
  });

  const dashZ = useMemo(() => Array.from({ length: Math.ceil(ROAD_LEN / DASH_PERIOD) }, (_, i) => ROAD_START - i * DASH_PERIOD), []);
  const lineMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#e9e4d8', roughness: 0.4, emissive: '#3a3020', emissiveIntensity: 0.3 }), []);
  const yellowMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#d9a531', roughness: 0.4, emissive: '#3a2a08', emissiveIntensity: 0.4 }), []);

  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, ROAD_START - ROAD_LEN / 2]}>
        <planeGeometry args={[ROAD_W, ROAD_LEN]} />
        <meshStandardMaterial
          map={asphalt}
          color={quality === 'high' ? '#17181d' : '#25262c'}
          metalness={0.78}
          roughness={0.16}
          envMapIntensity={0.35}
          transparent={quality === 'high'}
          opacity={quality === 'high' ? 0.86 : 1}
          depthWrite
        />
      </mesh>
      {/* shoulders / ground */}
      {[-1, 1].map((s) => (
        <mesh key={s} rotation={[-Math.PI / 2, 0, 0]} position={[s * (ROAD_W / 2 + 200), -0.02, ROAD_START - ROAD_LEN / 2]}>
          <planeGeometry args={[400, ROAD_LEN]} />
          <meshStandardMaterial color="#0c0c0f" roughness={0.95} />
        </mesh>
      ))}
      {/* solid edge lines (static: no visible motion along a solid line) */}
      {[-1, 1].map((s) => (
        <mesh key={s} rotation={[-Math.PI / 2, 0, 0]} position={[s * (ROAD_W / 2 - 0.5), 0.01, ROAD_START - ROAD_LEN / 2]} material={s < 0 ? yellowMat : lineMat}>
          <planeGeometry args={[0.18, ROAD_LEN]} />
        </mesh>
      ))}
      {/* scrolling dashed lane lines */}
      <group ref={dashes}>
        {dashZ.map((z) =>
          [-2.7, 2.7].map((x) => (
            <mesh key={`${z}${x}`} rotation={[-Math.PI / 2, 0, 0]} position={[x, 0.011, z]} material={lineMat}>
              <planeGeometry args={[0.16, 3.2]} />
            </mesh>
          )),
        )}
      </group>
      {/* curbs */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (ROAD_W / 2 + 0.15), 0.08, ROAD_START - ROAD_LEN / 2]}>
          <boxGeometry args={[0.3, 0.16, ROAD_LEN]} />
          <meshStandardMaterial color="#2b2b30" roughness={0.7} />
        </mesh>
      ))}
    </group>
  );
}

/** Street lamps on both sides, scrolling; a few carry real point lights. */
export function Lamps({ quality, speed, animate, mirror = false }: P & { mirror?: boolean }) {
  const group = useRef<THREE.Group>(null);
  const glow = useMemo(() => makeGlowTexture('rgba(255,236,200,1)', 'rgba(255,150,50,0.5)'), []);
  const poleMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#1b1b20', metalness: 0.8, roughness: 0.4 }), []);
  const headMat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffb15a').multiplyScalar(5), toneMapped: false }), []);
  const lit = quality === 'high' ? 4 : 2;
  const streak = useMemo(() => makeStreakTexture(), []);

  useFrame((_, dt) => {
    if (!animate || !group.current) return;
    group.current.position.z -= Math.min(dt, 0.05) * speed * story.speedK;
    if (group.current.position.z < -LAMP_PERIOD) group.current.position.z += LAMP_PERIOD;
  });

  const lamps = useMemo(() => {
    const out: { x: number; z: number; side: number; light: boolean }[] = [];
    for (let i = 0; i < LAMP_COUNT; i++) {
      const z = 40 + LAMP_AHEAD * LAMP_PERIOD - i * LAMP_PERIOD;
      const light = i >= LAMP_AHEAD - 1 && i < LAMP_AHEAD - 1 + lit;
      out.push({ x: LAMP_X, z, side: 1, light });
      out.push({ x: -LAMP_X, z: z - LAMP_PERIOD / 2, side: -1, light });
    }
    return out;
  }, [lit]);

  return (
    <group ref={group}>
      {lamps.map(({ x, z, side, light }) => (
        <group key={`${x}${z}`} position={[x, 0, z]}>
          <mesh position={[0, 4.5, 0]} material={poleMat}>
            <cylinderGeometry args={[0.07, 0.11, 9, 8]} />
          </mesh>
          <mesh position={[-side * 1.6, 8.95, 0]} rotation={[0, 0, side * 0.05]} material={poleMat}>
            <boxGeometry args={[3.3, 0.1, 0.12]} />
          </mesh>
          <mesh position={[-side * 3.1, 8.85, 0]} material={poleMat}>
            <boxGeometry args={[0.7, 0.16, 0.32]} />
          </mesh>
          <mesh position={[-side * 3.1, 8.76, 0]} material={headMat}>
            <boxGeometry args={[0.6, 0.03, 0.24]} />
          </mesh>
          <sprite position={[-side * 3.1, 8.6, 0]} scale={[7.5, 7.5, 1]}>
            <spriteMaterial map={glow} transparent depthWrite={false} blending={THREE.AdditiveBlending} opacity={0.85} />
          </sprite>
          {/* wet-road reflection streak of the lamp, stretched toward the viewer */}
          {!mirror && (
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-side * 3.1, 0.02, 3]}>
            <planeGeometry args={[1.1, 16]} />
            <meshBasicMaterial map={streak} transparent depthWrite={false} blending={THREE.AdditiveBlending} opacity={quality === 'high' ? 0.35 : 0.4} />
          </mesh>
          )}
          {light && !mirror && <pointLight position={[-side * 3.1, 8.2, 0]} color="#ffa24a" intensity={24} distance={22} decay={1.7} />}
        </group>
      ))}
    </group>
  );
}

/** Gradient night sky with a warm city glow at the horizon. */
export function Sky() {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {},
        vertexShader: /* glsl */ `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);} `,
        fragmentShader: /* glsl */ `
          varying vec3 vP;
          void main(){
            float h = vP.y;
            vec3 top = vec3(0.012,0.014,0.026);
            vec3 mid = vec3(0.05,0.03,0.04);
            vec3 hor = vec3(0.30,0.11,0.045);
            vec3 c = mix(mid, top, smoothstep(0.05, 0.5, h));
            c = mix(hor, c, smoothstep(-0.02, 0.16, h));
            // warmer glow straight ahead down the road
            float ahead = pow(max(0.0, -vP.z), 6.0);
            c += vec3(0.25,0.08,0.02) * ahead * (1.0 - smoothstep(0.0, 0.25, h));
            gl_FragColor = vec4(c, 1.0);
          }`,
      }),
    [],
  );
  return (
    <mesh material={mat}>
      <sphereGeometry args={[400, 32, 16]} />
    </mesh>
  );
}

/** Distant city lights as soft bokeh discs plus dark skyline blocks. */
export function City({ quality }: { quality: 'high' | 'low' }) {
  const count = quality === 'high' ? 420 : 160;
  const { geo, mat } = useMemo(() => {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const size = new Float32Array(count);
    let seed = 11;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const palette = [new THREE.Color('#ffb25c'), new THREE.Color('#ff7a2e'), new THREE.Color('#fff1d6'), new THREE.Color('#ff4a3a'), new THREE.Color('#d4af37')];
    for (let i = 0; i < count; i++) {
      const side = r() < 0.5 ? -1 : 1;
      pos[i * 3] = side * (14 + r() * 90);
      pos[i * 3 + 1] = 0.5 + Math.pow(r(), 2.5) * 12;
      pos[i * 3 + 2] = (i % 3 === 0 ? 1 : -1) * (40 + r() * 190); // most ahead in the first view, some behind for the orbit
      const c = palette[Math.floor(r() * palette.length)];
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
      size[i] = 0.6 + r() * 2.4;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uScale: { value: 260 } },
      vertexShader: /* glsl */ `
        attribute float size; varying vec3 vC; varying float vF; uniform float uScale;
        void main(){
          vC = color;
          vec4 mv = modelViewMatrix * vec4(position,1.0);
          vF = clamp(1.0 - (-mv.z - 40.0)/220.0, 0.15, 1.0);
          gl_PointSize = size * uScale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vC; varying float vF;
        void main(){
          vec2 d = gl_PointCoord - 0.5;
          float r = length(d);
          float a = smoothstep(0.5, 0.32, r) * 0.55 + smoothstep(0.5, 0.0, r) * 0.45;
          gl_FragColor = vec4(vC * a * vF, 1.0);
        }`,
      vertexColors: true,
    });
    return { geo, mat };
  }, [count]);

  const blocks = useMemo(() => {
    const out: { x: number; z: number; w: number; h: number; d: number }[] = [];
    let seed = 5;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 46; i++) {
      const side = i % 2 ? -1 : 1;
      out.push({ x: side * (26 + r() * 90), z: (i % 4 === 0 ? 1 : -1) * (150 + r() * 160), w: 8 + r() * 18, h: 8 + Math.pow(r(), 1.6) * 34, d: 6 + r() * 10 });
    }
    return out;
  }, []);
  const blockMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#07070a', roughness: 1 }), []);

  return (
    <group>
      {blocks.map((b, i) => (
        <mesh key={i} position={[b.x, b.h / 2, b.z]} material={blockMat}>
          <boxGeometry args={[b.w, b.h, b.d]} />
        </mesh>
      ))}
      <points geometry={geo} material={mat} />
    </group>
  );
}

/** Stacked shipping containers beside the road (port feel). */
export function ContainerYard() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const items = useMemo(() => {
    const out: { p: [number, number, number]; c: string }[] = [];
    const colors = ['#5a120f', '#2b3a4a', '#6b5320', '#3a3a40', '#711612', '#1f3a33'];
    let seed = 3;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let row = 0; row < 7; row++) {
      for (let stack = 0; stack < 3; stack++) {
        const hgt = 1 + Math.floor(r() * 3);
        for (let k = 0; k < hgt; k++) {
          out.push({ p: [-(17 + stack * 2.7), 1.3 + k * 2.62, -50 - row * 13.5], c: colors[Math.floor(r() * colors.length)] });
        }
      }
    }
    return out;
  }, []);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    items.forEach((it, i) => {
      o.position.set(...it.p);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, c.set(it.c));
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [items]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, items.length]}>
      <boxGeometry args={[2.44, 2.6, 12.2]} />
      <meshStandardMaterial roughness={0.6} metalness={0.4} />
    </instancedMesh>
  );
}

/** Light rain streaks, animated entirely in the vertex shader. */
export function Rain({ count = 1000, animate }: { count?: number; animate: boolean }) {
  const { geo, mat } = useMemo(() => {
    const pos = new Float32Array(count * 2 * 3);
    const seedA = new Float32Array(count * 2);
    const tail = new Float32Array(count * 2);
    let seed = 17;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < count; i++) {
      const x = (r() - 0.5) * 40;
      const y = r() * 16;
      const z = 30 - r() * 60;
      pos.set([x, y, z, x - 0.02, y, z + 0.08], i * 6);
      seedA[i * 2] = seedA[i * 2 + 1] = r();
      tail[i * 2 + 1] = 1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('seed', new THREE.BufferAttribute(seedA, 1));
    geo.setAttribute('tail', new THREE.BufferAttribute(tail, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute float seed; attribute float tail; uniform float uTime; varying float vA;
        void main(){
          vec3 p = position;
          p.y = mod(p.y - uTime * (14.0 + seed * 6.0), 16.0) + tail * 0.55;
          vA = 0.06 + seed * 0.14;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.0);
        }`,
      fragmentShader: /* glsl */ `varying float vA; void main(){ gl_FragColor = vec4(vec3(1.0,0.85,0.7)*vA, 1.0); }`,
    });
    return { geo, mat };
  }, [count]);
  useFrame((_, dt) => {
    if (animate) mat.uniforms.uTime.value += Math.min(dt, 0.05);
  });
  return <lineSegments geometry={geo} material={mat} frustumCulled={false} />;
}
