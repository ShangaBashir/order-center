/**
 * Isometric logistics-world assets. Each is built at its own origin (centred footprint),
 * metres, Y up, accepts normal group props plus `quality?: 'high' | 'low'`, and never throws
 * (an internal error boundary leaves an empty spot).
 *
 * Placement contract (world/layout.ts): placed unrotated.
 *   Airport      160 x 120   runway along local X (at z = -40); terminal on local -X, airside facing +X;
 *                            `planes` 0..3 parked 757s at the jet bridges (default 2)
 *   PlaneParked   47 x 38    757 freighter, nose +X (real /models/plane.glb when present)
 *   Seaport      140 x 100   water + ship on local -X (ship at x ~ -40), quay edge at x = -20, land to +70
 *   Customs       50 x 40    the road crosses the gate along local X; `label` = sign text
 *   CustomsSign   board      "CUSTOMS" / "گومرگ" / "الجمارك"
 *   Warehouse     80 x 60    cutaway (open to +Z, no roof); red dock doors on local -Z; logo on +X and -Z
 *   OfficeTower   30 x 30    ~56 m tall
 *   CityBlock    100 x 80    main street + delivery door on local +Z (street at z = +28), back lane at z = -30
 *   Trees                    `positions` [x, z][] (or [x, y, z][]), or `count` over `area`
 *   Hills                    default: a ring just outside a 420 x 320 map centred on the origin
 *   Truck                    drives a closed loop `path` (Vector3[]), `speed` m/s, `offset` 0..1
 */
export { Airport, AIRPORT_SIZE } from './Airport';
export { PlaneParked, PLANE_LENGTH } from './PlaneParked';
export { Seaport, SEAPORT_SIZE } from './Seaport';
export { Customs, CustomsSign, CUSTOMS_SIZE } from './Customs';
export { Warehouse, WAREHOUSE_SIZE } from './Warehouse';
export { OfficeTower, OFFICE_TOWER_SIZE } from './OfficeTower';
export { CityBlock, CITY_BLOCK_SIZE, STREET_Z } from './CityBlock';
export { Trees, Hills } from './Nature';
export type { TreesProps, HillsProps } from './Nature';
export { Truck, ProceduralTruck, TRUCK_LENGTH } from './Truck';
export type { TruckProps } from './Truck';
export { Label, SignPost, Logo } from './shared';
export type { Quality, AssetProps } from './shared';

/** Every asset here is implemented; layout draws a placeholder box only for a key set to false. */
export const assetsReady = {
  airport: true,
  plane: true,
  seaport: true,
  customs: true,
  warehouse: true,
  office: true,
  city: true,
  trees: true,
  hills: true,
  truck: true,
} as const;
