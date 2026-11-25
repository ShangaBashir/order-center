import * as THREE from 'three';

/**
 * Light-point cloud (runway lights, city lights, approach strobes) in one draw call.
 * size is in metres; points never shrink below ~1.6 px so far lights still twinkle.
 * flash >= 0 makes a point a sequenced strobe (phase in 0..1 along a 0.5 s cycle).
 */
export type LightPoint = { x: number; y: number; z: number; color: THREE.ColorRepresentation; size: number; flash?: number };

const vert = /* glsl */ `
  attribute vec3 color;
  attribute float size;
  attribute float flash;
  uniform float uScale;
  uniform float uTime;
  uniform float uMinPx;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float px = size * uScale / max(0.1, -mv.z);
    float a = 1.0;
    if (flash >= 0.0) {
      float ph = fract(uTime * 2.0 - flash);
      a = smoothstep(0.12, 0.0, ph) * 1.6;
      px *= 1.0 + a;
    }
    vAlpha = a * clamp(px / uMinPx, 0.25, 1.0);
    gl_PointSize = max(px, uMinPx);
    vColor = color;
    gl_Position = projectionMatrix * mv;
  }
`;
const frag = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  uniform float uOpacity;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d) * 2.0;
    float core = smoothstep(0.35, 0.0, r);
    float halo = exp(-r * r * 6.0) * 0.55;
    float a = (core + halo) * vAlpha * uOpacity;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor * (core * 1.6 + halo), a);
  }
`;

export function makeLightPoints(list: LightPoint[]) {
  const n = list.length;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const size = new Float32Array(n);
  const flash = new Float32Array(n);
  const c = new THREE.Color();
  list.forEach((l, i) => {
    pos[i * 3] = l.x;
    pos[i * 3 + 1] = l.y;
    pos[i * 3 + 2] = l.z;
    c.set(l.color);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    size[i] = l.size;
    flash[i] = l.flash ?? -1;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('size', new THREE.BufferAttribute(size, 1));
  g.setAttribute('flash', new THREE.BufferAttribute(flash, 1));
  g.computeBoundingSphere();
  const m = new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    uniforms: { uScale: { value: 500 }, uTime: { value: 0 }, uMinPx: { value: 2.2 }, uOpacity: { value: 1 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  return pts;
}

export function updateLightPoints(pts: THREE.Points, heightPx: number, time: number, opacity = 1) {
  const m = pts.material as THREE.ShaderMaterial;
  m.uniforms.uScale.value = heightPx * 0.9;
  m.uniforms.uTime.value = time;
  m.uniforms.uOpacity.value = opacity;
}

/** small seeded RNG */
export function rng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** 2D value noise in [0,1] */
export function noise2(x: number, y: number) {
  const xi = Math.floor(x),
    yi = Math.floor(y);
  const xf = x - xi,
    yf = y - yi;
  const h = (a: number, b: number) => {
    const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const u = xf * xf * (3 - 2 * xf),
    v = yf * yf * (3 - 2 * yf);
  return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v;
}

export function fbm2(x: number, y: number, oct = 5) {
  let a = 0.5,
    f = 1,
    s = 0;
  for (let i = 0; i < oct; i++) {
    s += a * noise2(x * f, y * f);
    f *= 2.03;
    a *= 0.5;
  }
  return s;
}
