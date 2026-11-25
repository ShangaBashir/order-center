import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { PortraitFrame, type ScreenRect } from '../portraitFit';
import {
  BRAND,
  ObjectCanvas,
  StudioEnv,
  rng,
  useIdleClock,
  useLogo,
  useScene,
  type ObjectProps,
} from './shared';

/**
 * Order Center container ship on a dark animated ocean.
 * progress 0..1 orbits the camera 180 degrees around the ship.
 */

const HULL_LEN = 6.2;
const BEAM = 1.1;
const DECK_Y = 0.62;

/* ---------------- textures ---------------- */

function corrugationTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 8;
  const x = c.getContext('2d')!;
  for (let i = 0; i < 64; i++) {
    const v = 0.78 + 0.22 * Math.sin((i / 64) * Math.PI * 2 * 12);
    const g = Math.round(255 * v);
    x.fillStyle = `rgb(${g},${g},${g})`;
    x.fillRect(i, 0, 1, 8);
  }
  // darker frame at both ends
  x.fillStyle = 'rgba(0,0,0,0.35)';
  x.fillRect(0, 0, 2, 8);
  x.fillRect(62, 0, 2, 8);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ---------------- hull ---------------- */

function hullShape(scale = 1) {
  const L = HULL_LEN / 2;
  const B = (BEAM / 2) * scale;
  const s = new THREE.Shape();
  s.moveTo(-L, -B * 0.92);
  s.quadraticCurveTo(-L - 0.08, 0, -L, B * 0.92);
  s.lineTo(L - 1.4, B);
  s.bezierCurveTo(L - 0.5, B, L - 0.05, B * 0.45, L + 0.12, 0);
  s.bezierCurveTo(L - 0.05, -B * 0.45, L - 0.5, -B, L - 1.4, -B);
  s.closePath();
  return s;
}

function hullGeo(y0: number, y1: number, scale = 1) {
  const g = new THREE.ExtrudeGeometry(hullShape(scale), {
    depth: y1 - y0,
    bevelEnabled: false,
    curveSegments: 10,
  });
  g.rotateX(-Math.PI / 2); // shape y -> world -z, extrusion -> +y
  g.translate(0, y0, 0);
  return g;
}

function Hull() {
  const logo = useLogo();
  const geo = useMemo(
    () => ({
      lower: hullGeo(-0.45, 0.06, 0.97),
      upper: hullGeo(0.06, DECK_Y, 1),
      band: hullGeo(DECK_Y - 0.05, DECK_Y - 0.02, 1.012),
      deck: hullGeo(DECK_Y, DECK_Y + 0.015, 0.97),
    }),
    [],
  );
  const wordH = 0.26;
  const wordW = logo ? wordH * logo.wordAspect : 0;
  return (
    <group>
      <mesh geometry={geo.lower}>
        <meshStandardMaterial color={BRAND.red} roughness={0.55} metalness={0.2} />
      </mesh>
      <mesh geometry={geo.upper}>
        <meshStandardMaterial color="#16264f" roughness={0.45} metalness={0.35} />
      </mesh>
      <mesh geometry={geo.band}>
        <meshStandardMaterial color={BRAND.gold} roughness={0.25} metalness={0.85} />
      </mesh>
      <mesh geometry={geo.deck}>
        <meshStandardMaterial color="#3a4152" roughness={0.8} />
      </mesh>
      {logo && (
        <>
          <mesh position={[0.9, 0.34, BEAM / 2 + 0.012]}>
            <planeGeometry args={[wordW, wordH]} />
            <meshStandardMaterial map={logo.white} transparent roughness={0.5} polygonOffset polygonOffsetFactor={-2} />
          </mesh>
          <mesh position={[0.9, 0.34, -BEAM / 2 - 0.012]} rotation={[0, Math.PI, 0]}>
            <planeGeometry args={[wordW, wordH]} />
            <meshStandardMaterial map={logo.white} transparent roughness={0.5} polygonOffset polygonOffsetFactor={-2} />
          </mesh>
        </>
      )}
    </group>
  );
}

/* ---------------- superstructure ---------------- */

