/**
 * Logistics world layout. Units: meters, Y up, ground at y = 0.
 * The map is about 420 x 320 (x -210..210, z -160..160).
 *
 * Placement contract with world/assets (every asset is built at its own origin, sits on y = 0,
 * and is wrapped here in a positioned group, unrotated):
 *  - Airport 160x120 at (130,-70): runway along local X, landside on local -X (road at x = 44)
 *  - Seaport 140x100 at (-130,70): water on local -X (world x < -150), ship at local x < -25
 *  - Customs 50x40 at (0,0): the road crosses the gate along local X
 *  - Warehouse 80x60 at (60,90): dock door on local -Z (road at z = 50)
 *  - CityBlock 100x80 at (-70,-100): street / delivery door on local +Z (road at z = -52)
 *  - OfficeTower 30x30 at (22,-80) (north of customs, a backdrop for the customs and air shots)
 */

export type ZoneId = 'air' | 'sea' | 'customs' | 'warehouse' | 'delivery';
export type V3 = [number, number, number];
export type V2 = [number, number]; // (x, z)

export const MAP = { width: 420, depth: 320 };

export const ZONES: Record<ZoneId, { center: V3; size: V2 }> = {
  air: { center: [130, 0, -70], size: [160, 120] },
  sea: { center: [-130, 0, 70], size: [140, 100] },
  customs: { center: [0, 0, 0], size: [50, 40] },
  warehouse: { center: [60, 0, 90], size: [80, 60] },
  delivery: { center: [-70, 0, -100], size: [100, 80] },
};

/** Scroll order of the camera tour. */
export const ZONE_ORDER: ZoneId[] = ['air', 'customs', 'warehouse', 'sea', 'delivery'];

export const PLACEMENTS = {
  airport: [130, 0, -70] as V3,
  plane: [95, 0, -40] as V3,
  seaport: [-130, 0, 70] as V3,
  customs: [0, 0, 0] as V3,
  warehouse: [60, 0, 90] as V3,
  office: [22, 0, -80] as V3,
  city: [-70, 0, -100] as V3,
};

/** Footprints, used for placeholder boxes and to keep trees off buildings. */
export const FOOTPRINTS: Record<keyof typeof PLACEMENTS, { size: V2; height: number }> = {
  airport: { size: [160, 120], height: 2 },
  plane: { size: [36, 34], height: 10 },
  seaport: { size: [140, 100], height: 3 },
  customs: { size: [50, 40], height: 8 },
  warehouse: { size: [80, 60], height: 12 },
  office: { size: [30, 30], height: 60 },
  city: { size: [100, 80], height: 14 },
};

/** Water: the sea to the south-west. Polygon in (x, z), drawn just under y = 0. */
export const WATER: V2[] = [
  [-150, -175],
  [-150, 40],
  [-150, 118],
  [-40, 118],
  [-30, 135],
  [-30, 190],
  [-280, 190],
  [-280, -175],
];

export const ROAD_WIDTH = 8;

/** Road centre lines (x, z). Corners are rounded when built. */
export const ROADS: { id: string; pts: V2[] }[] = [
  // west avenue: city -> seaport side -> south avenue
  {
    id: 'west',
    pts: [
      [-45, -52],
      [-45, 50],
    ],
  },
  // south avenue to the warehouse
  {
    id: 'south',
    pts: [
      [-45, 50],
      [105, 50],
    ],
  },
  // main east-west through the customs gate, then up along the airport
  {
    id: 'main',
    pts: [
      [-45, 0],
      [44, 0],
      [44, -125],
    ],
  },
  // city street
  {
    id: 'city',
    pts: [
      [-122, -52],
      [-45, -52],
    ],
  },
  // spurs into zones
  {
    id: 'sea-spur',
    pts: [
      [-45, 40],
      [-66, 40],
    ],
  },
  {
    id: 'wh-spur',
    pts: [
      [60, 50],
      [60, 60],
    ],
  },
  {
    id: 'air-spur',
    pts: [
      [44, -40],
      [56, -40],
    ],
  },
  {
    id: 'ware-link',
    pts: [
      [44, 0],
      [44, 50],
    ],
  },
];

