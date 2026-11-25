import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { lerp, smooth, type CamOut, type JourneyState } from './timeline';
import { glowTexture, labelTexture } from './textures';
import { rng } from './points';
import { isLand } from './land';

/**
 * Stage 3, "over the world": the premium dotted globe (gold land dots on deep
 * navy, same continents as RouteGlobe3D), gold routes drawing in from Europe,
 * Turkey, the USA and China to a pulsing pin on Sulaymaniyah. Night falls: the
 * dots warm up into city-light orange around Iraq.
 */

export const GR = 100; // globe radius

export function latLon(lat: number, lon: number, r = 1, out = new THREE.Vector3()) {
  const la = (lat * Math.PI) / 180,
    lo = (lon * Math.PI) / 180;
  return out.set(Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)).multiplyScalar(r);
}

const DEST = latLon(35.56, 45.43); // Sulaymaniyah
const ROUTES = [
  { lat: 50.6, lon: 5.4, main: true }, // Liege cargo hub (the jet we follow)
  { lat: 41.0, lon: 29.0, main: false }, // Istanbul
  { lat: 40.7, lon: -74.0, main: false }, // New York
  { lat: 23.1, lon: 113.3, main: false }, // Guangzhou
];

function arcCurve(lat: number, lon: number) {
  const a = latLon(lat, lon, GR);
  const b = DEST.clone().multiplyScalar(GR);
  const dist = a.angleTo(b);
  const lift = GR * (1.02 + dist * 0.2);
  const mid = a.clone().add(b).normalize().multiplyScalar(lift);
  const c1 = a.clone().lerp(mid, 0.6).normalize().multiplyScalar(lift * 0.97);
  const c2 = b.clone().lerp(mid, 0.6).normalize().multiplyScalar(lift * 0.97);
  return new THREE.CubicBezierCurve3(a, c1, c2, b);
}

const sphereVert = /* glsl */ `
  varying vec3 vN; varying vec3 vV;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;
const sphereFrag = /* glsl */ `
  uniform float uNight;
  varying vec3 vN; varying vec3 vV;
  void main() {
    float f = pow(1.0 - max(dot(vN, vV), 0.0), 4.0);
    float light = 0.6 + 0.4 * max(dot(vN, normalize(vec3(-0.4, 0.5, 0.8))), 0.0);
    vec3 base = mix(vec3(0.0045, 0.009, 0.03), vec3(0.002, 0.004, 0.015), uNight);
    vec3 rim = mix(vec3(0.03, 0.06, 0.2), vec3(0.02, 0.035, 0.12), uNight);
    gl_FragColor = vec4(base * light + rim * f * 0.6, 1.0);
    #include <colorspace_fragment>
  }
`;
const atmoFrag = /* glsl */ `
  uniform vec3 uColor; varying vec3 vN; varying vec3 vV;
  void main() {
    float d = dot(vN, vV);
    float a = pow(smoothstep(0.0, 0.5, -d), 2.2);
    gl_FragColor = vec4(uColor, a * 0.4);
  }
