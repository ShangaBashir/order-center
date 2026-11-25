import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { PortraitFrame } from '../portraitFit';
import {
  BRAND,
  FitGroup,
  ObjectCanvas,
  makeDotMaterial,
  smoothstep,
  useIdleClock,
  usePointScale,
  useScene,
  type ObjectProps,
} from './shared';

/**
 * Dark dotted globe with glowing shipping routes from the USA, China, Turkey and
 * the UK to Sulaymaniyah (Iraq), with a pulsing pin. progress 0..1 rotates the
 * globe until Iraq faces the viewer.
 */

const R = 2;

/* ---------------- simplified continents (lon, lat) ---------------- */

type Poly = [number, number][];
const LAND: Poly[] = [
  // North America
  [[-168, 66], [-162, 70], [-140, 70], [-125, 70], [-95, 72], [-80, 73], [-62, 66], [-55, 52], [-66, 45], [-70, 42], [-76, 35], [-81, 31], [-80, 25], [-82, 28], [-85, 30], [-90, 29], [-97, 27], [-97, 22], [-92, 18], [-87, 21], [-88, 16], [-83, 10], [-78, 8], [-80, 7], [-85, 10], [-92, 14], [-105, 20], [-110, 24], [-112, 30], [-117, 32], [-124, 40], [-124, 48], [-130, 55], [-140, 60], [-152, 58], [-165, 54], [-158, 58], [-165, 62]],
  // Greenland
  [[-55, 60], [-43, 60], [-20, 70], [-18, 80], [-35, 83], [-60, 82], [-72, 78], [-58, 70]],
  // Cuba
  [[-85, 22], [-80, 23.2], [-74, 20], [-78, 20]],
  // South America
  [[-78, 8], [-72, 12], [-62, 10], [-52, 5], [-35, -5], [-38, -13], [-40, -22], [-48, -26], [-53, -34], [-58, -38], [-65, -42], [-68, -50], [-70, -55], [-75, -50], [-73, -40], [-71, -30], [-70, -18], [-76, -14], [-81, -5], [-80, 0], [-77, 4]],
  // Europe
  [[-10, 36], [-9, 43], [-2, 43.5], [-4, 48], [2, 51], [8, 54], [10, 57], [5, 58], [5, 62], [14, 67], [20, 70], [30, 71], [40, 68], [44, 66], [60, 69], [60, 55], [50, 47], [40, 47], [37, 45], [28, 45], [28, 41], [26, 40], [23, 36], [20, 40], [18, 40], [16, 38], [12, 44], [9, 44], [3, 43], [-1, 37], [-5, 36]],
  // Asia (incl. Anatolia, Arabia, India, SE Asia, Siberia)
  [[26, 40], [27, 37], [36, 36], [35, 32], [34, 28], [39, 21], [43, 13], [45, 12.8], [52, 16], [57, 19], [59, 22.5], [56, 26], [52, 24], [48, 29], [50, 30], [56, 27], [60, 25], [67, 25], [73, 20], [77, 8], [80, 15], [80, 22], [87, 22], [92, 22], [94, 17], [98, 9], [100, 4], [104, 1], [104, 10], [109, 12], [108, 21], [117, 24], [122, 30], [121, 37], [122, 40], [126, 38], [129, 35], [130, 42], [140, 48], [142, 54], [135, 55], [140, 60], [155, 60], [163, 60], [180, 65], [180, 70], [160, 71], [140, 73], [110, 77], [95, 77], [75, 73], [60, 69], [44, 66], [40, 47], [37, 45], [30, 45]],
  // Africa
  [[-17, 21], [-17, 15], [-12, 7], [-5, 5], [5, 5], [9, 4], [10, -2], [12, -6], [13, -12], [12, -17], [15, -27], [18, -34], [20, -35], [26, -34], [32, -28], [35, -24], [35, -18], [40, -15], [40, -10], [39, -5], [42, 0], [51, 11], [44, 11], [43, 13], [38, 18], [34, 28], [32, 31], [25, 32], [20, 31], [15, 32], [10, 34], [10, 37], [0, 36], [-6, 36], [-10, 30], [-13, 27]],
  // Madagascar
  [[44, -25], [47, -25], [50, -15], [49, -12], [44, -16]],
  // Australia
  [[114, -22], [114, -34], [118, -35], [124, -33], [131, -31], [138, -35], [141, -38], [147, -39], [150, -37], [153, -29], [153, -25], [146, -19], [142, -11], [136, -12], [136, -15], [131, -12], [126, -14], [122, -18]],
  // New Zealand
  [[172, -34], [178, -38], [174, -41], [171, -44], [167, -46], [172, -41]],
  // Great Britain + Ireland
  [[-5, 50], [1, 51], [1.7, 52.7], [-2, 55.8], [-1.8, 57.6], [-3, 58.6], [-5, 58.6], [-6, 57], [-5, 55], [-3, 54.5], [-4.5, 53.3], [-5, 51.7]],
  [[-10, 51.5], [-6, 52], [-6, 54.5], [-8, 55.2], [-10, 54]],
  // Japan
  [[130, 31], [132, 34], [136, 34.5], [140, 35], [141, 38], [142, 41], [140, 41], [139, 38], [136, 37], [132, 35.5]],
  [[140, 42], [145, 43], [142, 45.5]],
  // Sumatra, Borneo, New Guinea, Philippines, Sri Lanka, Java
  [[95, 5.5], [98, 4], [104, -2], [106, -6], [102, -4], [96, 2]],
  [[109, 1], [110, -3], [116, -4], [119, 1], [117, 7], [113, 3]],
  [[131, -1], [141, -2.5], [147, -6], [150, -10], [143, -9], [138, -8], [132, -4]],
  [[120, 18], [122, 18], [126, 7], [122, 7], [120, 14]],
  [[80, 6], [82, 7], [80, 9.8]],
  [[106, -6], [114, -7], [114, -8.5], [106, -7.5]],
];

