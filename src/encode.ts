// Movie encoding: renders a movie's frames offscreen one at a time and encodes them with the
// browser's WebCodecs encoder, written to MP4 or WebM by Mediabunny. Frames are rendered at their
// own times, so the movie runs at its full rate however slowly the export goes.

import {
  BufferTarget,
  canEncodeVideo,
  Mp4OutputFormat,
  Output,
  Quality,
  VideoSample,
  VideoSampleSource,
  WebMOutputFormat,
} from 'mediabunny';
import type { LookOptions } from './look.js';
import {
  MOVIE_FORMATS,
  type MovieFormatId,
  type MovieSettings,
  movieFrame,
  movieFrameCount,
  movieHeight,
} from './movie.js';
import type { Renderer } from './render/renderer.js';

/** The formats this browser can encode at these settings, in MOVIE_FORMATS order. */
export async function encodableFormats(
  s: Pick<MovieSettings, 'width' | 'rate' | 'quality'>,
): Promise<MovieFormatId[]> {
  if (typeof VideoEncoder === 'undefined') return [];
  const quality = new Quality(s.quality);
  const results = await Promise.all(
    MOVIE_FORMATS.map(f =>
      canEncodeVideo(f.codec, {
        width: s.width,
        height: movieHeight(s.width),
        frameRate: s.rate,
        quality,
      }).catch(() => false),
    ),
  );
  return MOVIE_FORMATS.filter((_, i) => results[i]).map(f => f.id);
}

/**
 * Render and encode a movie with `options`, reporting each frame done. Resolves to the file;
 * rejects with the signal's reason once `signal` aborts.
 */
export async function encodeMovie(
  renderer: Renderer,
  options: LookOptions,
  s: MovieSettings,
  progress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<Blob> {
  const format = MOVIE_FORMATS.find(f => f.id === s.format);
  if (!format) throw new Error(`Unknown movie format "${s.format}".`);
  const output = new Output({
    format:
      format.id === 'mp4'
        ? new Mp4OutputFormat({ fastStart: 'in-memory' })
        : new WebMOutputFormat(),
    target: new BufferTarget(),
  });
  const source = new VideoSampleSource({ codec: format.codec, quality: new Quality(s.quality) });
  output.addVideoTrack(source, { frameRate: s.rate });
  const total = movieFrameCount(s);
  try {
    await output.start();
    for (let i = 0; i < total; i++) {
      signal.throwIfAborted();
      const m = movieFrame(s, i);
      const sample = await renderer.read(
        m.frame,
        options,
        s.width,
        m.field,
        (pixels, stride, w, h) => {
          // Copy the rows out while they are mapped, tightly packed. The readback pads each row to
          // 256 bytes, and Safari garbles frames given that padding as a layout stride.
          const row = w * 4;
          const rgba = new Uint8Array(row * h);
          if (stride === row) rgba.set(pixels.subarray(0, row * h));
          else
            for (let y = 0; y < h; y++)
              rgba.set(pixels.subarray(y * stride, y * stride + row), y * row);
          const frame = new VideoFrame(rgba, {
            format: 'RGBA',
            codedWidth: w,
            codedHeight: h,
            timestamp: Math.round(m.time * 1e6),
            duration: Math.round(m.duration * 1e6),
          });
          return new VideoSample(frame);
        },
      );
      try {
        await source.add(sample);
      } finally {
        sample.close();
      }
      progress(i + 1, total);
    }
    signal.throwIfAborted();
    await output.finalize();
  } catch (error) {
    if (output.state === 'pending' || output.state === 'started')
      await output.cancel().catch(() => undefined);
    throw error;
  }
  const buffer = output.target.buffer;
  if (!buffer) throw new Error('The encoder produced no file.');
  return new Blob([buffer], { type: output.format.mimeType });
}
