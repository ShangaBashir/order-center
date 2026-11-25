import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { lerp, smooth, type CamOut, type JourneyState } from './timeline';
import { glowTexture, labelTexture } from './textures';
import { rng } from './points';

/**
 * Stage 3, "over the world": a stylised night-falling globe, the route arc drawn
 * from a European cargo hub to Sulaymaniyah, a pulsing pin and a label.
 */

export const GR = 100; // globe radius

export function latLon(lat: number, lon: number, r = 1, out = new THREE.Vector3()) {
  const la = (lat * Math.PI) / 180,
    lo = (lon * Math.PI) / 180;
  return out.set(Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)).multiplyScalar(r);
}

const ORIGIN = latLon(50.6, 5.4); // Liege cargo hub
const DEST = latLon(35.56, 45.43); // Sulaymaniyah

function arcPoint(t: number, out: THREE.Vector3) {
  // great-circle slerp + altitude bump
  const ang = ORIGIN.angleTo(DEST);
  const s = Math.sin(ang);
  const a = Math.sin((1 - t) * ang) / s,
    b = Math.sin(t * ang) / s;
  out.copy(ORIGIN).multiplyScalar(a).addScaledVector(DEST, b).normalize();
  return out.multiplyScalar(GR * (1.002 + Math.sin(t * Math.PI) * 0.09));
}