function Bridge() {
  const x = -HULL_LEN / 2 + 0.45;
  return (
    <group position={[x, DECK_Y, 0]}>
      <mesh position={[0, 0.42, 0]}>
        <boxGeometry args={[0.5, 0.84, 0.86]} />
        <meshStandardMaterial color={BRAND.white} roughness={0.5} />
      </mesh>
      {/* window rows */}
      {[0.3, 0.5, 0.7].map((y) => (
        <mesh key={y} position={[0.252, y, 0]}>
          <boxGeometry args={[0.01, 0.05, 0.78]} />
          <meshStandardMaterial color="#0d1730" emissive="#ffcf70" emissiveIntensity={0.35} roughness={0.2} />
        </mesh>
      ))}
      {/* bridge deck with wings */}
      <mesh position={[0.02, 0.92, 0]}>
        <boxGeometry args={[0.42, 0.16, 1.22]} />
        <meshStandardMaterial color={BRAND.white} roughness={0.5} />
      </mesh>
      <mesh position={[0.235, 0.93, 0]}>
        <boxGeometry args={[0.01, 0.07, 1.16]} />
        <meshStandardMaterial color="#0d1730" emissive="#ffd88a" emissiveIntensity={0.5} roughness={0.15} />
      </mesh>
      {/* mast */}
      <mesh position={[0, 1.15, 0]}>
        <cylinderGeometry args={[0.012, 0.016, 0.32, 6]} />
        <meshStandardMaterial color="#cfd3dc" />
      </mesh>
      {/* funnel */}
      <group position={[-0.18, 0.95, 0]}>
        <mesh position={[0, 0.12, 0]}>
          <boxGeometry args={[0.2, 0.36, 0.3]} />
          <meshStandardMaterial color={BRAND.red} roughness={0.4} metalness={0.2} />
        </mesh>
        <mesh position={[0, 0.18, 0]}>
          <boxGeometry args={[0.205, 0.05, 0.305]} />
          <meshStandardMaterial color={BRAND.gold} metalness={0.85} roughness={0.25} />
        </mesh>
        <mesh position={[0, 0.31, 0]}>
          <boxGeometry args={[0.205, 0.03, 0.305]} />
          <meshStandardMaterial color="#111" />
        </mesh>
      </group>
    </group>
  );
}

/* ---------------- containers ---------------- */

const BRANDED_BAYS = [1, 4, 7];
const PALETTE = [BRAND.red, BRAND.red, BRAND.gold, '#1d3b6e', '#2f6f73', '#c8582a', '#7d8794', '#e9e6df', BRAND.navy, '#8d1d18'];

function Containers() {
  const { quality } = useScene();
  const logo = useLogo();
  const ref = useRef<THREE.InstancedMesh>(null);
  const tex = useMemo(corrugationTexture, []);
  const CL = 0.46; // container length (x)
  const CH = 0.2;
  const CW = 0.17;
  const bays = useMemo(() => {
    const list: number[] = [];
    for (let x = -HULL_LEN / 2 + 1.05; x < HULL_LEN / 2 - 0.85; x += CL + 0.035) list.push(x + CL / 2);
    return list;
  }, []);
  const layout = useMemo(() => {
    const r = rng(11);
    const items: { p: THREE.Vector3; c: THREE.Color }[] = [];
    const rows = 5;
    bays.forEach((bx, bi) => {
      // taper the stack toward the bow
      const bowT = bi / Math.max(1, bays.length - 1);
      const maxTiers = quality === 'high' ? 5 : 4;
      const narrow = bowT > 0.85 ? 1 : 0;
      for (let row = narrow; row < rows - narrow; row++) {
        const rnd = Math.max(1, Math.round(maxTiers - r() * 1.6 - (bowT > 0.8 ? 1.2 : 0)));
        const tiers = BRANDED_BAYS.includes(bi) ? 3 : rnd;
        for (let tier = 0; tier < tiers; tier++) {
          const z = (row - (rows - 1) / 2) * (CW + 0.012);
          const c = new THREE.Color(PALETTE[Math.floor(r() * PALETTE.length)]);
          c.offsetHSL(0, 0, (r() - 0.5) * 0.06);
          items.push({ p: new THREE.Vector3(bx, DECK_Y + CH / 2 + 0.015 + tier * (CH + 0.004), z), c });
        }
      }
    });
    return items;
  }, [bays, quality]);

  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const o = new THREE.Object3D();
    layout.forEach((it, i) => {
      o.position.copy(it.p);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, it.c);
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [layout]);

  // logo-branded red containers on the top tier of a few bays, facing both sides
  const branded = useMemo(() => {
    const out: { x: number; y: number }[] = [];
    BRANDED_BAYS.forEach((b) => {
      if (bays[b] !== undefined) out.push({ x: bays[b], y: DECK_Y + 0.015 + 3 * (CH + 0.004) + CH / 2 });
    });
    return out;
  }, [bays]);
  const zOut = 2 * (CW + 0.012) + CW / 2 + 0.003;

  return (
    <group>
      <instancedMesh ref={ref} args={[undefined, undefined, layout.length]} frustumCulled={false}>
        <boxGeometry args={[CL, CH, CW]} />
        <meshStandardMaterial map={tex} roughness={0.6} metalness={0.25} />
      </instancedMesh>
      {branded.map(({ x, y }, i) => (
        <group key={i} position={[x, y, 0]}>
          <mesh>
            <boxGeometry args={[CL, CH, (CW + 0.012) * 5 - 0.012]} />
            <meshStandardMaterial color={BRAND.red} map={tex} roughness={0.55} metalness={0.25} />
          </mesh>
          {logo && (
            <>
              <mesh position={[0, 0, zOut]}>
                <planeGeometry args={[CH * 0.8 * logo.wordAspect, CH * 0.8]} />
                <meshStandardMaterial map={logo.gold} transparent metalness={0.6} roughness={0.35} polygonOffset polygonOffsetFactor={-2} />
              </mesh>
              <mesh position={[0, 0, -zOut]} rotation={[0, Math.PI, 0]}>
                <planeGeometry args={[CH * 0.8 * logo.wordAspect, CH * 0.8]} />
                <meshStandardMaterial map={logo.gold} transparent metalness={0.6} roughness={0.35} polygonOffset polygonOffsetFactor={-2} />
              </mesh>
            </>
          )}
        </group>
      ))}
    </group>
  );
}

