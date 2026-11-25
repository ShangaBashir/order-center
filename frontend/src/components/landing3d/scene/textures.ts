import * as THREE from 'three';

/** All textures are drawn on a canvas at runtime: no image files, no network. */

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

/** Brand plate for the container side: gold "ORDER CENTER" word mark on transparent. */
export function makeBrandTexture() {
  const W = 1024;
  const H = 256;
  const { c, ctx } = canvas(W, H);
  ctx.clearRect(0, 0, W, H);
  const gold = ctx.createLinearGradient(0, 40, 0, 220);
  gold.addColorStop(0, '#f3d98a');
  gold.addColorStop(0.5, '#d4af37');
  gold.addColorStop(1, '#9c7a1c');
  // logo mark: rounded square with an arrow / box glyph
  ctx.save();
  ctx.translate(70, 128);
  ctx.strokeStyle = gold;
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.moveTo(-48, -22);
  ctx.lineTo(0, -50);
  ctx.lineTo(48, -22);
  ctx.lineTo(48, 30);
  ctx.lineTo(0, 56);
  ctx.lineTo(-48, 30);
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-48, -22);
  ctx.lineTo(0, 4);
  ctx.lineTo(48, -22);
  ctx.moveTo(0, 4);
  ctx.lineTo(0, 56);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = gold;
  ctx.textBaseline = 'middle';
  ctx.font = '900 112px "Inter", "Helvetica Neue", Arial, sans-serif';
  ctx.fillText('ORDER CENTER', 150, 112);
  ctx.font = '600 34px "Inter", "Helvetica Neue", Arial, sans-serif';
  ctx.fillStyle = 'rgba(240,220,170,0.85)';
  ctx.fillText('S H I P P I N G   ·   L O G I S T I C S', 156, 196);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Small gold plate for the cab grille. */
export function makeBadgeTexture() {
  const { c, ctx } = canvas(256, 64);
  ctx.fillStyle = '#1a1a1d';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#d4af37';
  ctx.font = '900 29px "Inter", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ORDER CENTER', 128, 34);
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
