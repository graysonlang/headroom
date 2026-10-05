// The video transfer's lens-like warp (data/distortion.json): source pixel -> ideal (pinhole) pixel,
// ideal = source + scale * sum(coef * qx^i * qy^j) on each axis with q = (p - center) / scale.
// The renderer evaluates it per output pixel; this module packs it and mirrors it on the CPU.

export interface WarpData {
  coef: number[];
  /** The JSON key keeps its British spelling. */
  centre: number[];
  scale: number;
  terms: { axis: string; i: number; j: number }[];
}

/** The monomials the shader evaluates, in order, for each axis. */
export const MONOMIALS: readonly (readonly [number, number])[] = [
  [2, 0],
  [1, 1],
  [0, 2],
  [3, 0],
  [2, 1],
  [1, 2],
  [0, 3],
];

export interface Warp {
  center: [number, number];
  scale: number;
  /** Coefficients of MONOMIALS for x, then for y. */
  x: number[];
  y: number[];
}

export function createWarp(data: WarpData): Warp {
  const x = MONOMIALS.map(() => 0);
  const y = MONOMIALS.map(() => 0);
  data.terms.forEach((term, k) => {
    const idx = MONOMIALS.findIndex(([i, j]) => i === term.i && j === term.j);
    if (idx < 0) throw new Error(`Unsupported warp term x^${term.i} y^${term.j}.`);
    (term.axis === 'x' ? x : y)[idx] = data.coef[k] ?? 0;
  });
  return { center: [data.centre[0] ?? 480, data.centre[1] ?? 360], scale: data.scale, x, y };
}

export function undistort(warp: Warp, u: number, v: number): [number, number] {
  const qx = (u - warp.center[0]) / warp.scale;
  const qy = (v - warp.center[1]) / warp.scale;
  let dx = 0;
  let dy = 0;
  MONOMIALS.forEach(([i, j], k) => {
    const t = qx ** i * qy ** j;
    dx += (warp.x[k] ?? 0) * t;
    dy += (warp.y[k] ?? 0) * t;
  });
  return [u + dx * warp.scale, v + dy * warp.scale];
}

/**
 * d(ideal)/d(source) at source pixel (u, v), analytically, as the shader takes it:
 * [dU/du, dV/du, dU/dv, dV/dv].
 */
export function warpJacobian(warp: Warp, u: number, v: number): [number, number, number, number] {
  const qx = (u - warp.center[0]) / warp.scale;
  const qy = (v - warp.center[1]) / warp.scale;
  // d/du of scale * qx^i qy^j is i qx^(i-1) qy^j (the scale cancels against dq/du = 1/scale).
  let uu = 1;
  let vu = 0;
  let uv = 0;
  let vv = 1;
  MONOMIALS.forEach(([i, j], k) => {
    const du = i > 0 ? i * qx ** (i - 1) * qy ** j : 0;
    const dv = j > 0 ? j * qx ** i * qy ** (j - 1) : 0;
    uu += (warp.x[k] ?? 0) * du;
    vu += (warp.y[k] ?? 0) * du;
    uv += (warp.x[k] ?? 0) * dv;
    vv += (warp.y[k] ?? 0) * dv;
  });
  return [uu, vu, uv, vv];
}
