import { Suspense, useMemo, type ReactNode } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { prepModel, SafeBoundary, useModelAvailable, type Quality } from './shared';

export const MODEL_URLS = {
  truck: { high: '/models/truck.glb', low: '/models/truck-low.glb' },
  plane: { high: '/models/plane.glb', low: '/models/plane-low.glb' },
} as const;

function Gltf({ url, onReady }: { url: string; onReady?: (o: THREE.Object3D) => void }) {
  const gltf = useGLTF(url, false, true);
  const obj = useMemo(() => {
    const o = prepModel(gltf.scene);
    onReady?.(o);
    return o;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gltf.scene]);
  return <primitive object={obj} />;
}

/**
 * Real model when the .glb exists (HEAD-checked first, so a missing file never
 * produces a console error), otherwise the procedural fallback.
 * Low quality tries the -low model and falls back to the procedural one.
 */
export function ModelOr({ kind, quality = 'high', fallback, onReady }: { kind: keyof typeof MODEL_URLS; quality?: Quality; length?: number; fallback: ReactNode; onReady?: (o: THREE.Object3D) => void }) {
  const url = MODEL_URLS[kind][quality];
  const ok = useModelAvailable(url);
  if (!ok) return <>{fallback}</>;
  return (
    <SafeBoundary fallback={fallback}>
      <Suspense fallback={fallback}>
        <Gltf url={url} onReady={onReady} />
      </Suspense>
    </SafeBoundary>
  );
}
