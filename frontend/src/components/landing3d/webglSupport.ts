// One WebGL support check for the whole page. The answer is cached module-wide and the test
// context is released at once (WEBGL_lose_context): Chrome keeps only ~16 live contexts and drops
// the oldest one (possibly the hero) when more are created, so probes must never pile up.
let cached: boolean | null = null;

export function hasWebGL(): boolean {
  if (cached !== null) return cached;
  if (typeof document === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | null;
    cached = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    cached = false;
  }
  return cached;
}