function inPoly(lon: number, lat: number, poly: Poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const isLand = (lon: number, lat: number) => lat < -72 || LAND.some((p) => inPoly(lon, lat, p));

export function latLonToVec(lat: number, lon: number, r = R, out = new THREE.Vector3()) {
  const phi = THREE.MathUtils.degToRad(90 - lat);
  const theta = THREE.MathUtils.degToRad(lon + 180);
  return out.set(-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
}

const HUB = { lat: 35.56, lon: 45.43 }; // Sulaymaniyah
const ORIGINS = [
  { name: 'USA', lat: 40.7, lon: -74.0 },
  { name: 'China', lat: 23.1, lon: 113.3 },
  { name: 'Turkey', lat: 41.0, lon: 29.0 },
  { name: 'UK', lat: 51.5, lon: -0.13 },
];

/* ---------------- pieces ---------------- */

function Dots() {
  const { quality } = useScene();
  const geo = useMemo(() => {
    const N = quality === 'high' ? 16000 : 8000;
    const pts: number[] = [];
    const alpha: number[] = [];
    const size: number[] = [];
    const v = new THREE.Vector3();
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2;
      const lat = THREE.MathUtils.radToDeg(Math.asin(y));
      const th = golden * i;
      const lon = THREE.MathUtils.radToDeg(Math.atan2(Math.sin(th), Math.cos(th)));
      if (!isLand(lon, lat)) continue;
      latLonToVec(lat, lon, R * 1.002, v);
      pts.push(v.x, v.y, v.z);
      const nearHub = Math.hypot(lat - HUB.lat, (lon - HUB.lon) * Math.cos((lat * Math.PI) / 180));
      alpha.push(nearHub < 9 ? 1 : 0.55);
      size.push(nearHub < 9 ? 1.25 : 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alpha, 1));
    g.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
    return g;
  }, [quality]);
  const mat = useMemo(() => {
    const m = makeDotMaterial('#e9dcb0', quality === 'high' ? 34 : 40, 0.9, false);
    m.depthWrite = false;
    return m;
  }, [quality]);
  usePointScale(mat);
  return <points geometry={geo} material={mat} />;
}

function Sphere() {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uBase: { value: new THREE.Color('#070d22') }, uRim: { value: new THREE.Color('#2a3d78') } },
        vertexShader: /* glsl */ `
          varying vec3 vN; varying vec3 vV;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vN = normalize(normalMatrix * normal);
            vV = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uBase; uniform vec3 uRim;
          varying vec3 vN; varying vec3 vV;
          void main() {
            float f = pow(1.0 - max(dot(vN, vV), 0.0), 2.5);
            float light = 0.6 + 0.4 * max(dot(vN, normalize(vec3(-0.4, 0.5, 0.8))), 0.0);
            gl_FragColor = vec4(uBase * light + uRim * f * 0.9, 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    [],
  );
  return (
    <mesh material={mat}>
      <sphereGeometry args={[R, 64, 48]} />
    </mesh>
  );
}

function Atmosphere() {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        uniforms: { uColor: { value: new THREE.Color('#5a78d6') } },
        vertexShader: /* glsl */ `
          varying vec3 vN; varying vec3 vV;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vN = normalize(normalMatrix * normal);
            vV = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor; varying vec3 vN; varying vec3 vV;
          void main() {
            float d = dot(vN, vV);
            float a = pow(smoothstep(0.0, 0.5, -d), 2.2);
            gl_FragColor = vec4(uColor, a * 0.6);
          }`,
      }),
    [],
  );
  return (
    <mesh material={mat} scale={1.16}>
      <sphereGeometry args={[R, 48, 32]} />
    </mesh>
  );
}

const arcVert = /* glsl */ `
  varying float vU;
  void main() {
    vU = uv.x;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const arcFrag = /* glsl */ `
  uniform float uTime;
  uniform float uOffset;
  uniform float uReveal;
  uniform vec3 uColor;
  uniform vec3 uHead;
  varying float vU;
  void main() {
    if (vU > uReveal) discard;
    float base = 0.28;
    float head = fract(uTime * 0.28 + uOffset);
    float d = vU - head;
    float pulse = exp(-pow(d * 9.0, 2.0)) + exp(-pow((d + 1.0) * 9.0, 2.0));
    float tail = smoothstep(-0.35, 0.0, d) * step(d, 0.0) * 0.6;
    vec3 col = mix(uColor, uHead, clamp(pulse, 0.0, 1.0));
    float a = base + pulse * 0.8 + tail * 0.4;
    gl_FragColor = vec4(col * (0.75 + 0.5 * pulse), clamp(a, 0.0, 1.0));
    #include <colorspace_fragment>
  }
`;

function Arc({ from, offset }: { from: { lat: number; lon: number }; offset: number }) {
  const { progress, quality } = useScene();
  const clock = useIdleClock();
  const { geo, mat } = useMemo(() => {
    const a = latLonToVec(from.lat, from.lon, R);
    const b = latLonToVec(HUB.lat, HUB.lon, R);
    const dist = a.angleTo(b); // radians
    const lift = R * (1 + 0.1 + dist * 0.38);
    const mid = a.clone().add(b).normalize().multiplyScalar(lift);
    const c1 = a.clone().lerp(mid, 0.6).normalize().multiplyScalar(lift * 0.96);
    const c2 = b.clone().lerp(mid, 0.6).normalize().multiplyScalar(lift * 0.96);
    const curve = new THREE.CubicBezierCurve3(a, c1, c2, b);
    const g = new THREE.TubeGeometry(curve, quality === 'high' ? 96 : 48, 0.012, 6, false);
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uOffset: { value: offset },
        uReveal: { value: 1 },
        uColor: { value: new THREE.Color(BRAND.gold) },
        uHead: { value: new THREE.Color('#fff4d0') },
      },
      vertexShader: arcVert,
      fragmentShader: arcFrag,
    });
    return { geo: g, mat: m };
  }, [from.lat, from.lon, offset, quality]);
  useFrame((s) => {
    mat.uniforms.uTime.value = clock(s.clock.elapsedTime);
    // routes draw themselves in during the first part of the section
    mat.uniforms.uReveal.value = 0.35 + 0.65 * smoothstep(0.0, 0.45, progress.current) + 0.0001;
  });
  const start = useMemo(() => latLonToVec(from.lat, from.lon, R * 1.004), [from.lat, from.lon]);
  return (
    <group>
      <mesh geometry={geo} material={mat} />
      <mesh position={start}>
        <sphereGeometry args={[0.03, 12, 8]} />
        <meshBasicMaterial color={BRAND.gold} toneMapped={false} />
      </mesh>
    </group>
  );
}

