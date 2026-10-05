// The three striped quarter-planes and the per-pixel line geometry. planeTerms() feeds the shader;
// pixelGeometry() mirrors the shader's per-pixel math on the CPU so tests can hold it to the
// reference values in test/fixtures/reference.json.

import type { FrameCamera } from './frames.js';
import { rayMatrix } from './frames.js';
import type { Mat3, Vec3 } from './program.js';
import { undistort, type Warp, warpJacobian } from './warp.js';

export interface PlaneDef {
  name: 'magenta' | 'green' | 'yellow';
  /** World axis that is zero on the plane, constant along each stripe, and along the stripes. */
  normal: 0 | 1 | 2;
  stripe: 0 | 1 | 2;
  run: 0 | 1 | 2;
  /** Lowest stripe index drawn (the floor leaves k = 0 to M0). */
  first: number;
}

export const PLANES: readonly PlaneDef[] = [
  { name: 'magenta', normal: 0, stripe: 1, run: 2, first: 0 },
  { name: 'green', normal: 2, stripe: 1, run: 0, first: 0 },
  { name: 'yellow', normal: 1, stripe: 0, run: 2, first: 1 },
];

export interface PlaneTerms {
  den: Vec3;
  /** The eye's coordinate along the plane normal. */
  ca: number;
  num: Vec3;
  numr: Vec3;
  first: number;
}

function row(M: Mat3, i: number): Vec3 {
  return [M[i * 3] ?? 0, M[i * 3 + 1] ?? 0, M[i * 3 + 2] ?? 0];
}

/** Per-plane rows: d_a = den . x, s = (num . x) / d_a, run = (numr . x) / d_a for x = (u, v, 1). */
export function planeTerms(cam: FrameCamera, floorPitch: number): PlaneTerms[] {
  const M = rayMatrix(cam);
  const C = cam.eye;
  return PLANES.map(p => {
    const pitch = p.name === 'yellow' ? floorPitch : 1;
    const ra = row(M, p.normal);
    const rj = row(M, p.stripe);
    const rr = row(M, p.run);
    const ca = C[p.normal];
    const cj = C[p.stripe];
    const cr = C[p.run];
    return {
      den: ra,
      ca,
      num: [0, 1, 2].map(i => (cj * (ra[i] ?? 0) - ca * (rj[i] ?? 0)) / pitch) as Vec3,
      numr: [0, 1, 2].map(i => cr * (ra[i] ?? 0) - ca * (rr[i] ?? 0)) as Vec3,
      first: p.first,
    };
  });
}

export interface PixelPlane {
  s: number;
  P: number;
  f: number;
  rl: number;
  z: number;
  nx: number;
  ny: number;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Line geometry of each plane at a source pixel center (u, v in source pixels), as the shader
 * computes it at scale 1; undefined where the ray misses the plane or lands far outside it.
 */
export function pixelGeometry(
  cam: FrameCamera,
  terms: readonly PlaneTerms[],
  warp: Warp,
  u: number,
  v: number,
): (PixelPlane | undefined)[] {
  const [U, V] = undistort(warp, u, v);
  const [uu, vu, uv, vv] = warpJacobian(warp, u, v);
  const x: Vec3 = [U, V, 1];
  const M = rayMatrix(cam);
  const dir: Vec3 = [dot(row(M, 0), x), dot(row(M, 1), x), dot(row(M, 2), x)];
  return terms.map(t => {
    const dv = dot(t.den, x);
    if (!(dv < 0)) return undefined;
    const nv = dot(t.num, x);
    const rv = dot(t.numr, x);
    const s = nv / dv;
    const run = rv / dv;
    if (!(s > t.first - 3) || !(run > -3)) return undefined;
    const inv = 1 / (dv * dv);
    const sI = [(t.num[0] * dv - t.den[0] * nv) * inv, (t.num[1] * dv - t.den[1] * nv) * inv];
    const rI = [(t.numr[0] * dv - t.den[0] * rv) * inv, (t.numr[1] * dv - t.den[1] * rv) * inv];
    // Gradients in source pixels through the warp.
    const gx = (sI[0] ?? 0) * uu + (sI[1] ?? 0) * vu;
    const gy = (sI[0] ?? 0) * uv + (sI[1] ?? 0) * vv;
    const rx = (rI[0] ?? 0) * uu + (rI[1] ?? 0) * vu;
    const ry = (rI[0] ?? 0) * uv + (rI[1] ?? 0) * vv;
    const gn = Math.hypot(gx, gy);
    if (!(gn > 0)) return undefined;
    const nx = gx / gn;
    const ny = gy / gn;
    const along = Math.abs(-rx * ny + ry * nx);
    if (!(along > 0)) return undefined;
    return {
      s,
      P: 1 / gn,
      f: Math.abs(nx) + Math.abs(ny),
      rl: run / along,
      z: (-t.ca / dv) * Math.hypot(dir[0], dir[1], dir[2]),
      nx,
      ny,
    };
  });
}
