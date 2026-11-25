import * as THREE from 'three';

/**
 * The flight script: progress p (0..1) -> plane pose, camera, light and set.
 * Pure functions + reused temp objects, evaluated once per frame by the Director.
 *
 * Stages: 0 airport at dusk, 1 takeoff, 2 climb + cruise above the clouds,
 *         3 over the world (globe), 4 night descent to Sulaymaniyah, 5 delivery.
 * Plane local frame: forward = -Z, up = +Y, right wing = +X.
 */

export const STAGES = [0, 0.12, 0.3, 0.55, 0.75, 0.92] as const;
export const KEY_FRAMES = [0.06, 0.22, 0.44, 0.7, 0.878, 0.965]; // reduced-motion stills

export function stageOf(p: number) {
  let s = 0;
  for (let i = 0; i < STAGES.length; i++) if (p >= STAGES[i]) s = i;
  return s;
}

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const range = (p: number, a: number, b: number) => clamp01((p - a) / (b - a));
export const smooth = (p: number, a: number, b: number) => {
  const t = range(p, a, b);
  return t * t * (3 - 2 * t);
};
export const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

export type SetName = 'air' | 'globe' | 'city' | 'door';

export function setOf(p: number): SetName {
  if (p < STAGES[3]) return 'air';
  if (p < STAGES[4]) return 'globe';
  if (p < STAGES[5]) return 'city';
  return 'door';
}

/** Everything the frame needs, written by the Director, read by every set. */
export type JourneyState = {
  p: number; // damped progress
  t: number; // seconds (frozen when reduced motion)
  set: SetName;
  stage: number;
  planePos: THREE.Vector3;
  planeQuat: THREE.Quaternion;
  planeVisible: boolean;
  gear: number; // 1 down, 0 up
  noseDoor: number; // 0 closed, 1 open
  thrust: number; // 0..1 engine glow
  contrail: number; // 0..1
  landingLights: number; // 0..1
  night: number; // 0 day/dusk, 1 night (plane lighting)
  speed: number; // 0..1 visual speed (light streaks)
  quality: 'high' | 'low';
  reduced: boolean;
  sunDir: THREE.Vector3; // direction to the sun / moon for the key light
  m: number; // +1 ltr, -1 rtl (mirrors camera side, never the logo)
};

export function makeState(quality: 'high' | 'low', reduced: boolean, m: number): JourneyState {
  return {
    p: 0,
    t: 0,
    set: 'air',
    stage: 0,
    planePos: new THREE.Vector3(),
    planeQuat: new THREE.Quaternion(),
    planeVisible: true,
    gear: 1,
    noseDoor: 0,
    thrust: 0,
    contrail: 0,
    landingLights: 0,
    night: 0,
    speed: 0,
    quality,
    reduced,
    sunDir: new THREE.Vector3(0, 0.1, -1),
    m,
  };
}

/* ------------------------------------------------------------------ */
/* AIR set (airport -> takeoff -> clouds -> cruise), p in [0, 0.55)    */
/* ------------------------------------------------------------------ */

export const APRON = new THREE.Vector3(-80, 0, 70); // parked plane centre
const LIFT_P = 0.245;
const ROLL_START = 0.165;
const TAXI_END = 0.155;
const ROLL_LEN = 1500;

const bez = (a: number, b: number, c: number, d: number, t: number) => {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
};

// precomputed airborne distance table (speed eases from takeoff speed down to cruise "screen speed")
const AIR_N = 600;
const airZ = new Float32Array(AIR_N + 1);
(() => {
  const vLift = (2 * ROLL_LEN) / (LIFT_P - ROLL_START); // dz/dp at liftoff
  let z = 0;
  airZ[0] = 0;
  const span = 0.55 - LIFT_P;
  for (let i = 1; i <= AIR_N; i++) {
    const p = LIFT_P + (i / AIR_N) * span;
    const k = smooth(p, LIFT_P, 0.4);
    const v = lerp(vLift, 9000, k);
    z += v * (span / AIR_N);
    airZ[i] = z;
  }
})();

export const CRUISE_ALT = 620;
export const CLOUD_BASE = 260;
export const CLOUD_TOP = 360;

function altitude(p: number) {
  if (p < LIFT_P) return 0;
  const s = range(p, LIFT_P, 0.43);
  // gentle rotation then a steady climb, levelling off at cruise
  return CRUISE_ALT * smoother(s);
}

