import * as THREE from 'three';

/** Textures are drawn on a canvas at runtime; only the company logo comes from /logo.png. */

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2d canvas unavailable');
  return { c, ctx };
}

/** Soft round glow (used for lamp halos, headlight flares, bokeh). */
export function makeGlowTexture(inner = 'rgba(255,255,255,1)', mid = 'rgba(255,170,80,0.35)') {
  const { c, ctx } = canvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(0.18, mid);
  g.addColorStop(0.5, 'rgba(255,120,40,0.08)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Dark radial blob used as a cheap contact shadow under the truck. */
export function makeShadowTexture() {
  const { c, ctx } = canvas(64, 256);
  const g = ctx.createRadialGradient(32, 128, 4, 32, 128, 128);
  g.addColorStop(0, 'rgba(0,0,0,0.95)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.6)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 256);
  return new THREE.CanvasTexture(c);
}

/** Headlight pool on the road: warm white ellipse that fades out. */
export function makeBeamPoolTexture() {
  const { c, ctx } = canvas(128, 256);
  const g = ctx.createRadialGradient(64, 230, 6, 64, 150, 150);
  g.addColorStop(0, 'rgba(255,245,225,0.9)');
  g.addColorStop(0.35, 'rgba(255,225,180,0.35)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Wet asphalt: fine grain plus darker tyre tracks, tiled along the road. */
export function makeAsphaltTexture() {
  const S = 256;
  const { c, ctx } = canvas(S, S);
  ctx.fillStyle = '#2a2a2e';
  ctx.fillRect(0, 0, S, S);
  const img = ctx.getImageData(0, 0, S, S);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 38;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n + 2;
  }
  ctx.putImageData(img, 0, 0);
  // puddle-ish darker patches
  for (let i = 0; i < 18; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 10 + rnd() * 34;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(0,0,0,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * The company logo (public/logo.png: red Sorani wordmark in a light grey circle).
 * Round badge as-is: everything outside the circle is made transparent.
 */
export function makeLogoBadgeTexture(img: HTMLImageElement | ImageBitmap) {
  const S = 1024;
  const { c, ctx } = canvas(S, S);
  ctx.save();
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S * 0.475, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(img, 0, 0, S, S);
  ctx.restore();
  // thin gold ring around the badge
  ctx.strokeStyle = '#d4af37';
  ctx.lineWidth = S * 0.012;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S * 0.475 - S * 0.006, 0, Math.PI * 2);
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * Same logo for the red container: the grey circle becomes transparent and the red
 * wordmark is recoloured warm gold, inside a gold ring, so it reads on red paint.
 */
export function makeLogoGoldTexture(img: HTMLImageElement | ImageBitmap) {
  const S = 1024;
  const { c, ctx } = canvas(S, S);
  ctx.drawImage(img, 0, 0, S, S);
  const data = ctx.getImageData(0, 0, S, S);
  const d = data.data;
  const R = S * 0.475;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const inside = Math.hypot(x - S / 2, y - S / 2) < R - 4;
      // red ink is far from grey: r much larger than g
      const ink = inside ? Math.min(1, Math.max(0, (d[i] - d[i + 1] - 18) / 60)) * (d[i + 3] / 255) : 0;
      // vertical gold gradient
      const g = y / S;
      d[i] = 246 - g * 50;
      d[i + 1] = 214 - g * 60;
      d[i + 2] = 120 - g * 70;
      d[i + 3] = Math.round(ink * 255);
    }
  }
  ctx.putImageData(data, 0, 0);
  ctx.strokeStyle = '#d4af37';
  ctx.lineWidth = S * 0.014;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, R - S * 0.01, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = S * 0.004;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, R - S * 0.04, 0, Math.PI * 2);
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Horizontal anamorphic lens-flare streak (headlights). */
export function makeFlareStreakTexture() {
  const { c, ctx } = canvas(512, 64);
  const g = ctx.createLinearGradient(0, 0, 512, 0);
  g.addColorStop(0, 'rgba(120,160,255,0)');
  g.addColorStop(0.5, 'rgba(220,235,255,1)');
  g.addColorStop(1, 'rgba(120,160,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 28, 512, 8);
  ctx.globalAlpha = 0.35;
  ctx.fillRect(0, 22, 512, 20);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Vertical streak used to fake long wet-road reflections of lights. */
export function makeStreakTexture() {
  const { c, ctx } = canvas(64, 256);
  const gx = ctx.createLinearGradient(0, 0, 64, 0);
  gx.addColorStop(0, 'rgba(0,0,0,0)');
  gx.addColorStop(0.5, 'rgba(255,255,255,1)');
  gx.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gx;
  ctx.fillRect(0, 0, 64, 256);
  ctx.globalCompositeOperation = 'destination-in';
  const gy = ctx.createLinearGradient(0, 0, 0, 256);
  gy.addColorStop(0, 'rgba(0,0,0,0)');
  gy.addColorStop(0.35, 'rgba(0,0,0,0.9)');
  gy.addColorStop(0.6, 'rgba(0,0,0,0.5)');
  gy.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gy;
  ctx.fillRect(0, 0, 64, 256);
  // tint warm
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#ff9a40';
  ctx.fillRect(0, 0, 64, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