/** Truck loops (centre lines, built into right-hand lane loops). */
export const TRUCK_ROUTES: { pts: V2[]; speed: number; offset: number }[] = [
  {
    pts: [
      [52, -40],
      [44, -40],
      [44, 0],
      [-45, 0],
      [-45, 40],
      [-64, 40],
    ],
    speed: 9,
    offset: 0,
  }, // air -> customs -> sea
  {
    pts: [
      [44, -110],
      [44, 0],
      [44, 50],
      [60, 50],
      [60, 58],
    ],
    speed: 8,
    offset: 0.35,
  }, // air -> warehouse
  {
    pts: [
      [60, 58],
      [60, 50],
      [-45, 50],
      [-45, -52],
      [-110, -52],
    ],
    speed: 10,
    offset: 0.2,
  }, // warehouse -> city
  {
    pts: [
      [-64, 40],
      [-45, 40],
      [-45, 50],
      [100, 50],
    ],
    speed: 8.5,
    offset: 0.6,
  }, // sea -> warehouse
  {
    pts: [
      [-40, 0],
      [44, 0],
      [44, -100],
    ],
    speed: 9.5,
    offset: 0.8,
  }, // customs <-> airport
  {
    pts: [
      [-115, -52],
      [-45, -52],
      [-45, 0],
      [30, 0],
    ],
    speed: 7.5,
    offset: 0.5,
  }, // city -> customs
];

/** Camera framing per zone: where the camera looks, and from which direction/distance. */
export const CAMERA_SHOTS: Record<ZoneId, { target: V3; yaw: number; pitch: number; dist: number; distPortrait: number; yawPortrait?: number }> = {
  air: {
    target: [122, 0, -66],
    yaw: 0.55,
    pitch: 0.62,
    dist: 330,
    distPortrait: 520,
    // phones: look along the runway so the long airport fits the tall screen
    yawPortrait: 1.0,
  },
  customs: {
    target: [8, 0, -12],
    yaw: 0.7,
    pitch: 0.6,
    dist: 215,
    distPortrait: 340,
  },
  warehouse: {
    target: [58, 0, 88],
    yaw: 0.62,
    pitch: 0.66,
    dist: 175,
    distPortrait: 300,
  },
  sea: {
    target: [-128, 0, 70],
    yaw: 0.5,
    pitch: 0.6,
    dist: 290,
    distPortrait: 440,
    yawPortrait: 0.15,
  },
  delivery: {
    target: [-70, 0, -96],
    yaw: -0.3,
    pitch: 0.62,
    dist: 200,
    distPortrait: 340,
  },
};

/** Overview shot (whole map), used before the first zone is reached. */
export const OVERVIEW = {
  target: [0, 0, 0] as V3,
  yaw: 0.62,
  pitch: 0.7,
  dist: 520,
  distPortrait: 820,
};

export type HotspotDef = { id: string; zone: ZoneId; pos: V3; label: string };

