/**
 * Section 3D objects. Each is a default export that renders its own transparent
 * <Canvas> filling its (position: relative) parent. Import them lazily so three.js
 * stays out of the main bundle, e.g.
 *
 *   const CargoPlane3D = lazy(() => import('@/components/landing3d/objects/CargoPlane3D'));
 *   // or: lazy(objects.CargoPlane3D)
 *
 * Props: { progressRef?, progress?, className?, quality? } — progress 0..1 is the
 * section's scroll progress.
 */
export type { ObjectProps } from './shared';

export const loadCargoPlane3D = () => import('./CargoPlane3D');
export const loadContainerShip3D = () => import('./ContainerShip3D');
export const loadParcelStorm3D = () => import('./ParcelStorm3D');
export const loadRouteGlobe3D = () => import('./RouteGlobe3D');

/** Loader map, ready for React.lazy: lazy(objects.CargoPlane3D). */
export const objects = {
  CargoPlane3D: loadCargoPlane3D,
  ContainerShip3D: loadContainerShip3D,
  ParcelStorm3D: loadParcelStorm3D,
  RouteGlobe3D: loadRouteGlobe3D,
} as const;