/* ---------------- ocean ---------------- */

const oceanVert = /* glsl */ `
  uniform float uTime;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vH;
  float wave(vec2 p, vec2 dir, float freq, float speed, float amp) {
    return sin(dot(p, dir) * freq + uTime * speed) * amp;
  }
  float height(vec2 p) {
    float h = 0.0;
    h += wave(p, normalize(vec2(1.0, 0.3)), 0.9, 1.1, 0.10);
    h += wave(p, normalize(vec2(-0.4, 1.0)), 1.6, 1.6, 0.05);
    h += wave(p, normalize(vec2(0.7, -0.8)), 2.9, 2.2, 0.025);
    h += wave(p, normalize(vec2(-1.0, -0.2)), 5.3, 3.1, 0.010);
    return h;
  }
  void main() {
    vec3 p = position;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    float h = height(wp.xz);
    float e = 0.05;
    float hx = height(wp.xz + vec2(e, 0.0));
    float hz = height(wp.xz + vec2(0.0, e));
    vNormal = normalize(vec3(h - hx, e, h - hz));
    wp.y += h;
    vH = h;
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const oceanFrag = /* glsl */ `
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform vec3 uSun;
  uniform vec3 uSunColor;
  uniform float uTime;
  uniform float uRadius;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vH;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(cameraPosition - vWorld);
    float fres = pow(1.0 - max(dot(n, v), 0.0), 4.0);
    vec3 col = mix(uDeep, uShallow, clamp(vH * 3.0 + 0.35, 0.0, 1.0));
    col += fres * vec3(0.08, 0.11, 0.2);
    vec3 hlf = normalize(normalize(uSun) + v);
    float spec = pow(max(dot(n, hlf), 0.0), 600.0);
    col += spec * uSunColor * 1.4;
    // foam around the hull (ellipse) and the wake behind the stern
    vec2 q = vWorld.xz / vec2(${(HULL_LEN / 2 + 0.25).toFixed(2)}, ${(BEAM / 2 + 0.12).toFixed(2)});
    float d = length(q);
    float foamN = noise(vWorld.xz * 9.0 + vec2(uTime * 0.6, 0.0));
    float foam = smoothstep(1.35, 1.0, d) * smoothstep(0.68, 0.95, foamN);
    float wakeZ = abs(vWorld.z) - 0.05 - max(0.0, -vWorld.x - ${(HULL_LEN / 2).toFixed(2)}) * 0.22;
    float wake = (vWorld.x < -${(HULL_LEN / 2 - 0.2).toFixed(2)} ? 1.0 : 0.0) * smoothstep(0.35, 0.0, abs(wakeZ)) *
      smoothstep(9.0, 0.0, -vWorld.x) * smoothstep(0.45, 0.8, noise(vWorld.xz * 7.0 - vec2(uTime, 0.0)));
    col = mix(col, vec3(0.85, 0.9, 0.96), clamp(foam * 0.45 + wake * 0.35, 0.0, 1.0));
    float r = length(vWorld.xz);
    float alpha = smoothstep(uRadius, uRadius * 0.3, r);
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function Ocean() {
  const { quality } = useScene();
  const clock = useIdleClock();
  const seg = quality === 'high' ? 140 : 70;
  const R = 10;
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: true,
        uniforms: {
          uTime: { value: 0 },
          uDeep: { value: new THREE.Color('#040a1c') },
          uShallow: { value: new THREE.Color('#10285a') },
          uSun: { value: new THREE.Vector3(-0.6, 0.35, -0.5) },
          uSunColor: { value: new THREE.Color(BRAND.gold) },
          uRadius: { value: R },
        },
        vertexShader: oceanVert,
        fragmentShader: oceanFrag,
      }),
    [],
  );
  useFrame((s) => {
    mat.uniforms.uTime.value = clock(s.clock.elapsedTime);
  });
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} material={mat}>
      <planeGeometry args={[R * 2, R * 2, seg, seg]} />
    </mesh>
  );
}