/** Hotspot anchors. `label` is a short default; pages may translate via the id. */
export const HOTSPOTS: HotspotDef[] = [
  { id: 'air-runway', zone: 'air', pos: [150, 2, -110], label: 'Air freight' },
  { id: 'air-plane', zone: 'air', pos: [95, 12, -40], label: 'Cargo loading' },
  {
    id: 'air-terminal',
    zone: 'air',
    pos: [70, 10, -70],
    label: 'Cargo terminal',
  },
  {
    id: 'customs-gate',
    zone: 'customs',
    pos: [0, 10, 0],
    label: 'Customs clearance',
  },
  {
    id: 'customs-office',
    zone: 'customs',
    pos: [22, 40, -80],
    label: 'Head office',
  },
  {
    id: 'warehouse-conveyor',
    zone: 'warehouse',
    pos: [60, 6, 90],
    label: 'Sorting conveyor',
  },
  {
    id: 'warehouse-shelves',
    zone: 'warehouse',
    pos: [82, 8, 105],
    label: 'Storage',
  },
  {
    id: 'warehouse-dock',
    zone: 'warehouse',
    pos: [60, 5, 62],
    label: 'Loading dock',
  },
  {
    id: 'sea-cranes',
    zone: 'sea',
    pos: [-150, 20, 60],
    label: 'Container cranes',
  },
  { id: 'sea-ship', zone: 'sea', pos: [-175, 12, 80], label: 'Sea freight' },
  {
    id: 'delivery-door',
    zone: 'delivery',
    pos: [-70, 4, -62],
    label: 'Door delivery',
  },
  {
    id: 'delivery-city',
    zone: 'delivery',
    pos: [-90, 14, -110],
    label: 'City network',
  },
];

/** Drone flights (high quality only): warehouse <-> city. */
export const DRONE_ROUTES: {
  from: V3;
  to: V3;
  height: number;
  speed: number;
  offset: number;
}[] = [
  {
    from: [62, 14, 92],
    to: [-72, 10, -66],
    height: 38,
    speed: 0.06,
    offset: 0,
  },
  {
    from: [70, 14, 100],
    to: [-90, 10, -80],
    height: 46,
    speed: 0.05,
    offset: 0.5,
  },
];

/** Deterministic pseudo-random. */
export function rand(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function inRect(x: number, z: number, c: V3, size: V2, pad: number) {
  return Math.abs(x - c[0]) < size[0] / 2 + pad && Math.abs(z - c[2]) < size[1] / 2 + pad;
}

export function inWater(x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = WATER.length - 1; i < WATER.length; j = i++) {
    const [xi, zi] = WATER[i];
    const [xj, zj] = WATER[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function nearRoad(x: number, z: number, pad: number) {
  for (const r of ROADS) {
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [ax, az] = r.pts[i];
      const [bx, bz] = r.pts[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      const px = ax + dx * t - x;
      const pz = az + dz * t - z;
      if (px * px + pz * pz < (ROAD_WIDTH / 2 + pad) ** 2) return true;
    }
  }
  return false;
}

export function isFree(x: number, z: number, pad = 4): boolean {
  if (inWater(x, z)) return false;
  if (nearRoad(x, z, pad)) return false;
  for (const k of Object.keys(PLACEMENTS) as (keyof typeof PLACEMENTS)[]) {
    if (k === 'plane') continue;
    if (inRect(x, z, PLACEMENTS[k], FOOTPRINTS[k].size, pad)) return false;
  }
  return true;
}

/** Tree positions (x, z): small clusters in the gaps between zones and along the edges (Emons look). */
export function treePositions(count: number, seed = 7): V2[] {
  const r = rand(seed);
  const out: V2[] = [];
  const clusters: V2[] = [];
  let guard = 0;
  const nClusters = Math.max(6, Math.round(count / 9));
  while (clusters.length < nClusters && guard++ < 4000) {
    const x = -200 + r() * 400;
    const z = -150 + r() * 300;
    if (!isFree(x, z, 10)) continue;
    if (Math.abs(x) < 34 && Math.abs(z) < 28) continue;
    if (clusters.some(([cx, cz]) => (cx - x) ** 2 + (cz - z) ** 2 < 30 * 30)) continue;
    clusters.push([x, z]);
  }
  guard = 0;
  while (out.length < count && guard++ < count * 60) {
    const [cx, cz] = clusters[Math.floor(r() * clusters.length)];
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 16;
    const x = cx + Math.cos(a) * d;
    const z = cz + Math.sin(a) * d;
    if (!isFree(x, z, 4)) continue;
    if (out.some(([ox, oz]) => (ox - x) ** 2 + (oz - z) ** 2 < 16)) continue;
    out.push([x, z]);
  }
  return out;
}
