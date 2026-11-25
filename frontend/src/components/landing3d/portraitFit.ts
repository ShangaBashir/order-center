import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useMemo, type RefObject } from 'react';

/**
 * Portrait-phone camera framing.
 *
 * Phones show the 3D objects in tall boxes (4:5 cards, a full-height hero) with the text
 * at the top, so the subject must be big and sit in a chosen part of the canvas. These
 * helpers fit a subject's bounding box to a target screen rectangle for any canvas aspect
 * (360, 390, 430 wide ...): the camera keeps its viewing direction, is dollied to the
 * distance where the projected box just fits the rectangle, and a lens shift (projection
 * offset, never a mirror) moves the box centre to the rectangle centre.
 *
 * Desktop never uses this: isPortraitPhone() is false on viewports 768 px wide or more.
 */

/** Target area on the canvas, as fractions 0..1 (x from the left, y from the TOP). */
export type ScreenRect = { x0: number; x1: number; y0: number; y1: number };

/** True for a portrait canvas on a phone-sized viewport. Desktop framing is never touched. */
export function isPortraitPhone(size: { width: number; height: number }): boolean {
  const aspect = size.width / Math.max(1, size.height);
  if (aspect >= 0.82) return false;
  try {
    return window.innerWidth < 768;
  } catch {
    return false;
  }
}

const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _v = new THREE.Vector3();
const _c = new THREE.Vector3();
const _corners = Array.from({ length: 8 }, () => new THREE.Vector3());

export function boxCorners(b: THREE.Box3, out: THREE.Vector3[] = _corners): THREE.Vector3[] {
  for (let i = 0; i < 8; i++) {
    out[i].set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z);
  }
  return out;
}

/** NDC extents of the corners for a camera at `center - dir * d` looking along `dir`. */
function extents(points: THREE.Vector3[], center: THREE.Vector3, dir: THREE.Vector3, d: number, tanH: number, tanV: number) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of points) {
    _v.subVectors(p, center);
    const depth = Math.max(1e-3, d + _v.dot(dir));
    const x = _v.dot(_r) / (depth * tanH);
    const y = _v.dot(_u) / (depth * tanV);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

/**
 * Places `cam` so the world-space points fit `rect` (largest size that fits both ways),
 * viewing along `dir` (unit vector, camera -> subject). Returns the distance used.
 * `fixedDist` skips the search (e.g. a distance held from the rest pose).
 */
export function fitPointsToRect(
  cam: THREE.PerspectiveCamera,
  aspect: number,
  points: THREE.Vector3[],
  dir: THREE.Vector3,
  rect: ScreenRect,
  fixedDist?: number,
): number {
  const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
  const tanH = tanV * aspect;
  _r.crossVectors(dir, THREE.Object3D.DEFAULT_UP);
  if (_r.lengthSq() < 1e-8) _r.set(1, 0, 0);
  _r.normalize();
  _u.crossVectors(_r, dir).normalize();

  _c.set(0, 0, 0);
  for (const p of points) _c.add(p);
  _c.multiplyScalar(1 / points.length);
  let radius = 0;
  for (const p of points) radius = Math.max(radius, p.distanceTo(_c));

  const spanX = 2 * (rect.x1 - rect.x0);
  const spanY = 2 * (rect.y1 - rect.y0);
  let d = fixedDist ?? 0;
  if (fixedDist === undefined) {
    // spans shrink as the camera backs off: bisect for the closest distance that fits
    let lo = radius * 1.02 + cam.near, hi = radius * 400 + 10;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      const e = extents(points, _c, dir, mid, tanH, tanV);
      if (e.maxX - e.minX <= spanX && e.maxY - e.minY <= spanY) hi = mid;
      else lo = mid;
    }
    d = hi;
  }

  cam.position.copy(_c).addScaledVector(dir, -d);
  cam.up.copy(THREE.Object3D.DEFAULT_UP);
  cam.lookAt(_c);
  cam.updateMatrixWorld();

  // lens shift: projected box centre -> rect centre
  const e = extents(points, _c, dir, d, tanH, tanV);
  const cx = (e.minX + e.maxX) / 2;
  const cy = (e.minY + e.maxY) / 2;
  const tx = rect.x0 + rect.x1 - 1;
  const ty = 1 - (rect.y0 + rect.y1);
  cam.filmOffset = 0;
  cam.clearViewOffset();
  cam.updateProjectionMatrix();
  cam.projectionMatrix.elements[8] = cx - tx;
  cam.projectionMatrix.elements[9] = cy - ty;
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  return d;
}

/** Same as fitPointsToRect, for a world-space box. */
export function fitBoxToRect(
  cam: THREE.PerspectiveCamera,
  aspect: number,
  box: THREE.Box3,
  dir: THREE.Vector3,
  rect: ScreenRect,
  fixedDist?: number,
): number {
  return fitPointsToRect(cam, aspect, boxCorners(box), dir, rect, fixedDist);
}

/** Clears a lens shift left by the portrait framing (when a canvas turns back to landscape). */
export function clearLensShift(cam: THREE.PerspectiveCamera) {
  const e = cam.projectionMatrix.elements;
  if (e[8] !== 0 || e[9] !== 0) {
    cam.updateProjectionMatrix();
  }
}

/* ------------------------------------------------------------------ */
/* <PortraitFrame>: drop-in for the object canvases                     */
/* ------------------------------------------------------------------ */

