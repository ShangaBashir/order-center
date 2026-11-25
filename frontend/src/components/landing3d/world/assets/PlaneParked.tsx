import { B, C, Cyl, Logo, mat, safe, type AssetProps, type Quality } from './shared';
import { ModelOr } from './models';

/** Boeing 757-200F proportions: 47 m long, 38 m span, ~13.6 m tall. Nose = +X. */
export const PLANE_LENGTH = 47;

function ProceduralPlane({ q }: { q: Quality }) {
  const white = mat(C.white, { rough: 0.45, metal: 0.1 });
  const red = mat(C.red, { rough: 0.5 });
  const grey = mat(C.grey, { rough: 0.6, metal: 0.3 });
  const dark = mat(C.black, { rough: 0.4 });
  const fy = 4.4; // fuselage centre height
  const R = 1.9;
  const seg = q === 'high' ? 24 : 12;
  return (
    <group>
      {/* fuselage */}
      <Cyl p={[0, fy, 0]} r={R} h={36} m={white} rot={[0, 0, Math.PI / 2]} seg={seg} />
      {/* nose */}
      <mesh position={[18, fy, 0]} scale={[5, R, R]} material={white} castShadow>
        <sphereGeometry args={[1, seg, seg / 2, 0, Math.PI * 2, 0, Math.PI]} />
      </mesh>
      {/* tail cone */}
      <mesh position={[-21.5, fy + 0.7, 0]} rotation={[0, 0, Math.PI / 2 + 0.08]} material={white} castShadow>
        <cylinderGeometry args={[R, 0.35, 7.2, seg]} />
      </mesh>
      {/* cockpit windows */}
      <mesh position={[20.3, fy + 0.85, 0]} rotation={[0, 0, -0.55]} material={dark}>
        <boxGeometry args={[1.3, 0.35, 2.2]} />
      </mesh>
      {/* red belly + gold pinstripe cheatline */}
      <mesh position={[0, fy, 0]} rotation={[0, 0, Math.PI / 2]} material={red}>
        <cylinderGeometry args={[R + 0.02, R + 0.02, 35.9, seg, 1, true, Math.PI + 0.45, Math.PI - 0.9]} />
      </mesh>
      <B p={[-1, fy - 0.05, R + 0.035]} s={[37, 0.12, 0.02]} m={mat(C.gold, { rough: 0.35, metal: 0.6 })} />
      <B p={[-1, fy - 0.05, -R - 0.035]} s={[37, 0.12, 0.02]} m={mat(C.gold, { rough: 0.35, metal: 0.6 })} />
      {/* main deck cargo door outline */}
      <B p={[13, fy + 0.6, -R - 0.03]} s={[3.4, 2.2, 0.03]} m={grey} cast={false} />
      {/* wings (swept) */}
      {[1, -1].map((s) => (
        <group key={s} position={[1.5, fy - 1.1, s * R * 0.7]} rotation={[0, s * 0.42, 0]}>
          <B p={[-1.8, 0, s * 9]} s={[4.2, 0.35, 18]} m={white} r={0.15} q={q} />
          <B p={[-3.8, 0.02, s * 8]} s={[0.6, 0.3, 14]} m={grey} />
          {/* winglet-less tip light */}
          <B p={[-1.5, 0.1, s * 18]} s={[1.5, 0.3, 0.2]} m={mat(s > 0 ? '#2fbf71' : '#d33', { emissive: s > 0 ? '#2fbf71' : '#d33', ei: 1 })} />
          {/* engine on pylon */}
          <group position={[1.6, -1.3, s * 6]}>
            <B p={[-0.6, 0.85, 0]} s={[2.8, 1, 0.35]} m={white} />
            <Cyl p={[0, 0, 0]} r={1.15} h={4.6} m={white} rot={[0, 0, Math.PI / 2]} seg={seg} rTop={1.0} />
            <Cyl p={[2.32, 0, 0]} r={1.0} h={0.06} m={dark} rot={[0, 0, Math.PI / 2]} seg={seg} />
            <Cyl p={[1.6, 0, 0]} r={1.2} h={0.6} m={red} rot={[0, 0, Math.PI / 2]} seg={seg} />
          </group>
        </group>
      ))}
      {/* fin */}
      <mesh position={[-20, fy + 5.2, 0]} rotation={[0, 0, 0.62]} material={red} castShadow>
        <boxGeometry args={[4.2, 8.4, 0.4]} />
      </mesh>
      <B p={[-18.2, fy + 2.2, 0]} s={[6, 1.6, 0.42]} m={red} />
      {/* logo on both sides of the fin (rotated, never mirrored) */}
      <Logo size={3.2} position={[-21.2, fy + 5.2, 0.23]} />
      <Logo size={3.2} position={[-21.2, fy + 5.2, -0.23]} rotation={[0, Math.PI, 0]} />
      {/* tailplanes */}
      {[1, -1].map((s) => (
        <B key={s} p={[-21.5, fy + 1.1, s * 3.6]} s={[2.8, 0.25, 6.4]} rot={[0, s * 0.35, 0]} m={white} r={0.1} q={q} />
      ))}
      {/* landing gear */}
      <Cyl p={[15.5, 1.3, 0]} r={0.15} h={2.6} m={grey} seg={8} />
      <Cyl p={[15.5, 0.45, 0]} r={0.45} h={0.6} m={dark} rot={[Math.PI / 2, 0, 0]} seg={12} />
      {[1, -1].map((s) => (
        <group key={s} position={[-1.5, 0, s * 2.6]}>
          <Cyl p={[0, 1.4, 0]} r={0.2} h={2.4} m={grey} seg={8} />
          <Cyl p={[0.6, 0.55, 0]} r={0.55} h={0.9} m={dark} rot={[Math.PI / 2, 0, 0]} seg={12} />
          <Cyl p={[-0.6, 0.55, 0]} r={0.55} h={0.9} m={dark} rot={[Math.PI / 2, 0, 0]} seg={12} />
        </group>
      ))}
      {/* windows row is absent on a freighter: just a thin door line near nose */}
      <B p={[16.5, fy + 0.3, R + 0.02]} s={[1, 1.8, 0.02]} m={grey} cast={false} />
    </group>
  );
}

function PlaneParkedInner({ quality = 'high', ...props }: AssetProps) {
  return (
    <group {...props}>
      <ModelOr kind="plane" quality={quality} fallback={<ProceduralPlane q={quality} />} />
    </group>
  );
}

/** A parked 757 freighter in the company livery (real model when available). 47 x 38 m, nose +X. */
export const PlaneParked = safe(PlaneParkedInner, 'PlaneParked');
export { ProceduralPlane };
