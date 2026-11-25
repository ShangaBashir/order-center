import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { makeAsphaltTexture, makeGlowTexture, makePuddleGlintTexture, makeStreakTexture, makeWetRoughnessTexture, makeWindowsTexture } from './textures';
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
  const wet = useMemo(() => {
    const t = makeWetRoughnessTexture();
    t.repeat.set(1, ROAD_LEN / 14);
    return t;
  }, []);
  const glints = useMemo(() => {
    const t = makePuddleGlintTexture();
    t.repeat.set(1, ROAD_LEN / 18);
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
    wet.offset.y -= d / 14;
    glints.offset.y -= d / 18;
  });

  const dashZ = useMemo(() => Array.from({ length: Math.ceil(ROAD_LEN / DASH_PERIOD) }, (_, i) => ROAD_START - i * DASH_PERIOD), []);
  const lineMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#e9e4d8', roughness: 0.4, emissive: '#3a3020', emissiveIntensity: 0.3 }), []);
  const yellowMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#d9a531', roughness: 0.4, emissive: '#3a2a08', emissiveIntensity: 0.4 }), []);

  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, ROAD_START - ROAD_LEN / 2]}>
        <planeGeometry args={[ROAD_W, ROAD_LEN]} />
        {quality === 'high' ? (
          // wet asphalt: glossy with a roughness map (mirror-like puddles), semi-transparent so the
          // mirrored truck and lamps under the road (NightRoadScene) show through as reflections
          <meshStandardMaterial
            map={asphalt}
            roughnessMap={wet}
            color="#191a20"
            metalness={0.8}
            roughness={0.42}
            envMapIntensity={0.55}
            transparent
            opacity={0.8}
            depthWrite
          />
        ) : (
          // cheap wet sheen: glossy metal look picking up the environment
          <meshStandardMaterial map={asphalt} roughnessMap={wet} color="#2a2b31" metalness={0.85} roughness={0.3} envMapIntensity={0.9} />
        )}
      </mesh>
      {/* warm puddle glints, scrolling with the road */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, ROAD_START - ROAD_LEN / 2]}>
        <planeGeometry args={[ROAD_W - 1, ROAD_LEN]} />
        <meshBasicMaterial map={glints} transparent depthWrite={false} blending={THREE.AdditiveBlending} opacity={quality === 'high' ? 0.35 : 0.55} />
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
    for (let i = 0; i < 52; i++) {
      const side = i % 2 ? -1 : 1;
      out.push({ x: side * (30 + r() * 80), z: (i % 4 === 0 ? 1 : -1) * (95 + r() * 130), w: 8 + r() * 16, h: 10 + Math.pow(r(), 1.5) * 46, d: 8 + r() * 10 });
    }
    return out;
  }, []);
  // lit window grids: a few atlas variants, each block gets its own repeat so windows keep their size
  const windowSets = useMemo(() => [makeWindowsTexture(7, 0.07), makeWindowsTexture(19, 0.11), makeWindowsTexture(31, 0.05)], []);
  const blockMats = useMemo(
    () =>
      blocks.map((b, i) => {
        const t = windowSets[i % windowSets.length].clone();
        t.needsUpdate = true;
        t.repeat.set(Math.max(1, Math.round(b.w / 7)), Math.max(1, Math.round(b.h / 11)));
        t.offset.set((i * 0.37) % 1, (i * 0.61) % 1);
        return new THREE.MeshStandardMaterial({ color: '#0b0c10', roughness: 0.6, metalness: 0.3, emissive: '#ffffff', emissiveMap: t, emissiveIntensity: quality === 'high' ? 1.25 : 1.5 });
      }),
    [blocks, windowSets, quality],
  );
  const roofMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#07070a', roughness: 1 }), []);
  const red = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff3020').multiplyScalar(3), toneMapped: false }), []);

  return (
    <group>
      {blocks.map((b, i) => (
        <group key={i} position={[b.x, b.h / 2, b.z]}>
          <mesh material={[blockMats[i], blockMats[i], roofMat, roofMat, blockMats[i], blockMats[i]]}>
            <boxGeometry args={[b.w, b.h, b.d]} />
          </mesh>
          {/* aircraft warning light on the tall ones */}
          {b.h > 34 && (
            <mesh position={[0, b.h / 2 + 0.4, 0]} material={red}>
              <sphereGeometry args={[0.35, 8, 6]} />
            </mesh>
          )}
        </group>
      ))}
      <points geometry={geo} material={mat} />
    </group>
  );
}

/** Long-exposure light trails of other traffic: red tail lights going away, white heads coming. */
export function TrafficTrails({ animate, count = 10 }: { animate: boolean; count?: number }) {
  const ref = useRef<THREE.Group>(null);
  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.9)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 16, 256);
    const t = new THREE.CanvasTexture(c);
    return t;
  }, []);
  const items = useMemo(() => {
    let seed = 99;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    return Array.from({ length: count }, (_, i) => {
      const oncoming = i % 2 === 0;
      return {
        x: oncoming ? -(2.7 + r() * 2.6) : 2.7 + r() * 2.8,
        z: (r() - 0.5) * 300,
        y: oncoming ? 0.75 : 0.95,
        len: 10 + r() * 16,
        v: oncoming ? -(38 + r() * 20) : 8 + r() * 10, // relative to the truck
        color: oncoming ? '#fff1dc' : '#ff2a18',
      };
    });
  }, [count]);
  useFrame((_, dt) => {
    if (!animate || !ref.current) return;
    const d = Math.min(dt, 0.05);
    ref.current.children.forEach((o, i) => {
      const it = items[i];
      o.position.z += it.v * d * (0.35 + 0.65 * story.speedK);
      if (o.position.z > 160) o.position.z -= 320;
      if (o.position.z < -160) o.position.z += 320;
    });
  });
  return (
    <group ref={ref}>
      {items.map((it, i) => (
        <group key={i} position={[it.x, it.y, it.z]}>
          {[-0.75, 0.75].map((dx) =>
            [0, 1].map((k) => (
              // two crossed ribbons so the streak reads from the side and from above
              <mesh key={`${dx}${k}`} position={[dx, 0, 0]} rotation={k ? [-Math.PI / 2, 0, 0] : [0, Math.PI / 2, Math.PI / 2]}>
                <planeGeometry args={[0.14, it.len]} />
                <meshBasicMaterial map={tex} color={it.color} transparent depthWrite={false} blending={THREE.AdditiveBlending} opacity={0.85} side={THREE.DoubleSide} toneMapped={false} />
              </mesh>
            )),
          )}
        </group>
      ))}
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