/* ---------------- ship + camera ---------------- */

function Ship() {
  const g = useRef<THREE.Group>(null);
  const clock = useIdleClock();
  useFrame((s) => {
    const t = clock(s.clock.elapsedTime);
    if (!g.current) return;
    g.current.position.y = Math.sin(t * 1.1) * 0.035;
    g.current.rotation.x = Math.sin(t * 0.9) * 0.018;
    g.current.rotation.z = Math.sin(t * 0.7 + 1) * 0.01;
  });
  return (
    <group ref={g}>
      <Hull />
      <Bridge />
      <Containers />
    </group>
  );
}

/** Radius of a sphere around the whole ship (hull + stacks + bridge), centred at SHIP_CENTER. */
const SHIP_RADIUS = 3.35;
const SHIP_CENTER = new THREE.Vector3(0, 0.75, 0);
/** Share of the canvas width the ship lives in (the rest is left for the headline). */
const SHIP_REGION = 0.55;
const MARGIN = 0.06;

function isRtl() {
  try {
    return document.documentElement.dir === 'rtl';
  } catch {
    return false;
  }
}

/**
 * Orbits 180 degrees with progress. The ship is framed by its bounding sphere inside
 * the right 55% of the canvas (left 55% in RTL pages) via a horizontal film offset, so
 * it never sits under the section headline, at every orbit angle. On portrait canvases
 * (phones) the ship is centred and uses the full width.
 */
function CameraRig() {
  const { progress, pointer } = useScene();
  const clock = useIdleClock();
  const size = useThree((s) => s.size);
  const [rtl] = useState(isRtl);
  useFrame((s) => {
    const cam = s.camera as THREE.PerspectiveCamera;
    const t = clock(s.clock.elapsedTime);
    const aspect = size.width / Math.max(1, size.height);
    const wide = aspect >= 1.05;
    const region = wide ? SHIP_REGION : 1;
    const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const tanH = tanV * aspect;
    // bounding-sphere fit inside the region (width) and the full height, with a margin
    const halfW = Math.atan(tanH * region * (1 - MARGIN * 2));
    const halfH = Math.atan(tanV * (1 - MARGIN * 2) * 0.82);
    const dist = SHIP_RADIUS / Math.sin(Math.min(halfW, halfH));

    const a = 0.55 + progress.current * Math.PI + Math.sin(t * 0.15) * 0.04 + pointer.current.x * 0.05;
    const elev = THREE.MathUtils.degToRad(11 + pointer.current.y * 1.5);
    cam.position.set(
      SHIP_CENTER.x + Math.sin(a) * Math.cos(elev) * dist,
      SHIP_CENTER.y + Math.sin(elev) * dist,
      SHIP_CENTER.z + Math.cos(a) * Math.cos(elev) * dist,
    );
    // aim a little above the ship so it sits lower in the frame, with less sky-side water
    cam.lookAt(SHIP_CENTER.x, SHIP_CENTER.y + dist * 0.035, SHIP_CENTER.z);
    // shift the projection so the frame centre lands in the middle of the ship's region
    const shift = wide ? (rtl ? -1 : 1) * (1 - region) / 2 : 0;
    const filmOffset = -shift * 2 * tanH * cam.getFilmWidth();
    if (Math.abs(cam.filmOffset - filmOffset) > 1e-4) {
      cam.filmOffset = filmOffset;
      cam.updateProjectionMatrix();
    }
  });
  return null;
}

/** Phones: the headline sits at the top, so the ship fills ~80% of the width in the lower half. */
const PHONE_RECT: ScreenRect = { x0: 0.1, x1: 0.9, y0: 0.42, y1: 0.94 };

export default function ContainerShip3D(props: ObjectProps) {
  const ship = useRef<THREE.Group>(null);
  return (
    <ObjectCanvas {...props} camera={{ position: [5, 3, 8], fov: 34 }}>
      <StudioEnv intensity={0.35} />
      <hemisphereLight args={['#bcc8ff', '#0a0f22', 0.65]} />
      <directionalLight position={[-6, 4, -5]} intensity={2.0} color={BRAND.gold} />
      <directionalLight position={[5, 6, 6]} intensity={1.4} color="#e8eeff" />
      <CameraRig />
      <Ocean />
      <group ref={ship}>
        <Ship />
      </group>
      <PortraitFrame subject={ship} rect={PHONE_RECT} />
    </ObjectCanvas>
  );
}
