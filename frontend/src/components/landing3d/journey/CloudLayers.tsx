import { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { smooth, type JourneyState } from './timeline';

/**
 * A real cloud sea: three large layered sheets of soft, sunlit fbm noise at
 * different heights. They parallax against each other as the camera moves and
 * the top sheet hides the ground in haze. Seen from below they read as a broken
 * ceiling. No sprites, no bokeh dots.
 */

const vert = /* glsl */ `
  varying vec3 vW;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;
const frag = /* glsl */ `
  uniform vec3 uLit;
  uniform vec3 uShade;
  uniform vec3 uHaze;
  uniform vec3 uSun;
  uniform float uTime;
  uniform float uBelow;
  uniform float uOpacity;
  uniform float uScale;
  uniform float uSeed;
  uniform float uCover;
  uniform float uSolid;
  varying vec3 vW;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * noise(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }
  void main() {
    vec2 p = vW.xz / uScale + vec2(uSeed, uSeed * 0.37) + vec2(uTime * 0.003, 0.0);
    // domain warp for billowy shapes
    vec2 q = vec2(fbm(p + 1.3), fbm(p + 7.1));
    float d = fbm(p + q * 0.9);
    float d2 = fbm(p + q * 0.9 + normalize(uSun.xz + 1e-4) * 0.035);
    float cov = smoothstep(uCover, uCover + 0.22, d);
    // self-shadow: brighter where density falls towards the sun
    float shade = clamp((d - d2) * 10.0 + 0.6, 0.0, 1.0);
    vec3 col = mix(uShade, uLit, mix(shade, 0.35, uBelow));
    // bright silver lining on the thin edges
    col += uLit * (1.0 - cov) * cov * 0.6 * (1.0 - uBelow);
    float dist = length(vW.xz - cameraPosition.xz);
    float haze = smoothstep(2500.0, 24000.0, dist);
    col = mix(col, uHaze, haze);
    float a = mix(cov, 1.0, haze * uSolid * 0.92);
    // the top sheet fills its gaps with distant haze so the ground never shows black
    vec3 gap = mix(uShade * 0.6, uHaze, 0.6);
    col = mix(mix(gap, col, cov), col, 1.0 - uSolid * (1.0 - uBelow));
    a = max(a, uSolid * (1.0 - uBelow) * 0.82);
    gl_FragColor = vec4(col, a * uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export type CloudPalette = { lit: string; shade: string; haze: string; litBelow: string; shadeBelow: string; hazeBelow: string };

export const DAY_CLOUDS: CloudPalette = { lit: '#fff1de', shade: '#c49a86', haze: '#f0cfa9', litBelow: '#a7898f', shadeBelow: '#5b4b58', hazeBelow: '#8a7280' };
export const NIGHT_CLOUDS: CloudPalette = { lit: '#6a7396', shade: '#262b42', haze: '#161c30', litBelow: '#4a4f6a', shadeBelow: '#1a1e2e', hazeBelow: '#141a2c' };

const LAYERS = [
  { f: 0.0, scale: 2200, seed: 3.1, cover: 0.5, solid: 0, op: 0.75 },
  { f: 0.55, scale: 1500, seed: 7.7, cover: 0.48, solid: 0, op: 0.85 },
  { f: 1.0, scale: 1100, seed: 1.9, cover: 0.42, solid: 1, op: 1 },
];

const C1 = new THREE.Color();
const C2 = new THREE.Color();

export default function CloudLayers({ S, base, top, palette, active }: { S: JourneyState; base: number; top: number; palette: CloudPalette; active: (S: JourneyState) => boolean }) {
  const camera = useThree((s) => s.camera);
  const layers = S.quality === 'high' ? LAYERS : [LAYERS[0], LAYERS[2]];
  const mats = useMemo(
    () =>
      layers.map(
        (l) =>
          new THREE.ShaderMaterial({
            vertexShader: vert,
            fragmentShader: frag,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            uniforms: {
              uLit: { value: new THREE.Color() },
              uShade: { value: new THREE.Color() },
              uHaze: { value: new THREE.Color() },
              uSun: { value: new THREE.Vector3(0, 0.1, -1) },
              uTime: { value: 0 },
              uBelow: { value: 0 },
              uOpacity: { value: l.op },
              uScale: { value: l.scale },
              uSeed: { value: l.seed },
              uCover: { value: l.cover },
              uSolid: { value: l.solid },
            },
          }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [S.quality],
  );
  const refs = useRef<THREE.Mesh[]>([]);
  useFrame(() => {
    const on = active(S);
    layers.forEach((l, i) => {
      const m = refs.current[i];
      if (!m) return;
      m.visible = on;
      if (!on) return;
      const y = base + (top - base) * l.f;
      m.position.set(camera.position.x, y, camera.position.z);
      const above = smooth(camera.position.y, y - 10, y + 30);
      const u = mats[i].uniforms;
      u.uTime.value = S.t;
      u.uBelow.value = 1 - above;
      u.uSun.value.copy(S.sunDir);
      u.uLit.value.copy(C1.set(palette.litBelow)).lerp(C2.set(palette.lit), above);
      u.uShade.value.copy(C1.set(palette.shadeBelow)).lerp(C2.set(palette.shade), above);
      u.uHaze.value.copy(C1.set(palette.hazeBelow)).lerp(C2.set(palette.haze), above);
      // seen from far below it is a high broken ceiling, not a lid
      u.uOpacity.value = l.op * THREE.MathUtils.lerp(0.6, 1, above);
    });
  });
  return (
    <group>
      {layers.map((l, i) => (
        <mesh key={l.seed} ref={(m) => m && (refs.current[i] = m)} rotation={[-Math.PI / 2, 0, 0]} material={mats[i]} renderOrder={-1 + i * 0.01} frustumCulled={false}>
          <planeGeometry args={[60000, 60000, 1, 1]} />
        </mesh>
      ))}
    </group>
  );
}
