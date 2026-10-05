// Loop frames and their cameras: each of the 2,012 frames of the source loop has its own fractional
// CG time (the program's time base), and pass A frames see the picture shifted by a fixed
// principal-point offset relative to pass B.

import type { CameraState, Mat3, Program, ProgramData, Vec3 } from './program.js';

export const LOOP_FRAMES = 2012;
export const FPS = 25;
/** Source raster all pixel quantities refer to. */
export const SOURCE_WIDTH = 960;
export const SOURCE_HEIGHT = 720;
/** Pass A runs over these source frames (the first pivot included); pass B is the rest. */
export const PASS_A_FIRST = 589;
export const PASS_A_LAST = 1602;
/**
 * The page plays the loop from the camera's second pivot, so the ends of the time bar meet at a
 * turnaround: page frame 0 is source frame 1603, where CG time peaks, and the first pivot (source
 * frame 589, where it bottoms out) falls at page frame 998.
 */
export const LOOP_START = PASS_A_LAST + 1;

/** The source frame a page frame shows; fractional frames stay fractional. */
export function sourceFrame(frame: number): number {
  return (((frame + LOOP_START) % LOOP_FRAMES) + LOOP_FRAMES) % LOOP_FRAMES;
}

export interface FrameCamera extends CameraState {
  /** CG time of the frame. */
  t: number;
  pass: 'A' | 'B';
  /** Intrinsics in source pixels: x = fx X/Z + cx, y = fy Y/Z + cy (ideal, before the lens warp). */
  fx: number;
  fy: number;
  cx: number;
  cy: number;
}

/** A loop frame's time in the loop, m:ss.cc at the loop's 25 fps. */
export function frameClock(frame: number): string {
  const centis = Math.round((frame * 100) / FPS);
  const seconds = (centis % 6000) / 100;
  return `${Math.floor(centis / 6000)}:${seconds.toFixed(2).padStart(5, '0')}`;
}

export function passOf(frame: number): 'A' | 'B' {
  return frame >= PASS_A_FIRST && frame <= PASS_A_LAST ? 'A' : 'B';
}

export function cgTime(data: ProgramData, frame: number): number {
  const t = data.timeBase[String(frame)];
  if (t === undefined) throw new Error(`No CG time for loop frame ${frame}.`);
  return t;
}

/** CG time at a fractional loop frame, interpolated between neighbouring frames (for display refresh). */
export function cgTimeAt(data: ProgramData, frame: number): number {
  const n = LOOP_FRAMES;
  const f = ((frame % n) + n) % n;
  const i = Math.floor(f);
  const a = cgTime(data, i);
  if (f === i) return a;
  const b = cgTime(data, (i + 1) % n);
  return a + (b - a) * (f - i);
}

export function frameCamera(
  program: Program,
  data: ProgramData,
  frame: number,
  t?: number,
): FrameCamera {
  const time = t ?? cgTime(data, frame);
  const pass = passOf(Math.round(frame) % LOOP_FRAMES);
  const offset = data.intrinsics.passOffsetPx[pass] ?? [0, 0];
  const cam = program.cameraAt(time);
  return {
    ...cam,
    t: time,
    pass,
    fx: data.intrinsics.aspect * cam.f,
    fy: cam.f,
    cx: data.intrinsics.cx + (offset[0] ?? 0),
    cy: data.intrinsics.cy + (offset[1] ?? 0),
  };
}

/** World ray direction for ideal pixel (u, v): M [u, v, 1] with M = R^T K^-1. */
export function rayMatrix(cam: FrameCamera): Mat3 {
  const { R, fx, fy, cx, cy } = cam;
  // K^-1 = [[1/fx, 0, -cx/fx], [0, 1/fy, -cy/fy], [0, 0, 1]]
  const ki: Mat3 = [1 / fx, 0, -cx / fx, 0, 1 / fy, -cy / fy, 0, 0, 1];
  const rt: Mat3 = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
  const out = new Array(9).fill(0) as Mat3;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += (rt[i * 3 + k] ?? 0) * (ki[k * 3 + j] ?? 0);
      out[i * 3 + j] = s;
    }
  return out;
}

/** Project world points to ideal pixels (before the lens warp). */
export function project(cam: FrameCamera, p: Vec3): [number, number, number] {
  const d: Vec3 = [p[0] - cam.eye[0], p[1] - cam.eye[1], p[2] - cam.eye[2]];
  const R = cam.R;
  const x = R[0] * d[0] + R[1] * d[1] + R[2] * d[2];
  const y = R[3] * d[0] + R[4] * d[1] + R[5] * d[2];
  const z = R[6] * d[0] + R[7] * d[1] + R[8] * d[2];
  return [(cam.fx * x) / z + cam.cx, (cam.fy * y) / z + cam.cy, z];
}