export function airPos(p: number, out: THREE.Vector3) {
  if (p <= 0.12) return out.copy(APRON);
  if (p < TAXI_END) {
    const t = smooth(p, 0.12, TAXI_END);
    out.set(bez(APRON.x, APRON.x, 0, 0, t), 0, bez(APRON.z, APRON.z - 60, 60, -10, t));
    return out;
  }
  if (p < ROLL_START) return out.set(0, 0, -10);
  if (p < LIFT_P) {
    const s = range(p, ROLL_START, LIFT_P);
    return out.set(0, 0, -10 - ROLL_LEN * s * s);
  }
  const f = ((p - LIFT_P) / (0.55 - LIFT_P)) * AIR_N;
  const i = Math.min(AIR_N - 1, Math.floor(f));
  const z = lerp(airZ[i], airZ[i + 1], f - i);
  // a slow left turn in cruise so the sun swings across the frame
  const turn = smooth(p, 0.4, 0.55);
  return out.set(-turn * turn * 900, altitude(p), -10 - ROLL_LEN - z);
}

/* ------------------------------------------------------------------ */
/* CITY set (night approach + landing), p in [0.75, 0.92)             */
/* ------------------------------------------------------------------ */

/** height of the plane origin above the ground with the gear down */
export const GEAR_H = 4.95;

export const TOUCH_P = 0.872;
export const TOUCH_Z = -300;
const GLIDE = Math.tan((3 * Math.PI) / 180);

function cityPos(p: number, out: THREE.Vector3) {
  if (p < TOUCH_P) {
    // distance to touchdown shrinks quadratic-ish -> constant approach speed
    const s = range(p, 0.75, TOUCH_P); // 0..1
    // cinematic slow-motion over the last few hundred metres
    const dist = 7600 * (1 - s) * (0.25 + 0.75 * (1 - s));
    const z = TOUCH_Z + dist;
    let y = dist * GLIDE;
    // flare in the last 300 m
    const fl = clamp01(1 - dist / 300);
    y = y * (1 - fl * 0.35) + 0 * fl;
    const x = -380 * Math.pow(clamp01((dist - 2600) / 5000), 2); // curving onto the centreline
    return out.set(x, Math.max(y, 0), z);
  }
  const s = range(p, TOUCH_P, 0.92);
  const z = TOUCH_Z - 380 * (1 - (1 - s) * (1 - s));
  // touchdown bounce
  const b = range(p, TOUCH_P, TOUCH_P + 0.012);
  const y = Math.sin(b * Math.PI) * 1.4 * (1 - b * 0.3);
  return out.set(0, y, z);
}

/* ------------------------------------------------------------------ */
/* plane pose                                                          */
/* ------------------------------------------------------------------ */

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');

function posFor(set: SetName, p: number, out: THREE.Vector3) {
  return set === 'city' ? cityPos(p, out) : airPos(p, out);
}

let lastYaw = 0;
export function planePose(S: JourneyState) {
  const { p, set } = S;
  S.planeVisible = set === 'air' || set === 'city';
  if (!S.planeVisible) return;
  posFor(set, p, S.planePos);
  S.planePos.y += GEAR_H;
  // heading from the path tangent
  const eps = 0.0015;
  posFor(set, Math.min(p + eps, set === 'air' ? 0.5499 : 0.9199), _a);
  posFor(set, Math.max(p - eps, set === 'air' ? 0 : 0.75), _b);
  _a.sub(_b);
  let yaw = lastYaw;
  let pitch = 0;
  const horiz = Math.hypot(_a.x, _a.z);
  if (horiz > 0.05) {
    yaw = Math.atan2(-_a.x, -_a.z);
    pitch = Math.atan2(_a.y, horiz);
  } else if (set === 'air' && p <= 0.12) yaw = 0;
  lastYaw = yaw;
  // yaw rate -> bank
  posFor(set, Math.min(p + 2 * eps, set === 'air' ? 0.5499 : 0.9199), _b);
  let roll = 0;
  if (S.planePos.y > 5) {
    const y2 = Math.atan2(-(_b.x - S.planePos.x), -(_b.z - S.planePos.z));
    let d = y2 - yaw;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    roll = THREE.MathUtils.clamp(d * 9, -0.45, 0.45);
  }
  if (set === 'air') {
    // rotation: nose up before liftoff, angle of attack in the climb
    const rot = smooth(p, 0.228, LIFT_P);
    pitch += rot * 0.15 + smooth(p, LIFT_P, 0.3) * 0.04 - smooth(p, 0.38, 0.45) * 0.17;
    pitch = Math.max(pitch, rot * 0.15);
    roll += Math.sin(S.t * 0.35) * 0.03 * smooth(p, 0.36, 0.4);
  } else {
    // approach attitude + flare
    pitch = pitch * 0.2 + 0.03 + smooth(p, TOUCH_P - 0.01, TOUCH_P) * 0.07 - smooth(p, TOUCH_P + 0.006, TOUCH_P + 0.02) * 0.1;
  }
  _e.set(pitch, yaw, roll);
  S.planeQuat.setFromEuler(_e);

  if (set === 'air') {
    S.gear = 1 - smooth(p, 0.265, 0.29);
    S.noseDoor = 0; // loading through the side cargo door
    S.thrust = 0.25 + 0.75 * smooth(p, ROLL_START, 0.19) - 0.3 * smooth(p, 0.4, 0.46);
    S.contrail = smooth(p, 0.37, 0.41);
    S.landingLights = 1 - smooth(p, 0.3, 0.33);
    S.speed = smooth(p, ROLL_START, LIFT_P);
    S.night = 0.35 * (1 - smooth(p, 0.33, 0.37)); // dusk on the ground, golden light above the clouds
  } else {
    S.gear = smooth(p, 0.79, 0.82);
    S.noseDoor = 0;
    S.thrust = 0.35 + 0.4 * smooth(p, TOUCH_P + 0.004, TOUCH_P + 0.01) * (1 - smooth(p, 0.9, 0.92));
    S.contrail = 0;
    S.landingLights = 1;
    S.speed = 1 - smooth(p, TOUCH_P, 0.92) * 0.8;
    S.night = 1;
  }
}

