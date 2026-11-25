/**
 * Isometric logistics-world assets. Each is built at its own origin (centred footprint),
 * metres, Y up, accepts normal group props plus `quality?: 'high' | 'low'`, and never throws
 * (an internal error boundary leaves an empty spot).
 *
 *   Airport      160 x 120   runway along X at -Z, terminal at +Z
 *   PlaneParked   47 x 38    757 freighter, nose +X
 *   Seaport      140 x 100   land on +Z (deck y=0), water on -Z, quay edge at z=0
 *   Customs       50 x 40    traffic along X through 3 lanes; `label` = sign text
 *   CustomsSign   board      "CUSTOMS" / "گومرگ" / "الجمارك"
 *   Warehouse     80 x 60    cutaway, open to +Z; loading docks + logo on +X
 *   OfficeTower   30 x 30    ~56 m tall
 *   CityBlock    100 x 80    street along X at z=0
 *   Trees / Hills            instanced, scattered over `area` or at `positions`
 *   Truck                    drives along `path` (Vector3[]), `speed` m/s, `offset` 0..1
 */
export { Airport, AIRPORT_SIZE } from './Airport';
export { PlaneParked, PLANE_LENGTH } from './PlaneParked';
export { Seaport, SEAPORT_SIZE } from './Seaport';
export { Customs, CustomsSign, CUSTOMS_SIZE } from './Customs';
export { Warehouse, WAREHOUSE_SIZE } from './Warehouse';
export { OfficeTower, OFFICE_TOWER_SIZE } from './OfficeTower';
export { CityBlock, CITY_BLOCK_SIZE } from './CityBlock';
export { Trees, Hills } from './Nature';
export type { TreesProps, HillsProps } from './Nature';
export { Truck, ProceduralTruck, TRUCK_LENGTH } from './Truck';
export type { TruckProps } from './Truck';
export { Label, SignPost, Logo } from './shared';
export type { Quality, AssetProps } from './shared';