const globeVert = /* glsl */ `
  varying vec3 vObj;
  varying vec3 vN;
  varying vec3 vView;
  void main() {
    vObj = normalize(position);
    vN = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vView = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const globeFrag = /* glsl */ `
  uniform vec3 uSun;
  uniform vec3 uDest;
  uniform float uTime;
  varying vec3 vObj;
  varying vec3 vN;
  varying vec3 vView;
  float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * noise(p); p *= 2.07; a *= 0.5; } return s; }
  void main() {
    vec3 n = normalize(vObj);
    // stylised continents, with land guaranteed around the Middle East / Europe corridor
    float land = fbm(n * 2.6 + vec3(3.1, 1.7, 0.4));
    float corridor = smoothstep(0.55, 0.0, distance(n, normalize(uDest + vec3(-0.25, 0.12, 0.25))));
    float lm = smoothstep(0.515, 0.525, land + corridor * 0.25);
    // crisp halftone dots on a lat/lon grid (anti-aliased with fwidth)
    float lat = asin(clamp(n.y, -1.0, 1.0));
    float lon = atan(n.x, n.z);
    float cell = 0.0125;
    vec2 g = vec2(lon * cos(lat), lat) / cell;
    vec2 f = fract(g) - 0.5;
    float r = length(f);
    float aa = fwidth(r) * 1.2;
    float dots = 1.0 - smoothstep(0.3 - aa, 0.3 + aa, r);
    float d = dot(normalize(vN), normalize(uSun));
    float lit = smoothstep(-0.05, 0.2, d);
    vec3 oceanDay = vec3(0.02, 0.05, 0.13);
    vec3 oceanNight = vec3(0.012, 0.022, 0.06);
    vec3 col = mix(oceanNight, oceanDay * (0.55 + 0.6 * max(d, 0.0)), lit);
    vec3 dotDay = vec3(0.86, 0.80, 0.62) * (0.45 + 0.75 * max(d, 0.0));
    vec3 dotNight = vec3(0.16, 0.19, 0.30);
    col = mix(col, mix(dotNight, dotDay, lit), dots * lm);
    // night side: warm city lights on some land dots
    float c1 = step(0.78, hash(floor(vec3(g, 1.0)))) * smoothstep(0.45, 0.7, fbm(n * 9.0 + 2.0));
    float nearDest = smoothstep(0.07, 0.0, distance(n, normalize(uDest)));
    float cities = clamp(c1 + nearDest * step(0.35, hash(floor(vec3(g, 2.0)))), 0.0, 1.0) * lm * dots;
    col += vec3(1.0, 0.66, 0.28) * cities * (1.0 - lit) * 1.8;
    // thin terminator line
    col += vec3(1.0, 0.55, 0.2) * exp(-d * d * 400.0) * 0.12;
    // crisp rim
    float fr = pow(1.0 - max(dot(normalize(vN), vView), 0.0), 4.0);
    col += vec3(0.25, 0.45, 0.95) * fr * (0.15 + 0.45 * lit);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
const atmoVert = /* glsl */ `
  varying vec3 vN; varying vec3 vView; varying vec3 vW;
  void main() {
    vN = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vW = wp.xyz;
    vView = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const atmoFrag = /* glsl */ `
  uniform vec3 uSun;
  varying vec3 vN; varying vec3 vView; varying vec3 vW;
  void main() {
    float i = pow(clamp(1.0 - abs(dot(vN, vView)), 0.0, 1.0), 4.0);
    float s = smoothstep(-0.3, 0.5, dot(normalize(vW), normalize(uSun)));
    vec3 c = mix(vec3(0.06, 0.12, 0.35), vec3(0.35, 0.65, 1.0), s);
    gl_FragColor = vec4(c * i * 0.9, i);
  }
`;

export function globeCamera(S: JourneyState, o: CamOut, portrait: boolean) {
  const p = S.p;
  const k1 = smooth(p, 0.555, 0.64);
  const k2 = smooth(p, 0.685, 0.75);
  const mid = arcPoint(0.5, new THREE.Vector3()).normalize();
  const start = arcPoint(0.12, new THREE.Vector3()).normalize();
  const dest = DEST.clone();
  // 1) low above the route start, looking along the curving horizon
  const pos1 = start.clone().multiplyScalar(GR * 1.07).add(new THREE.Vector3(0, 0, 0));
  const tgt1 = arcPoint(0.75, new THREE.Vector3()).normalize().multiplyScalar(GR * 1.0);
  tgt1.addScaledVector(start, GR * 0.15);
  // 2) the whole route
  const far = portrait ? 3.6 : 2.7;
  const dir2 = mid.clone().add(new THREE.Vector3(0, 0.35, 0)).normalize();
  const pos2 = dir2.multiplyScalar(GR * far);
  // 3) push in on Sulaymaniyah as night falls
  const pos3 = dest.clone().add(new THREE.Vector3(0, 0.25, 0)).normalize().multiplyScalar(GR * (portrait ? 1.75 : 1.45));
  o.pos.copy(pos1).lerp(pos2, k1);
  o.pos.setLength(lerp(GR * 1.07, GR * far, Math.pow(k1, 1.4)));
  o.pos.lerp(pos3, k2);
  o.target.copy(tgt1).lerp(new THREE.Vector3(0, 0, 0), k1).lerp(dest.clone().multiplyScalar(GR), k2);
  o.fov = lerp(60, 40, k1) - k2 * 4;
  o.shake = 0;
  o.roll = lerp(0.12 * S.m, 0, k1);
}

export default function GlobeSet({ S, labels }: { S: JourneyState; labels?: { [k: string]: string } }) {
  const root = useRef<THREE.Group>(null);
  const globeMat = useMemo(
    () => new THREE.ShaderMaterial({ vertexShader: globeVert, fragmentShader: globeFrag, uniforms: { uSun: { value: new THREE.Vector3(1, 0, 0) }, uDest: { value: DEST.clone() }, uTime: { value: 0 } } }),
    [],
  );
  const atmoMat = useMemo(
    () => new THREE.ShaderMaterial({ vertexShader: atmoVert, fragmentShader: atmoFrag, uniforms: { uSun: { value: new THREE.Vector3(1, 0, 0) } }, transparent: true, blending: THREE.AdditiveBlending, side: THREE.BackSide, depthWrite: false }),
    [],
  );
  const arcs = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 160; i++) pts.push(arcPoint(i / 160, new THREE.Vector3()));
    const curve = new THREE.CatmullRomCurve3(pts);
    return [new THREE.TubeGeometry(curve, 320, 0.55, 8, false), new THREE.TubeGeometry(curve, 320, 1.6, 8, false)] as const;
  }, []);
  const [arc, arcGlow] = arcs;
  const arcMat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color('#f5b22e').multiplyScalar(2.4), toneMapped: false, transparent: true }), []);
  const glowArcMat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color('#d4af37').multiplyScalar(1.6), toneMapped: false, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false }), []);
  const glow = useMemo(() => glowTexture('rgba(255,250,235,1)', 'rgba(212,175,55,0.45)'), []);
  const headMat = useMemo(() => new THREE.SpriteMaterial({ map: glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), [glow]);
  const pinMat = useMemo(() => new THREE.SpriteMaterial({ map: glow, color: '#ff6a4a', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), [glow]);
  const destText = labels?.destination ?? 'Sulaymaniyah';
  const label = useMemo(() => labelTexture(destText), [destText]);
  const labelMat = useMemo(() => new THREE.SpriteMaterial({ map: label, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }), [label]);
  const ring = useRef<THREE.Mesh>(null);
  const head = useRef<THREE.Sprite>(null);
  const pin = useRef<THREE.Sprite>(null);
  const lab = useRef<THREE.Sprite>(null);
  const arcRef = useRef<THREE.Mesh>(null);
  const arcGlowRef = useRef<THREE.Mesh>(null);
  const stars = useMemo(() => {
    const r = rng(5);
    const n = S.quality === 'high' ? 4000 : 1500;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize().multiplyScalar(5000 + r() * 2000);
      pos.set([v.x, v.y, v.z], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return new THREE.Points(g, new THREE.PointsMaterial({ color: '#cfd8ff', size: 1.4, sizeAttenuation: false, transparent: true, opacity: 0.8, depthWrite: false }));
  }, [S.quality]);
  useEffect(
    () => () => {
      arc.dispose();
      arcGlow.dispose();
      label.dispose();
      stars.geometry.dispose();
    },
    [arc, arcGlow, label, stars],
  );
  const tmp = useMemo(() => new THREE.Vector3(), []);
  const destUp = useMemo(() => DEST.clone().multiplyScalar(GR * 1.01), []);
  const ringQ = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), DEST.clone()), []);

  useFrame(() => {
    if (!root.current) return;
    root.current.visible = S.set === 'globe';
    if (!root.current.visible) return;
    const p = S.p;
    // night falls over Iraq: the sun swings from behind the camera to the far side
    const night = smooth(p, 0.6, 0.73);
    const sunAng = lerp(-0.2, 2.5, night);
    const base = DEST.clone();
    const sun = tmp.copy(base).applyAxisAngle(new THREE.Vector3(0, 1, 0), -sunAng).normalize();
    sun.y += 0.15;
    sun.normalize();
    globeMat.uniforms.uSun.value.copy(sun);
    atmoMat.uniforms.uSun.value.copy(sun);
    S.sunDir.copy(sun);
    const draw = smooth(p, 0.58, 0.7);
    const idx = Math.floor(arc.index!.count * draw / 6) * 6;
    arc.setDrawRange(0, idx);
    arcGlow.setDrawRange(0, idx);
    if (arcRef.current) arcRef.current.visible = draw > 0.001;
    if (arcGlowRef.current) {
      arcGlowRef.current.visible = draw > 0.001;
    }
    if (head.current) {
      arcPoint(draw, head.current.position);
      head.current.visible = draw > 0.001 && draw < 0.999;
      head.current.scale.setScalar(9 + Math.sin(S.t * 8) * 1.5);
    }
    const arrive = smooth(p, 0.69, 0.71);
    if (pin.current) {
      pin.current.position.copy(destUp);
      pin.current.scale.setScalar(6 + arrive * 6 + Math.sin(S.t * 3) * 1.2);
    }
    if (ring.current) {
      const ph = (S.t * 0.6) % 1;
      ring.current.position.copy(destUp);
      ring.current.quaternion.copy(ringQ);
      ring.current.scale.setScalar(1 + ph * 5);
      (ring.current.material as THREE.MeshBasicMaterial).opacity = (1 - ph) * 0.8 * (0.3 + arrive * 0.7);
    }
    if (lab.current) {
      lab.current.position.copy(DEST).multiplyScalar(GR * 1.08);
      lab.current.scale.set(24, 3.75, 1);
      lab.current.material.opacity = smooth(p, 0.66, 0.7);
    }
  });

  return (
    <group ref={root} visible={false}>
      <primitive object={stars} />
      <mesh material={globeMat}>
        <sphereGeometry args={[GR, 128, 96]} />
      </mesh>
      <mesh material={atmoMat} scale={1.025}>
        <sphereGeometry args={[GR, 96, 64]} />
      </mesh>
      <mesh ref={arcRef} geometry={arc} material={arcMat} />
      <mesh ref={arcGlowRef} geometry={arcGlow} material={glowArcMat} />
      <sprite ref={head} material={headMat} />
      <sprite ref={pin} material={pinMat} />
      <mesh ref={ring}>
        <ringGeometry args={[0.9, 1.2, 48]} />
        <meshBasicMaterial color="#ffb08a" transparent depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
      <sprite ref={lab} material={labelMat} />
      <sprite position={latLon(50.6, 5.4, GR * 1.01)} scale={5} material={headMat} />
    </group>
  );
}