/* ------------------------------------------------------------------ */
/* cameras                                                             */
/* ------------------------------------------------------------------ */

const _off = new THREE.Vector3();
const _tgt = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _fwd = new THREE.Vector3();

function chase(S: JourneyState, side: number, up: number, back: number, ahead: number, out: THREE.Vector3, target: THREE.Vector3, yawOnly = true) {
  _e.setFromQuaternion(S.planeQuat, 'YXZ');
  const yaw = _e.y;
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(yawOnly ? 0 : _e.x * 0.5, yaw, 0, 'YXZ'));
  _off.set(side * S.m, up, back).applyQuaternion(q);
  out.copy(S.planePos).add(_off);
  _fwd.set(0, 0, -1).applyQuaternion(q);
  target.copy(S.planePos).addScaledVector(_fwd, ahead);
}

/** Orbit around the plane: theta 0 = behind, PI/2 = right side, PI = in front. */
function orbit(S: JourneyState, theta: number, elev: number, dist: number, out: THREE.Vector3) {
  _e.setFromQuaternion(S.planeQuat, 'YXZ');
  const yaw = _e.y;
  const th = theta * S.m;
  _off.set(Math.sin(th) * Math.cos(elev) * dist, Math.sin(elev) * dist, Math.cos(th) * Math.cos(elev) * dist);
  _off.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  return out.copy(S.planePos).add(_off);
}

export type CamOut = { pos: THREE.Vector3; target: THREE.Vector3; fov: number; shake: number; roll: number };

