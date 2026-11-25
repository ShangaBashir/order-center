import * as THREE from 'three';

/**
 * Procedural textures for the flight journey. Everything is drawn on canvases at
 * runtime; the only file used is the company logo (/logo.png).
 */

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function glowTexture(inner = 'rgba(255,255,255,1)', mid = 'rgba(255,255,255,0.25)') {
  const c = canvas(128, 128);
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, inner);
  gr.addColorStop(0.18, inner);
  gr.addColorStop(0.35, mid);
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Soft puffy sprite for drei <Clouds> (passed as a data URL so nothing is downloaded). */
export function cloudSpriteDataUrl() {
  const c = canvas(256, 256);
  const g = c.getContext('2d')!;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 26; i++) {
    const x = 128 + (rnd() - 0.5) * 120;
    const y = 128 + (rnd() - 0.5) * 90;
    const r = 30 + rnd() * 60;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(255,255,255,0.32)');
    gr.addColorStop(0.6, 'rgba(255,255,255,0.12)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  // soften the square edges
  g.globalCompositeOperation = 'destination-in';
  const m = g.createRadialGradient(128, 128, 40, 128, 128, 128);
  m.addColorStop(0, 'rgba(0,0,0,1)');
  m.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = m;
  g.fillRect(0, 0, 256, 256);
  return c.toDataURL('image/png');
}

/** Long soft gradient for contrails / streaks: opaque at u=0, transparent at u=1. */
export function trailTexture() {
  const c = canvas(256, 32);
  const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 256, 0);
  gr.addColorStop(0, 'rgba(255,255,255,0)');
  gr.addColorStop(0.03, 'rgba(255,255,255,0.9)');
  gr.addColorStop(0.4, 'rgba(255,255,255,0.45)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 256, 32);
  const v = g.createLinearGradient(0, 0, 0, 32);
  v.addColorStop(0, 'rgba(0,0,0,1)');
  v.addColorStop(0.5, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(0,0,0,1)');
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = v;
  g.fillRect(0, 0, 256, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function smokeTexture() {
  const c = canvas(128, 128);
  const g = c.getContext('2d')!;
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 14; i++) {
    const x = 64 + (rnd() - 0.5) * 50;
    const y = 64 + (rnd() - 0.5) * 50;
    const r = 18 + rnd() * 30;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(235,235,240,0.35)');
    gr.addColorStop(1, 'rgba(235,235,240,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Runway asphalt with threshold piano keys, centre line and touchdown marks. U across, V along. */
export function runwayTexture() {
  const c = canvas(256, 2048);
  const g = c.getContext('2d')!;
  g.fillStyle = '#2a2b2e';
  g.fillRect(0, 0, 256, 2048);
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 9000; i++) {
    const v = 30 + rnd() * 30;
    g.fillStyle = `rgba(${v},${v},${v + 4},0.35)`;
    g.fillRect(rnd() * 256, rnd() * 2048, 2, 2);
  }
  // tyre marks near both ends
  g.fillStyle = 'rgba(10,10,12,0.45)';
  g.fillRect(70, 1720, 40, 200);
  g.fillRect(146, 1720, 40, 200);
  g.fillStyle = '#d8d8d2';
  // edge lines
  g.fillRect(6, 0, 4, 2048);
  g.fillRect(246, 0, 4, 2048);
  // centre dashes
  for (let y = 0; y < 1900; y += 60) g.fillRect(126, y, 4, 34);
  // threshold piano keys (bottom = threshold)
  for (let i = 0; i < 12; i++) {
    const x = 20 + i * 19 + (i >= 6 ? 6 : 0);
    g.fillRect(x, 1960, 10, 80);
  }
  // touchdown zone bars
  for (let k = 0; k < 3; k++) {
    g.fillRect(60, 1800 - k * 90, 22, 34);
    g.fillRect(174, 1800 - k * 90, 22, 34);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** A building facade with lit windows (warm at dusk / night). */
export function windowsTexture(lit = 0.55, seedIn = 5) {
  const c = canvas(256, 128);
  const g = c.getContext('2d')!;
  g.fillStyle = '#1b1d24';
  g.fillRect(0, 0, 256, 128);
  let seed = seedIn;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let y = 10; y < 118; y += 18) {
    for (let x = 6; x < 250; x += 14) {
      const on = rnd() < lit;
      g.fillStyle = on ? (rnd() < 0.3 ? '#ffe3a8' : '#ffbf66') : '#272a33';
      g.fillRect(x, y, 9, 10);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Text label sprite texture (supports RTL scripts). */
export function labelTexture(text: string, color = '#f0d27a') {
  const c = canvas(1024, 160);
  const g = c.getContext('2d')!;
  const rtl = /[֐-ࣿ]/.test(text);
  g.direction = rtl ? 'rtl' : 'ltr';
  g.font = '600 84px "Noto Sans Arabic", "Segoe UI", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = 'rgba(0,0,0,0.85)';
  g.shadowBlur = 18;
  g.fillStyle = color;
  g.fillText(text, 512, 84);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export type LogoTextures = {
  /** Original logo (grey circle + red wordmark) as drawn in /logo.png. */
  original: THREE.CanvasTexture;
  /** Wordmark only, recoloured gold, transparent background, cropped. */
  gold: THREE.CanvasTexture;
  /** Wordmark only, recoloured white, transparent background, cropped. */
  white: THREE.CanvasTexture;
  /** Gold wordmark on a 4:3 canvas (the 757 model's tail_logo panels). */
  tail: THREE.CanvasTexture;
  /** White wordmark on charcoal, 5.26:1 (the truck model's trailer_side panels). */
  trailer: THREE.CanvasTexture;
  /** Same, mirrored in U, for the panel whose UVs run the other way. */
  trailerMirrored: THREE.CanvasTexture;
  /** width / height of the cropped wordmark. */
  aspect: { value: number };
  dispose: () => void;
};

/**
 * Loads /logo.png once and fills the canvases when it arrives (textures exist at
 * once, so nothing suspends). The wordmark is never mirrored: callers put it on
 * front-facing planes only.
 */
export function makeLogoTextures(src = '/logo.png'): LogoTextures {
  const W = 512;
  const orig = canvas(W, W);
  const goldC = canvas(W, 320);
  const whiteC = canvas(W, 320);
  const tailC = canvas(512, 384);
  const trailerC = canvas(1052, 200);
  {
    const g = trailerC.getContext('2d')!;
    g.fillStyle = '#2a2a2e';
    g.fillRect(0, 0, 1052, 200);
  }
  const tail = new THREE.CanvasTexture(tailC);
  const trailer = new THREE.CanvasTexture(trailerC);
  // the truck model's trailer panels have U running back-to-front on one side: that
  // side gets a horizontally mirrored copy so the wordmark always reads correctly
  const trailerM = new THREE.CanvasTexture(trailerC);
  trailerM.wrapS = THREE.RepeatWrapping;
  trailerM.repeat.x = -1;
  trailerM.offset.x = 1;
  const original = new THREE.CanvasTexture(orig);
  const gold = new THREE.CanvasTexture(goldC);
  const white = new THREE.CanvasTexture(whiteC);
  for (const t of [original, gold, white, tail, trailer, trailerM]) {
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
  }
  const aspect = { value: 1.45 };
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    const og = orig.getContext('2d')!;
    og.clearRect(0, 0, W, W);
    og.drawImage(img, 0, 0, W, W);
    original.needsUpdate = true;
    // recolour: keep only the red ink
    const src2 = canvas(W, W);
    const sg = src2.getContext('2d', { willReadFrequently: true })!;
    sg.drawImage(img, 0, 0, W, W);
    const data = sg.getImageData(0, 0, W, W);
    const d = data.data;
    let minX = W,
      minY = W,
      maxX = 0,
      maxY = 0;
    const mask = new Float32Array(W * W);
    for (let i = 0; i < W * W; i++) {
      const r = d[i * 4],
        gg = d[i * 4 + 1],
        b = d[i * 4 + 2],
        a = d[i * 4 + 3] / 255;
      const red = r - (gg + b) / 2;
      const m = Math.max(0, Math.min(1, (red - 25) / 60)) * a;
      mask[i] = m;
      if (m > 0.3) {
        const x = i % W,
          y = (i / W) | 0;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (maxX <= minX) return;
    const pad = 6;
    minX = Math.max(0, minX - pad);
    minY = Math.max(0, minY - pad);
    maxX = Math.min(W - 1, maxX + pad);
    maxY = Math.min(W - 1, maxY + pad);
    const cw = maxX - minX + 1;
    const ch = maxY - minY + 1;
    aspect.value = cw / ch;
    const paint = (target: HTMLCanvasElement, rgb: [number, number, number], bg?: string, fill = 1) => {
      const tmp = canvas(cw, ch);
      const tg = tmp.getContext('2d')!;
      const out = tg.createImageData(cw, ch);
      for (let y = 0; y < ch; y++)
        for (let x = 0; x < cw; x++) {
          const m = mask[(y + minY) * W + (x + minX)];
          const o = (y * cw + x) * 4;
          out.data[o] = rgb[0];
          out.data[o + 1] = rgb[1];
          out.data[o + 2] = rgb[2];
          out.data[o + 3] = Math.round(m * 255);
        }
      tg.putImageData(out, 0, 0);
      const g2 = target.getContext('2d')!;
      g2.clearRect(0, 0, target.width, target.height);
      if (bg) {
        g2.fillStyle = bg;
        g2.fillRect(0, 0, target.width, target.height);
        g2.fillStyle = '#d4af37';
        g2.fillRect(0, target.height - 14, target.width, 6);
      }
      // fit, centred, keep aspect
      const s = Math.min(target.width / cw, target.height / ch) * fill;
      const dw = cw * s,
        dh = ch * s;
      g2.drawImage(tmp, (target.width - dw) / 2, (target.height - dh) / 2, dw, dh);
    };
    paint(goldC, [226, 190, 88]);
    paint(whiteC, [250, 248, 242]);
    paint(tailC, [226, 190, 88], undefined, 0.92);
    paint(trailerC, [250, 248, 242], '#2a2a2e', 0.8);
    gold.needsUpdate = true;
    white.needsUpdate = true;
    tail.needsUpdate = true;
    trailer.needsUpdate = true;
    trailerM.needsUpdate = true;
  };
  img.src = src;
  return {
    original,
    gold,
    white,
    tail,
    trailer,
    trailerMirrored: trailerM,
    aspect,
    dispose: () => {
      original.dispose();
      gold.dispose();
      white.dispose();
      tail.dispose();
      trailer.dispose();
      trailerM.dispose();
    },
  };
}

/** Cardboard parcel side with the real logo and a strip of tape. */
export function parcelTexture(logo: HTMLCanvasElement | null) {
  const c = canvas(512, 512);
  const g = c.getContext('2d')!;
  const draw = (img: CanvasImageSource | null) => {
    g.fillStyle = '#b98a55';
    g.fillRect(0, 0, 512, 512);
    let seed = 9;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 1600; i++) {
      g.fillStyle = `rgba(90,55,25,${rnd() * 0.08})`;
      g.fillRect(rnd() * 512, rnd() * 512, 3, 3);
    }
    g.fillStyle = 'rgba(213,185,140,0.9)';
    g.fillRect(226, 0, 60, 512);
    if (img) g.drawImage(img, 116, 116, 280, 280);
  };
  draw(logo);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return { texture: t, redraw: (img: CanvasImageSource) => ((draw(img), (t.needsUpdate = true))) };
}

/** Yellow / black diagonal hazard stripes (tiles along U). */
export function hazardTexture() {
  const c = canvas(128, 32);
  const g = c.getContext('2d')!;
  g.fillStyle = '#16171a';
  g.fillRect(0, 0, 128, 32);
  g.fillStyle = '#e8b829';
  for (let x = -32; x < 160; x += 32) {
    g.beginPath();
    g.moveTo(x, 32);
    g.lineTo(x + 16, 32);
    g.lineTo(x + 48, 0);
    g.lineTo(x + 32, 0);
    g.closePath();
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

/** A single warm lit window with a curtain glow and a cross mullion. */
export function litWindowTexture() {
  const c = canvas(64, 64);
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 36, 4, 32, 36, 44);
  gr.addColorStop(0, '#ffe2a6');
  gr.addColorStop(0.6, '#f3a24c');
  gr.addColorStop(1, '#8a4a1c');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#2a1a10';
  g.fillRect(29, 0, 6, 64);
  g.fillRect(0, 29, 64, 6);
  g.lineWidth = 6;
  g.strokeStyle = '#3a2a1e';
  g.strokeRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A lit corner-shop window: warm light, shelves with goods, a couple of silhouettes. */
export function shopWindowTexture() {
  const c = canvas(512, 170);
  const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 170);
  gr.addColorStop(0, '#ffe6b8');
  gr.addColorStop(1, '#e39a4c');
  g.fillStyle = gr;
  g.fillRect(0, 0, 512, 170);
  let seed = 4;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let row = 0; row < 3; row++) {
    const y = 30 + row * 45;
    g.fillStyle = 'rgba(80,45,20,0.8)';
    g.fillRect(0, y + 22, 512, 5);
    for (let x = 6; x < 506; x += 10 + rnd() * 10) {
      const h = 8 + rnd() * 16;
      const hue = Math.floor(rnd() * 360);
      g.fillStyle = `hsla(${hue},55%,${40 + rnd() * 20}%,0.9)`;
      g.fillRect(x, y + 22 - h, 6 + rnd() * 6, h);
    }
  }
  g.fillStyle = 'rgba(40,24,14,0.75)';
  g.beginPath();
  g.ellipse(150, 120, 22, 50, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.arc(150, 62, 16, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#3a2416';
  for (let x = 0; x < 512; x += 128) g.fillRect(x, 0, 6, 170);
  g.fillRect(0, 0, 512, 6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