`;
const dotVert = /* glsl */ `
  attribute float aHub;
  attribute float aSeed;
  uniform float uScale;
  uniform float uNight;
  uniform float uTime;
  varying float vHub;
  varying float vCity;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vHub = aHub;
    // at night some dots become city lights, more of them close to Iraq
    vCity = step(1.0 - (0.12 + aHub * 0.5) * uNight, aSeed);
    float s = (1.0 + aHub * 0.35 + vCity * 0.4) * 0.95;
    gl_PointSize = max(1.5, s * uScale / -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;
const dotFrag = /* glsl */ `
  uniform vec3 uGold;
  uniform vec3 uCity;
  uniform float uNight;
  varying float vHub;
  varying float vCity;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float r = length(c) * 2.0;
    float aa = fwidth(r);
    float a = 1.0 - smoothstep(0.75 - aa, 0.75 + aa, r);
    if (a < 0.02) discard;
    vec3 gold = uGold * mix(0.6, 1.0, vHub) * mix(1.0, 0.45, uNight);
    vec3 col = mix(gold, uCity * 1.6, vCity);
    gl_FragColor = vec4(col, a * mix(0.85, 1.0, vHub));
    #include <colorspace_fragment>
  }
`;
const arcVert = /* glsl */ `
  varying float vU;
  void main() {
    vU = uv.x;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const arcFrag = /* glsl */ `
  uniform float uTime;
  uniform float uReveal;
  uniform float uAlpha;
  uniform vec3 uColor;
  uniform vec3 uHead;
  varying float vU;
  void main() {
    if (vU > uReveal) discard;
    float d = vU - uReveal;
    float head = exp(-pow(d * 14.0, 2.0));
    float run = exp(-pow((vU - fract(uTime * 0.3)) * 10.0, 2.0)) * step(0.999, uReveal);
    vec3 col = mix(uColor, uHead, clamp(head + run, 0.0, 1.0));
    float a = (0.6 + 0.4 * head + run * 0.5) * uAlpha;
    gl_FragColor = vec4(col * (1.2 + head + run), a);
    #include <colorspace_fragment>
  }
`;

export function globeCamera(S: JourneyState, o: CamOut, portrait: boolean) {
  const p = S.p;
  const k1 = smooth(p, 0.552, 0.635);
  const k2 = smooth(p, 0.685, 0.75);
  const start = latLon(46, 12);
  const mid = latLon(44, 26).add(new THREE.Vector3(0, 0.25, 0)).normalize();
  const dest = DEST.clone().add(new THREE.Vector3(0, 0.18, 0)).normalize();
  // always aimed at the globe, so it is in frame on every screen shape
  const near = portrait ? 1.9 : 1.32;
  const far = portrait ? 4.3 : 2.75;
  const end = portrait ? 2.75 : 1.85;
  const dir = start.clone().lerp(mid, k1).lerp(dest, k2).normalize();
  const dist = lerp(lerp(near, far, k1), end, k2) * GR;
  o.pos.copy(dir).multiplyScalar(dist);
  // a little look-ahead towards Iraq at the start shows the curved horizon
  o.target.set(0, 0, 0).lerp(DEST.clone().multiplyScalar(GR * 0.55), (1 - k1) * 0.9 + k2 * 0.6);
  o.fov = lerp(48, 40, k1);
  o.shake = 0;
  o.roll = 0;
}

export default function GlobeSet({ S, labels }: { S: JourneyState; labels?: { [k: string]: string } }) {
  const root = useRef<THREE.Group>(null);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const sphereMat = useMemo(() => new THREE.ShaderMaterial({ vertexShader: sphereVert, fragmentShader: sphereFrag, uniforms: { uNight: { value: 0 } } }), []);
  const atmoMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: sphereVert,
        fragmentShader: atmoFrag,
        uniforms: { uColor: { value: new THREE.Color('#5a78d6') } },
        transparent: true,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    [],
  );
  const dots = useMemo(() => {
    const N = S.quality === 'high' ? 26000 : 13000;
    const pts: number[] = [];
    const hub: number[] = [];
    const seed: number[] = [];
    const r = rng(11);
    const golden = Math.PI * (3 - Math.sqrt(5));
    const v = new THREE.Vector3();
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2;
      const lat = THREE.MathUtils.radToDeg(Math.asin(y));
      const th = golden * i;
      const lon = THREE.MathUtils.radToDeg(Math.atan2(Math.sin(th), Math.cos(th)));
      if (!isLand(lon, lat)) continue;
      latLon(lat, lon, GR * 1.003, v);
      pts.push(v.x, v.y, v.z);
      const dHub = Math.hypot(lat - 35.56, (lon - 45.43) * Math.cos((lat * Math.PI) / 180));
      hub.push(dHub < 10 ? 1 : dHub < 20 ? 0.5 : 0);
      seed.push(r());
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute('aHub', new THREE.Float32BufferAttribute(hub, 1));
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
    const m = new THREE.ShaderMaterial({
      vertexShader: dotVert,
      fragmentShader: dotFrag,
      transparent: true,
      depthWrite: false,
      uniforms: { uScale: { value: 500 }, uNight: { value: 0 }, uTime: { value: 0 }, uGold: { value: new THREE.Color('#e2c46e') }, uCity: { value: new THREE.Color('#ffae4a') } },
    });
    const p = new THREE.Points(g, m);
    p.frustumCulled = false;
    return p;
  }, [S.quality]);
  const arcs = useMemo(
    () =>
      ROUTES.map((rt) => {
        const g = new THREE.TubeGeometry(arcCurve(rt.lat, rt.lon), 160, rt.main ? 0.42 : 0.24, 8, false);
        const m = new THREE.ShaderMaterial({
          vertexShader: arcVert,
          fragmentShader: arcFrag,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          uniforms: { uTime: { value: 0 }, uReveal: { value: 0 }, uAlpha: { value: rt.main ? 1 : 0.55 }, uColor: { value: new THREE.Color('#d4af37') }, uHead: { value: new THREE.Color('#fff4d0') } },
        });
        return { g, m, main: rt.main, start: latLon(rt.lat, rt.lon, GR * 1.004) };
      }),
    [],
  );
  const glow = useMemo(() => glowTexture('rgba(255,248,225,1)', 'rgba(212,175,55,0.5)'), []);
  const headMat = useMemo(() => new THREE.SpriteMaterial({ map: glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), [glow]);
  const destText = labels?.destination ?? 'Sulaymaniyah';
  const label = useMemo(() => labelTexture(destText), [destText]);
  const labelMat = useMemo(() => new THREE.SpriteMaterial({ map: label, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }), [label]);
  const stars = useMemo(() => {
    const r = rng(5);
    const n = S.quality === 'high' ? 2500 : 1000;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize().multiplyScalar(5000 + r() * 2000);
      pos.set([v.x, v.y, v.z], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return new THREE.Points(g, new THREE.PointsMaterial({ color: '#b9c4ee', size: 1.2, sizeAttenuation: false, transparent: true, opacity: 0.55, depthWrite: false }));
  }, [S.quality]);
  useEffect(
    () => () => {
      arcs.forEach((a) => a.g.dispose());
      dots.geometry.dispose();
      label.dispose();
      stars.geometry.dispose();
    },
    [arcs, dots, label, stars],
  );
  const pinRef = useRef<THREE.Group>(null);
  const rings = useRef<THREE.Mesh[]>([]);
  const head = useRef<THREE.Sprite>(null);
  const lab = useRef<THREE.Sprite>(null);
  const pinQ = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), DEST.clone()), []);
  const mainCurve = useMemo(() => arcCurve(ROUTES[0].lat, ROUTES[0].lon), []);

  useFrame(() => {
    if (!root.current) return;
    root.current.visible = S.set === 'globe';
    if (!root.current.visible) return;
    const p = S.p;
    const night = smooth(p, 0.62, 0.73);
    sphereMat.uniforms.uNight.value = night;
    const dm = dots.material as THREE.ShaderMaterial;
    dm.uniforms.uScale.value = size.height * dpr * 0.9;
    dm.uniforms.uNight.value = night;
    const draw = smooth(p, 0.575, 0.69);
    arcs.forEach((a, i) => {
      a.m.uniforms.uTime.value = S.t;
      // the side routes trail the main one slightly
      a.m.uniforms.uReveal.value = a.main ? draw : smooth(p, 0.59 + i * 0.012, 0.7 + i * 0.01);
    });
    if (head.current) {
      mainCurve.getPoint(Math.min(draw, 0.999), head.current.position);
      head.current.visible = draw > 0.002 && draw < 0.995;
      head.current.scale.setScalar(7 + Math.sin(S.t * 8) * 1.2);
    }
    const arrive = smooth(p, 0.675, 0.7);
    rings.current.forEach((m, i) => {
      if (!m) return;
      const k = (S.t * 0.6 + i * 0.5) % 1;
      m.scale.setScalar(1 + k * 5);
      (m.material as THREE.MeshBasicMaterial).opacity = (1 - k) * (0.35 + 0.65 * arrive);
    });
    if (lab.current) {
      lab.current.position.copy(DEST).multiplyScalar(GR * 1.1);
      lab.current.scale.set(22, 3.45, 1);
      lab.current.material.opacity = smooth(p, 0.66, 0.7);
    }
    S.sunDir.set(-0.4, 0.5, 0.8);
  });

  return (
    <group ref={root} visible={false}>
      <primitive object={stars} />
      <mesh material={sphereMat}>
        <sphereGeometry args={[GR, 96, 64]} />
      </mesh>
      <mesh material={atmoMat} scale={1.08}>
        <sphereGeometry args={[GR, 64, 48]} />
      </mesh>
      <primitive object={dots} />
      {arcs.map((a, i) => (
        <group key={i}>
          <mesh geometry={a.g} material={a.m} />
          <mesh position={a.start}>
            <sphereGeometry args={[a.main ? 0.9 : 0.6, 12, 8]} />
            <meshBasicMaterial color="#d4af37" toneMapped={false} />
          </mesh>
        </group>
      ))}
      <sprite ref={head} material={headMat} />
      {/* the pin on Sulaymaniyah: gold needle, red head, pulsing gold rings */}
      <group ref={pinRef} position={DEST.clone().multiplyScalar(GR * 1.003)} quaternion={pinQ}>
        {[0, 1].map((i) => (
          <mesh key={i} ref={(m) => m && (rings.current[i] = m)}>
            <ringGeometry args={[0.9, 1.15, 48]} />
            <meshBasicMaterial color="#d4af37" transparent depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
          </mesh>
        ))}
        <mesh position={[0, 0, 2.2]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.12, 0.12, 4.4, 8]} />
          <meshBasicMaterial color="#d4af37" toneMapped={false} />
        </mesh>
        <mesh position={[0, 0, 4.8]}>
          <sphereGeometry args={[1.0, 24, 16]} />
          <meshBasicMaterial color={new THREE.Color('#c0261d').multiplyScalar(1.4)} toneMapped={false} />
        </mesh>
      </group>
      <sprite ref={lab} material={labelMat} />
    </group>
  );
}