export function airCamera(S: JourneyState, o: CamOut, portrait: boolean) {
  const p = S.p;
  const zoom = portrait ? 1.45 : 1; // portrait screens need the camera further out
  o.roll = 0;
  if (p < 0.12) {
    // establishing shot: loader pushing the container into the open nose
    const k = smooth(p, 0, 0.12);
    // from the front-left: the loader at the side cargo door, the runway lights beyond
    if (portrait) {
      // phone: further back and a little higher so the whole jet and the loader fit the tall frame
      o.pos.set(lerp(APRON.x - 62, APRON.x - 52, k), lerp(9, 8, k), lerp(APRON.z - 92, APRON.z - 78, k));
      o.target.set(APRON.x - 5, lerp(11, 10, k), lerp(APRON.z - 8, APRON.z - 10, k));
      o.fov = lerp(42, 40, k) - 10; // the Director adds 10 on portrait screens
    } else {
      o.pos.set(lerp(APRON.x - 44, APRON.x - 25, k), lerp(8, 4.6, k), lerp(APRON.z - 60, APRON.z - 36, k));
      o.target.set(lerp(APRON.x - 2, APRON.x - 4, k), lerp(4.5, 4.2, k), lerp(APRON.z - 16, APRON.z - 12, k));
      o.fov = lerp(42, 48, k);
    }
    o.shake = 0;
    return;
  }
  if (p < 0.33) {
    // taxi + takeoff: chase from behind and to the side, low, then let the jet climb away
    const k = smooth(p, 0.12, 0.16);
    const climb = smooth(p, LIFT_P - 0.005, 0.3);
    chase(S, -lerp(26, 13, smooth(p, 0.16, 0.22)) * zoom, lerp(6, 3.2, smooth(p, 0.16, 0.2)) - climb * 4, lerp(58, 42, smooth(p, 0.16, 0.235)) * zoom, 60, _cam, _tgt);
    // the camera lags the climb so the plane lifts in the frame
    _cam.y = Math.max(2.2, S.planePos.y * (1 - 0.35 * climb) + lerp(6, 3, k) - climb * 6);
    _tgt.y = S.planePos.y + 2 + climb * 4;
    // blend from the establishing shot
    if (k < 1) {
      const est = { pos: new THREE.Vector3(), target: new THREE.Vector3(), fov: 48, shake: 0, roll: 0 };
      airCamera({ ...S, p: 0.1199 }, est, portrait);
      _cam.lerpVectors(est.pos, _cam, k);
      _tgt.lerpVectors(est.target, _tgt, k);
    }
    o.pos.copy(_cam);
    o.target.copy(_tgt);
    o.fov = lerp(48, 56, S.speed) - climb * 4;
    o.shake = S.speed * (1 - climb * 0.7) * 0.9;
    o.roll = 0.025 * S.m * S.speed;
    // inside the clouds a bit of turbulence
    const inCloud = smooth(S.planePos.y, CLOUD_BASE - 40, CLOUD_BASE + 20) * (1 - smooth(S.planePos.y, CLOUD_TOP, CLOUD_TOP + 60));
    o.shake += inCloud * 0.8;
    return;
  }
  // climb through the deck, then a slow cinematic fly-by orbit
  const k0 = smooth(p, 0.33, 0.37);
  chase(S, -10 * zoom, -1, 46 * zoom, 50, _cam, _tgt);
  const ok = smooth(p, 0.37, 0.53);
  const theta = lerp(0.15, 3.6, ok);
  const elev = lerp(0.06, 0.22, Math.sin(ok * Math.PI)) - smooth(p, 0.47, 0.53) * 0.1;
  const dist = lerp(52, 78, Math.sin(ok * Math.PI * 0.9)) * zoom;
  orbit(S, theta, elev, dist, o.pos);
  o.pos.lerpVectors(_cam, o.pos, k0);
  o.target.copy(S.planePos);
  o.target.lerp(_tgt, 1 - k0);
  // final beat: rise and pull back high, the world opens up
  const up = smooth(p, 0.515, 0.55);
  o.pos.y += up * up * 700;
  o.pos.addScaledVector(_off.set(0, 0, 1).applyQuaternion(S.planeQuat), up * 500);
  o.target.y -= up * 300;
  o.fov = lerp(50, 44, ok) + up * 10;
  const inCloud = smooth(S.planePos.y, CLOUD_BASE - 40, CLOUD_BASE + 20) * (1 - smooth(S.planePos.y, CLOUD_TOP, CLOUD_TOP + 60));
  o.shake = inCloud * 0.8 + 0.08;
}

export function cityCamera(S: JourneyState, o: CamOut, portrait: boolean) {
  const p = S.p;
  const zoom = portrait ? 1.4 : 1;
  o.roll = 0;
  if (p < 0.835) {
    // breaking out of the clouds behind the jet, the valley lights below
    const k = smooth(p, 0.79, 0.835);
    chase(S, lerp(-14, 42, k) * zoom, lerp(9, 1, k), lerp(55, 78, k) * zoom, lerp(500, 140, k), o.pos, o.target);
    o.target.y = S.planePos.y - lerp(110, 4, smooth(p, 0.76, 0.83));
    o.fov = lerp(52, 46, k);
    o.shake = 0.35 * (1 - smooth(p, 0.77, 0.79));
    o.roll = 0.03 * S.m;
    return;
  }
  // tripod beside the touchdown zone, panning as the jet lands and rolls past
  const a = smooth(p, 0.835, 0.85);
  const tripod = _cam.set(-46 * S.m * zoom, 3.0, TOUCH_Z - 175 - (portrait ? 30 : 0));
  chase(S, 34 * zoom, -2, 30 * zoom, 120, o.pos, o.target);
  o.pos.lerp(tripod, a);
  _tgt.copy(S.planePos);
  _tgt.y += 2.5;
  o.target.lerp(_tgt, a);
  o.fov = lerp(46, 40, a) - smooth(p, 0.85, 0.875) * 8;
  const bump = range(p, TOUCH_P, TOUCH_P + 0.01);
  o.shake = Math.sin(bump * Math.PI) * 0.8 + 0.05;
}