function Pin() {
  const clock = useIdleClock();
  const ring1 = useRef<THREE.Mesh>(null);
  const ring2 = useRef<THREE.Mesh>(null);
  const { pos, quat } = useMemo(() => {
    const p = latLonToVec(HUB.lat, HUB.lon, R * 1.003);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), p.clone().normalize());
    return { pos: p, quat: q };
  }, []);
  useFrame((s) => {
    const t = clock(s.clock.elapsedTime);
    [ring1.current, ring2.current].forEach((m, i) => {
      if (!m) return;
      const k = (t * 0.6 + i * 0.5) % 1;
      m.scale.setScalar(0.4 + k * 2.2);
      (m.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.85;
    });
  });
  return (
    <group position={pos} quaternion={quat}>
      <mesh ref={ring1}>
        <ringGeometry args={[0.07, 0.085, 40]} />
        <meshBasicMaterial color={BRAND.gold} transparent depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={ring2}>
        <ringGeometry args={[0.07, 0.085, 40]} />
        <meshBasicMaterial color={BRAND.gold} transparent depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
      {/* the pin: a red head on a gold needle standing on the surface */}
      <mesh position={[0, 0, 0.13]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.008, 0.008, 0.26, 8]} />
        <meshStandardMaterial color={BRAND.gold} metalness={0.9} roughness={0.25} />
      </mesh>
      <mesh position={[0, 0, 0.29]}>
        <sphereGeometry args={[0.065, 24, 16]} />
        <meshStandardMaterial color={BRAND.redBright} emissive={BRAND.red} emissiveIntensity={0.9} metalness={0.3} roughness={0.3} />
      </mesh>
      <mesh>
        <circleGeometry args={[0.05, 24]} />
        <meshBasicMaterial color="#fff2c4" toneMapped={false} />
      </mesh>
    </group>
  );
}

