import { createImg, type Img } from '../img.ts';

// JPEG has no alpha: composite onto white so transparent pixels don't turn black.
export function flattenAlpha(img: Img): void {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a === 255) continue;
    const white = 255 - a; // 255 * (1 - a/255)
    d[i] = Math.round((d[i] * a) / 255 + white);
    d[i + 1] = Math.round((d[i + 1] * a) / 255 + white);
    d[i + 2] = Math.round((d[i + 2] * a) / 255 + white);
    d[i + 3] = 255;
  }
}

export async function loadImage(file: Blob): Promise<Img> {
  // Blob has no name; File does. Checked before any DOM call so it works headless too.
  const name = ((file as { name?: string }).name ?? '').toLowerCase();
  if (file.type === 'image/heic' || file.type === 'image/heif' || name.endsWith('.heic') || name.endsWith('.heif')) {
    throw new Error("HEIC isn't supported. Export the photo as JPEG or PNG first.");
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error("Couldn't read this image.");
  }
  try {
    const { width, height } = bitmap;
    // Strips stay under the iOS canvas area limit (~16.7 M px); rows >= 1.
    const rows = Math.max(1, Math.floor(4_000_000 / width));
    const img = createImg(width, height);
    const canvas = new OffscreenCanvas(width, rows);
    const ctx = canvas.getContext('2d')!;
    for (let y = 0; y < height; y += rows) {
      const h = Math.min(rows, height - y);
      ctx.clearRect(0, 0, width, rows); // one reused canvas; don't let the previous strip show through transparency
      ctx.drawImage(bitmap, 0, y, width, h, 0, 0, width, h);
      img.data.set(ctx.getImageData(0, 0, width, h).data, y * width * 4);
    }
    flattenAlpha(img);
    return img;
  } catch {
    throw new Error("Couldn't read this image.");
  } finally {
    bitmap.close();
  }
}
