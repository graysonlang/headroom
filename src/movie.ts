// Movie export as data: the formats, sizes, rates and qualities on offer, and the schedule of which
// loop frame (and interlaced field) each movie frame shows. src/encode.ts renders and encodes it.

import { FPS, LOOP_FRAMES, SOURCE_HEIGHT, SOURCE_WIDTH } from './frames.js';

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

export const MOVIE_QUALITIES: readonly { id: MovieQuality; label: string }[] = [
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'very-high', label: 'Very high' },
];

export interface MovieSettings {
  format: MovieFormatId;
  width: number;
  rate: MovieRate;
  quality: MovieQuality;
  /** First and last loop frames, inclusive; a last frame before the first wraps past the end. */
  first: number;
  last: number;
}

export const DEFAULT_MOVIE: MovieSettings = {
  format: 'mp4',
  width: 1440,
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

/** headroom-<preset>-<width>x<height>-<rate>fps, then -<first>-<last> unless it is the whole loop. */
export function movieFileName(s: MovieSettings, preset: string): string {
  const extension = MOVIE_FORMATS.find(f => f.id === s.format)?.extension ?? s.format;
  const whole = s.first === 0 && s.last === LOOP_FRAMES - 1;
  const range = whole ? '' : `-${s.first}-${s.last}`;
  return `headroom-${preset}-${s.width}x${movieHeight(s.width)}-${s.rate}fps${range}.${extension}`;
}

/** Seconds as m:ss, to the nearest second. */
export function clockTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
