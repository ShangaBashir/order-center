/**
 * Scroll story shared by the scene parts. One hero per page, so a single mutable
 * object is enough; the StoryDriver (NightRoadScene) writes it every frame and the
 * truck, road, lamps, crane and camera read it inside their own useFrame.
 *
 *   0.00-0.15  cinematic front three-quarter view, driving at night
 *   0.15-0.65  full 360-degree orbit around the driving truck
 *   0.65-0.85  truck pulls in under a gantry crane, camera rises, crane lifts the container
 *   0.85-1.00  container flies up and away, camera follows, fade to the page navy
 */
export const story = {
  /** damped progress 0..1 */
  p: 0,
  /** raw target progress 0..1 (from the page) */
  target: 0,
  /** 0..1 multiplier for the road speed (truck stops under the crane) */
  speedK: 1,
};

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** 0..1 position of p inside [a, b] */
export const seg = (p: number, a: number, b: number) => clamp01((p - a) / (b - a));
export const smooth = (x: number) => x * x * (3 - 2 * x);
export const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
export const easeIn = (x: number) => x * x * x;
export const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);

export const ORBIT_START = 0.15;
export const ORBIT_END = 0.65;
export const LIFT_START = 0.65;
export const LIFT_END = 0.85;

/** Truck speed factor for a progress value: full speed, then stops under the crane. */
export function speedFor(p: number) {
  return 1 - smooth(seg(p, 0.6, 0.72));
}

/**
 * Container state for a progress value.
 * hook: spreader height above the container top (lowering then attached),
 * lift: metres the container is raised, fly: 0..1 for the final flight.
 */
export function liftFor(p: number) {
  const u = seg(p, LIFT_START, LIFT_END);
  // crane comes in (0-0.3), spreader lowers (0.3-0.5), lifts (0.5-1)
  const craneIn = easeOut(seg(u, 0, 0.32));
  const lower = smooth(seg(u, 0.25, 0.5));
  const raise = easeInOut(seg(u, 0.5, 1));
  const fly = seg(p, LIFT_END, 1);
  const flyE = easeIn(fly);
  return {
    craneIn,
    /** spreader gap above the container roof while lowering (0 when attached) */
    gap: (1 - lower) * 9,
    lift: raise * 7 + flyE * 90,
    /** forward drift during the flight (toward the next section) */
    forward: flyE * 30,
    fly,
    raise,
  };
}

/** Opacity of the navy fade at the end. */
export function fadeFor(p: number) {
  return smooth(seg(p, 0.9, 1));
}
