// Shrinks an uploaded product photo in the browser before it is stored with the order.
// Phone photos are often 3-10 MB; sent as-is (base64 adds a third) they are rejected by the
// server's proxy and the order fails. Photos are resized to at most 1600px and re-encoded as
// JPEG, lowering quality and size step by step until the result is under the target.

const MAX_DIMENSION = 1600;
const TARGET_BYTES = 600 * 1024; // length of the resulting data URL
const KEEP_ORIGINAL_BYTES = 300 * 1024; // small files are kept untouched (keeps PNG transparency)

const readAsDataUrl = (file: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This photo format cannot be opened here. Please use a JPG, PNG or WEBP photo.'));
    img.src = src;
  });

export async function compressImageFile(file: File): Promise<string> {
  const original = await readAsDataUrl(file);
  const img = await loadImage(original);
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;

  if (file.size <= KEEP_ORIGINAL_BYTES && Math.max(width, height) <= MAX_DIMENSION && original.length <= TARGET_BYTES) {
    return original;
  }

  let scale = Math.min(1, MAX_DIMENSION / Math.max(width, height || 1));
  let best = '';
  for (let round = 0; round < 6; round++) {
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.fillStyle = '#ffffff'; // JPEG has no transparency
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    for (const quality of [0.8, 0.7, 0.6, 0.5]) {
      const out = canvas.toDataURL('image/jpeg', quality);
      if (!best || out.length < best.length) best = out;
      if (out.length <= TARGET_BYTES) return out;
    }
    scale *= 0.75;
  }

  if (!best) throw new Error('Could not process this photo. Please try another photo or use a photo link.');
  return best.length < original.length ? best : original;
}
