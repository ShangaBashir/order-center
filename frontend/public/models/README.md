# 3D models

All files are binary glTF (`.glb`), Y up, units in metres, flat PBR colours (no textures).

## Decoder setup (required)

Every file uses `EXT_meshopt_compression` + `KHR_mesh_quantization` (both marked required).
No Draco.

- drei `useGLTF(url)`: meshopt is ON by default (`useGLTF(path, useDraco = true, useMeshopt = true)`),
  using the MeshoptDecoder bundled in three-stdlib, so no extra file or network request.
  Recommended call: `useGLTF('/models/truck.glb', false, true)` (Draco off, meshopt on).
  Same for `useGLTF.preload(...)`.
- Plain three.js:
  ```js
  import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
  import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  ```
- Lights use `KHR_materials_emissive_strength` (three reads it natively; set
  `toneMapping` / bloom as wanted). Metal parts look best with a scene `environment`
  (e.g. drei `<Environment preset="city" />`).
- `truck-low.glb` has no normals on purpose: GLTFLoader then renders it flat-shaded (low-poly look).

## Files

| File | Size | Contents |
| --- | --- | --- |
| `truck.glb` | 112 KB | red cab-over tractor + charcoal box trailer, hitched |
| `truck-low.glb` | 35 KB | same, simplified for phones (same node names) |
| `truck-tractor.glb` | 87 KB | tractor only |
| `trailer-box.glb` | 27 KB | trailer only |
| `plane.glb` | 288 KB | Boeing 757-200PF freighter, Order Center livery |
| `plane-low.glb` | 162 KB | same, simplified for phones (same node names) |

## Truck (`truck.glb`, `truck-low.glb`, `truck-tractor.glb`)

- Facing: the front of the truck points to **+X**. Right side of the truck = +Z, left side = -Z.
- Origin: on the ground (y = 0) under the centre of the tractor's rear tandem axles.
- Size: hitched 17.7 m long x 4.05 m high x 2.69 m wide (with mirrors); tractor 6.85 m, trailer 13.2 m.
- Nodes:
  - `truck` (root) > `tractor` > `tractor_body`, `wheel_tractor_front`, `wheel_tractor_rear1`, `wheel_tractor_rear2`
  - `truck` > `trailer` > `trailer_body`, `wheel_trailer_1_L`, `wheel_trailer_1_R`, `wheel_trailer_2_L`, `wheel_trailer_2_R`, `trailer_side_L`, `trailer_side_R`
  - (`truck-tractor.glb` root is `truck_tractor` > `tractor` ...)
- Wheels: each `wheel_*` node's origin is the wheel centre; spin with `wheel.rotation.z -= speed * dt / radius`
  (axle = local Z). Tractor wheels are whole axles (left+right in one mesh); radius ≈ 0.52 m.
- Materials: `paint_body` #711612, `paint_gold_stripe` #d4af37, `chrome`, `glass` (dark, reflective),
  `light_head` (emissive warm white), `light_marker_amber` (emissive amber), `light_tail_red`,
  `tire_rubber`, `wheel_rim`, `chassis`, `trim_black`, `trailer_body` (charcoal #2a2a2e), `logo_decal`.
- Logo: `trailer_side_L` / `trailer_side_R` are flat 10.5 m x 2.0 m planes (UV 0..1) 1 cm outside the
  trailer walls. Their material `logo_decal` is charcoal like the trailer, so they are invisible until
  you set a texture: `mesh.material = mesh.material.clone(); mesh.material.map = logoTex; mesh.material.color.set('#fff')`
  (use `tex.colorSpace = THREE.SRGBColorSpace`). Text reads correctly on both sides (from the front of the
  truck towards the back on the left side, from back to front on the right side). Aspect ratio 5.26 : 1.

## Trailer (`trailer-box.glb`)

- Root `trailer_box` > `trailer` (same child names as above).
- Origin: ground under the centre of its two axles. Front points to +X; front face at x = +10.15 m,
  kingpin at about x = +9.25 m.

## Plane (`plane.glb`, `plane-low.glb`)

- Facing: nose points to **+X**. Right wing = +Z, left wing = -Z. Y up.
- Origin: approximate centre of gravity (fuselage centreline, between wing centre and main gear).
  With gear down the tyres touch the ground at **y = -4.15 m**.
- Size: 47.3 m long, 37.8 m span, 13.5 m high (gear down).
- Nodes (root `plane`): `fuselage`, `wings`, `tail_fin`, `tail_stabilizer`,
  `engine_L`, `engine_R`, `engine_L_fan`, `engine_R_fan`,
  `gear_nose`, `gear_main_L`, `gear_main_R`, `tail_logo_L`, `tail_logo_R`.
- Gear: each `gear_*` node's origin is the top of its strut, so retract by rotating it
  (e.g. `gear_nose.rotation.z`, `gear_main_*.rotation.x`) and/or scaling/hiding it.
- Fans: `engine_*_fan` origin is the fan centre; spin around local X.
- Livery: white fuselage `paint_white`, deep red belly + tail `paint_red` #711612, thin gold cheatline
  `paint_gold` #d4af37 (0.22 m), grey wings `wing_grey`.
- Logo: `tail_logo_L` / `tail_logo_R` are 2.9 m x 2.1 m panels (UV 0..1, 4:3) conformed to the fin
  surface, 3 cm outside it. Material `logo_decal` is the same red as the fin, so they are invisible until a
  texture is set (same code as the trailer).