/* ---------------- globe + rotation ---------------- */

function Globe() {
  const { progress, pointer } = useScene();
  const clock = useIdleClock();
  const tilt = useRef<THREE.Group>(null);
  const spin = useRef<THREE.Group>(null);
  const target = useMemo(() => {
    const v = latLonToVec(HUB.lat, HUB.lon, 1);
    const yaw = Math.atan2(-v.x, v.z);
    const zAfter = -v.x * Math.sin(yaw) + v.z * Math.cos(yaw);
    const pitch = Math.atan2(v.y, zAfter);
    return { yaw, pitch };
  }, []);
  useFrame((s, dt) => {
    const t = clock(s.clock.elapsedTime);
    const p = smoothstep(0, 1, progress.current);
    const f = 1 - Math.exp(-Math.min(dt, 0.1) * 4);
    if (spin.current) {
      // start turned ~120 degrees west (Atlantic / Americas in view), end facing Iraq
      const yaw = target.yaw + (1 - p) * 2.0 + Math.sin(t * 0.12) * 0.05 * (1 - p) + pointer.current.x * 0.08;
      spin.current.rotation.y += (yaw - spin.current.rotation.y) * (s.clock.elapsedTime < 0.2 ? 1 : f);
    }
    if (tilt.current) {
      const pitch = THREE.MathUtils.lerp(0.35, target.pitch * 0.9, p) - pointer.current.y * 0.06;
      tilt.current.rotation.x += (pitch - tilt.current.rotation.x) * (s.clock.elapsedTime < 0.2 ? 1 : f);
    }
  });
  return (
    <group ref={tilt}>
      <group ref={spin}>
        <Sphere />
        <Dots />
        {ORIGINS.map((o, i) => (
          <Arc key={o.name} from={o} offset={i * 0.27} />
        ))}
        <Pin />
      </group>
    </group>
  );
}

export default function RouteGlobe3D(props: ObjectProps) {
  const subject = useRef<THREE.Group>(null);
  return (
    <ObjectCanvas {...props} camera={{ position: [0, 0, 8.7], fov: 35 }}>
      <ambientLight intensity={0.5} />
      <directionalLight position={[2, 3, 5]} intensity={2} />
      <FitGroup baseAspect={1.0}>
        <Atmosphere />
        <group ref={subject}>
          <Globe />
        </group>
      </FitGroup>
      <PortraitFrame subject={subject} />
    </ObjectCanvas>
  );
}