/** Card objects: the subject fills ~70% of the 4:5 box, centred. */
export const CARD_RECT: ScreenRect = { x0: 0.15, x1: 0.85, y0: 0.15, y1: 0.85 };

const MAX_PER_SAMPLE = 420;
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();

/**
 * World-space points spread over the subject's meshes (vertices, thinned out; instanced
 * meshes contribute their instances' box corners). Fitting real points instead of the
 * axis-aligned box keeps round or diagonal subjects (globe, a 3/4 truck) as big as the
 * target, not shrunk by the box's empty corners.
 */
function samplePoints(root: THREE.Object3D, out: THREE.Vector3[]) {
  root.updateWorldMatrix(true, true);
  const meshes: THREE.Mesh[] = [];
  let total = 0;
  root.traverseVisible((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry?.attributes?.position) return;
    meshes.push(m);
    const inst = (m as unknown as THREE.InstancedMesh).isInstancedMesh ? (m as unknown as THREE.InstancedMesh).count * 8 : 0;
    total += inst || m.geometry.attributes.position.count;
  });
  if (!total) return;
  const keep = Math.min(1, MAX_PER_SAMPLE / total);
  for (const m of meshes) {
    const pos = m.geometry.attributes.position as THREE.BufferAttribute;
    if ((m as unknown as THREE.InstancedMesh).isInstancedMesh) {
      const im = m as unknown as THREE.InstancedMesh;
      if (!im.geometry.boundingBox) im.geometry.computeBoundingBox();
      const corners = boxCorners(im.geometry.boundingBox!, Array.from({ length: 8 }, () => new THREE.Vector3()));
      const step = Math.max(1, Math.round(1 / keep));
      for (let i = 0; i < im.count; i += step) {
        im.getMatrixAt(i, _m);
        _m.premultiply(im.matrixWorld);
        for (const c of corners) out.push(c.clone().applyMatrix4(_m));
      }
      continue;
    }
    // only vertices the index actually draws (simplified models keep unused ones in the buffer)
    const index = m.geometry.index;
    const n = index ? index.count : pos.count;
    const want = Math.max(Math.min(n, 8), Math.round(pos.count * keep));
    const step = n / want;
    for (let i = 0; i < want; i++) {
      const k = Math.floor(i * step);
      _p.fromBufferAttribute(pos, index ? index.getX(k) : k).applyMatrix4(m.matrixWorld);
      out.push(_p.clone());
    }
  }
}

/**
 * Mount LAST inside an object canvas. On portrait phones it re-frames the camera every
 * frame so `subject` fills `rect`, keeping the viewing direction the object's own rig
 * chose (orbits and idle drift still work). The subject is sampled a few times while it
 * settles (first ~3 s once it has geometry) and the union is then held, so spinning or
 * growing subjects do not make the camera breathe; it is sampled again when the canvas
 * size changes. Elsewhere it does nothing (and restores the camera it moved if the
 * canvas turns landscape).
 */
export function PortraitFrame({ subject, rect = CARD_RECT }: { subject: RefObject<THREE.Object3D>; rect?: ScreenRect }) {
  const size = useThree((s) => s.size);
  const st = useMemo(
    () => ({
      points: [] as THREE.Vector3[],
      dir: new THREE.Vector3(),
      fitDir: new THREE.Vector3(),
      dist: 0,
      home: null as null | { pos: THREE.Vector3; q: THREE.Quaternion },
      key: '',
      samples: 0,
      seen: 0,
      frame: 0,
      active: false,
    }),
    [],
  );
  useFrame((s) => {
    const cam = s.camera as THREE.PerspectiveCamera;
    const obj = subject.current;
    if (!isPortraitPhone(size) || !obj) {
      if (st.active) {
        st.active = false;
        if (st.home) {
          cam.position.copy(st.home.pos);
          cam.quaternion.copy(st.home.q);
          cam.updateMatrixWorld();
        }
        cam.updateProjectionMatrix();
      }
      return;
    }
    if (!st.active) {
      st.active = true;
      st.home = { pos: cam.position.clone(), q: cam.quaternion.clone() };
    }
    const key = `${size.width}x${size.height}`;
    if (key !== st.key) {
      st.key = key;
      st.points = [];
      st.samples = 0;
      st.seen = 0;
      st.frame = 0;
      st.dist = 0;
    }
    st.frame++;
    // first sample a few frames after the model has geometry (its own rig has posed it by
    // then), then a few more while it settles
    if (st.points.length === 0) {
      let has = false;
      obj.traverseVisible((o) => {
        if ((o as THREE.Mesh).isMesh) has = true;
      });
      st.seen = has ? st.seen + 1 : 0;
    }
    if ((st.points.length === 0 && st.seen >= 3) || (st.samples > 0 && st.samples < 6 && st.frame % 30 === 0)) {
      const before = st.points.length;
      samplePoints(obj, st.points);
      if (st.points.length > before) {
        st.samples++;
        st.dist = 0;
      }
    }
    if (!st.points.length) return;
    cam.getWorldDirection(st.dir);
    const aspect = size.width / Math.max(1, size.height);
    // the distance search only reruns when the view direction moved (orbit) or new samples came in
    if (!st.dist || st.dir.angleTo(st.fitDir) > 0.002) {
      st.dist = fitPointsToRect(cam, aspect, st.points, st.dir, rect);
      st.fitDir.copy(st.dir);
    } else {
      fitPointsToRect(cam, aspect, st.points, st.dir, rect, st.dist);
    }
  });
  return null;
}
