// Export as data: what an export is for (a 4:3 movie, a Zoom background or a Teams background), the
// formats, sizes, rates and qualities on offer, how a frame is framed, and the schedule of which
// loop frame (and interlaced field) each movie frame shows. src/encode.ts renders and encodes
// movies; src/still.ts saves stills.

import { FPS, LOOP_FRAMES, SOURCE_HEIGHT, SOURCE_WIDTH } from './frames.js';

export type ExportTarget = 'movie' | 'zoom' | 'teams';
export type MovieFormatId = 'mp4' | 'webm';
export type MovieQuality = 'medium' | 'high' | 'very-high';
export type MovieRate = 25 | 50;

export interface MovieFormat {
  id: MovieFormatId;
  label: string;
  /** The video codec, by Mediabunny's name for it. */
  codec: 'avc' | 'vp9';
  extension: string;
}

export const MOVIE_FORMATS: readonly MovieFormat[] = [
  { id: 'mp4', label: 'MP4 (H.264)', codec: 'avc', extension: 'mp4' },
  { id: 'webm', label: 'WebM (VP9)', codec: 'vp9', extension: 'webm' },
];

/** Movie sizes as multiples of the source's 960x720, like the view's sizes. */
export const MOVIE_SCALES: readonly number[] = [0.5, 1, 1.5, 2];

/** 50 fps shows each field at its own time, as PAL does: half a loop frame apart. */
export const MOVIE_RATES: readonly { fps: MovieRate; label: string }[] = [
  { fps: 25, label: '25 fps (frames)' },
  { fps: 50, label: '50 fps (fields)' },
];

/**
 * Meeting backgrounds are 16:9, cropped from the middle of the 4:3 picture. Zoom takes MP4 or MOV
 * video up to 1920x1080 and loops it; Teams takes still images only, and recommends 1920x1080.
 */
export const EXPORT_TARGETS: readonly { id: ExportTarget; label: string }[] = [
  { id: 'movie', label: 'Movie (4:3)' },
  { id: 'zoom', label: 'Zoom background' },
  { id: 'teams', label: 'Teams background' },
];

/** Background widths in px; heights are 16:9. */
export const BACKGROUND_WIDTHS: readonly number[] = [1280, 1920];

export const MOVIE_QUALITIES: readonly { id: MovieQuality; label: string }[] = [
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'very-high', label: 'Very high' },
];

export interface MovieSettings {
  target: ExportTarget;
  format: MovieFormatId;
  /** A movie's width (4:3). */
  width: number;
  /** A background's width (16:9). */
  backgroundWidth: number;
  rate: MovieRate;
  quality: MovieQuality;
  /** First and last loop frames, inclusive; a last frame before the first wraps past the end. */
  first: number;
  last: number;
}

export const DEFAULT_MOVIE: MovieSettings = {
  target: 'movie',
  format: 'mp4',
  width: 1440,
  backgroundWidth: 1920,
  rate: 25,
  quality: 'high',
  first: 0,
  last: LOOP_FRAMES - 1,
};

export function movieWidth(scale: number): number {
  return Math.round(SOURCE_WIDTH * scale);
}

export function movieHeight(width: number): number {
  return Math.round((width * SOURCE_HEIGHT) / SOURCE_WIDTH);
}

/** An exported frame: rendered 4:3 at `render` px wide, then `top` rows cropped off each end. */
export interface ExportFrame {
  render: number;
  width: number;
  height: number;
  top: number;
}

export function exportFrame(
  s: Pick<MovieSettings, 'target' | 'width' | 'backgroundWidth'>,
): ExportFrame {
  if (s.target === 'movie') {
    return { render: s.width, width: s.width, height: movieHeight(s.width), top: 0 };
  }
  const width = s.backgroundWidth;
  const height = Math.round((width * 9) / 16);
  return { render: width, width, height, top: Math.round((movieHeight(width) - height) / 2) };
}

/** Settings as the target takes them: Zoom wants MP4 (H.264), and 25 fps is plenty. */
export function targetSettings(s: MovieSettings): MovieSettings {
  return s.target === 'zoom' ? { ...s, format: 'mp4', rate: 25 } : s;
}

/** A typed frame number as a loop frame: whole, and within the loop. */
export function clampFrame(value: number): number {
  return Number.isFinite(value) ? Math.min(LOOP_FRAMES - 1, Math.max(0, Math.round(value))) : 0;
}

/** Loop frames from `first` to `last`, inclusive, wrapping past the loop's end. */
export function loopSpan(first: number, last: number): number {
  return ((((last - first) % LOOP_FRAMES) + LOOP_FRAMES) % LOOP_FRAMES) + 1;
}

/** Movie frames: one per loop frame at 25 fps, two (one per field) at 50. */
export function movieFrameCount(s: Pick<MovieSettings, 'first' | 'last' | 'rate'>): number {
  return (loopSpan(s.first, s.last) * s.rate) / FPS;
}

export interface MovieFrame {
  /** Loop frame to render; at 50 fps every other one falls halfway between source frames. */
  frame: number;
  /** Interlaced field, alternating frame by frame. */
  field: number;
  /** Presentation time and duration in seconds. */
  time: number;
  duration: number;
}

/** What movie frame `i` shows. */
export function movieFrame(s: Pick<MovieSettings, 'first' | 'rate'>, i: number): MovieFrame {
  const f = s.first + (i * FPS) / s.rate;
  return {
    frame: ((f % LOOP_FRAMES) + LOOP_FRAMES) % LOOP_FRAMES,
    field: i & 1,
    time: i / s.rate,
    duration: 1 / s.rate,
  };
}

/**
 * headroom-<preset>-<width>x<height>-<rate>fps for a movie, headroom-<preset>-zoom-<width>x<height>
 * for a Zoom background, then -<first>-<last> unless it is the whole loop.
 */
export function movieFileName(s: MovieSettings, preset: string): string {
  const { width, height } = exportFrame(s);
  const extension = MOVIE_FORMATS.find(f => f.id === s.format)?.extension ?? s.format;
  const whole = s.first === 0 && s.last === LOOP_FRAMES - 1;
  const range = whole ? '' : `-${s.first}-${s.last}`;
  const kind = s.target === 'zoom' ? 'zoom-' : '';
  const rate = s.target === 'zoom' ? '' : `-${s.rate}fps`;
  return `headroom-${preset}-${kind}${width}x${height}${rate}${range}.${extension}`;
}

/** headroom-<preset>-teams-<width>x<height>-frame<N>.jpg */
export function stillFileName(s: MovieSettings, preset: string, frame: number): string {
  const { width, height } = exportFrame(s);
  return `headroom-${preset}-teams-${width}x${height}-frame${frame}.jpg`;
}

/** Seconds as m:ss, to the nearest second. */
export function clockTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
