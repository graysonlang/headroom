// Stills for meeting apps that take only images (Teams): one loop frame rendered offscreen, framed
// like an exported movie frame, and saved by the browser as a JPEG.

import type { LookOptions } from './look.js';
import type { ExportFrame } from './movie.js';
import type { Renderer } from './render/renderer.js';

export async function renderStill(
  renderer: Renderer,
  options: LookOptions,
  frame: number,
  size: ExportFrame,
): Promise<Blob> {
  const row = size.width * 4;
  const image = await renderer.read(frame, options, size.render, 0, (pixels, stride) => {
    const out = new ImageData(size.width, size.height);
    for (let y = 0; y < size.height; y++) {
      const at = (y + size.top) * stride;
      out.data.set(pixels.subarray(at, at + row), y * row);
    }
    return out;
  });
  const canvas = new OffscreenCanvas(size.width, size.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('There is no 2D canvas to encode the image.');
  context.putImageData(image, 0, 0);
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
}
