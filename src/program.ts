// The camera program from data/program.json, evaluated with the same model it was fitted with.
//
// Each keyframe sets the target T, the log focal length and the world-to-camera rotation (rows:
// right, down, forward). Between keyframes T and log f move linearly and the rotation turns about a
// fixed axis in the camera frame at a constant rate; at each keyframe every channel blends
// parabolically over [t - w, t + w]. The eye sits b f behind the target on the view axis.

export type Vec3 = [number, number, number];
/** Row-major 3x3 matrix. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export interface Keyframe {
  t: number;
  w: number;
  T: number[];
  logf: number;
  /** Unit quaternion (w, x, y, z) of the world-to-camera rotation. */
  q: number[];
}

export interface ProgramData {
  b: number;
  keyframes: Keyframe[];
  intrinsics: { aspect: number; cx: number; cy: number; passOffsetPx: Record<string, number[]> };
  scene: { floorPitch: number };
  timeBase: Record<string, number>;
}

export interface CameraState {
  /** World-to-camera rotation, rows right, down, forward. */
  R: Mat3;
  eye: Vec3;
  /** Focal length in 720-line pixels. */
  f: number;
}

const LOGF_MIN = 3.0;
const LOGF_MAX = 13.5;

export function quatToMat(q: readonly number[]): Mat3 {
  const [w0, x0, y0, z0] = [q[0] ?? 1, q[1] ?? 0, q[2] ?? 0, q[3] ?? 0];
  const n = Math.hypot(w0, x0, y0, z0);
  const w = w0 / n;
  const x = x0 / n;
  const y = y0 / n;
  const z = z0 / n;
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - z * w),
    2 * (x * z + y * w),
    2 * (x * y + z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z - x * w),
    2 * (x * z - y * w),
    2 * (y * z + x * w),
    1 - 2 * (x * x + y * y),
  ];
}

export function mul(a: Mat3, b: Mat3): Mat3 {
  const r = new Array(9).fill(0) as Mat3;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += (a[i * 3 + k] ?? 0) * (b[k * 3 + j] ?? 0);
      r[i * 3 + j] = s;
    }
  return r;
}

export function transpose(a: Mat3): Mat3 {
  return [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
}

/** Rotation matrix of a rotation vector (Rodrigues). */
export function expMap(v: Vec3): Mat3 {
  const th = Math.hypot(v[0], v[1], v[2]);
  const [x, y, z] = v;
  let a: number;
  let b: number;
  if (th < 1e-6) {
    a = 1 - (th * th) / 6;
    b = 0.5 - (th * th) / 24;
  } else {
    a = Math.sin(th) / th;
    b = (1 - Math.cos(th)) / (th * th);
  }
  return [
    1 - b * (y * y + z * z),
    -a * z + b * x * y,
    a * y + b * x * z,
    a * z + b * x * y,
    1 - b * (x * x + z * z),
    -a * x + b * y * z,
    -a * y + b * x * z,
    a * x + b * y * z,
    1 - b * (x * x + y * y),
  ];
}

/** Rotation vector of a rotation matrix (through the quaternion, robust for any angle below pi). */
export function logMap(m: Mat3): Vec3 {
  const tr = m[0] + m[4] + m[8];
  let w: number;
  let x: number;
  let y: number;
  let z: number;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = 0.25 * s;
    x = (m[7] - m[5]) / s;
    y = (m[2] - m[6]) / s;
    z = (m[3] - m[1]) / s;
  } else if (m[0] > m[4] && m[0] > m[8]) {
    const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2;
    w = (m[7] - m[5]) / s;
    x = 0.25 * s;
    y = (m[1] + m[3]) / s;
    z = (m[2] + m[6]) / s;
  } else if (m[4] > m[8]) {
    const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2;
    w = (m[2] - m[6]) / s;
    x = (m[1] + m[3]) / s;
    y = 0.25 * s;
    z = (m[5] + m[7]) / s;
  } else {
    const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2;
    w = (m[3] - m[1]) / s;
    x = (m[2] + m[6]) / s;
    y = (m[5] + m[7]) / s;
    z = 0.25 * s;
  }
  if (w < 0) {
    w = -w;
    x = -x;
    y = -y;
    z = -z;
  }
  const n = Math.hypot(x, y, z);
  if (n < 1e-12) return [2 * x, 2 * y, 2 * z];
  const angle = 2 * Math.atan2(n, w);
  return [(x / n) * angle, (y / n) * angle, (z / n) * angle];
}

export interface Program {
  readonly keyTimes: readonly number[];
  readonly b: number;
  cameraAt(t: number): CameraState;
}

type Vec4 = [number, number, number, number];

/** Element i, which the caller knows exists. */
function at<T>(items: readonly T[], i: number): T {
  const item = items[i];
  if (item === undefined) throw new RangeError(`Index ${i} is outside 0..${items.length - 1}.`);
  return item;
}

interface Key {
  t: number;
  /** Blend half-width as used: |w| capped at half of each neighbouring gap. */
  w: number;
  /** T (3) and log f, which move linearly with parabolic blends. */
  v: Vec4;
  R: Mat3;
  /** Velocities arriving at and leaving the key (equal at the ends: motion continues). */
  vIn: Vec4;
  vOut: Vec4;
  wIn: Vec3;
  wOut: Vec3;
}

interface Segment {
  /** Velocity of T and log f, and angular velocity in the camera frame. */
  v: Vec4;
  w: Vec3;
}

/** Index of the segment [t_i, t_i+1] used for x (clipped to the end segments, as numpy does). */
function segmentIndex(keys: readonly Key[], x: number): number {
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (at(keys, mid).t <= x) lo = mid + 1;
    else hi = mid;
  }
  return Math.min(Math.max(lo - 1, 0), keys.length - 2);
}

export function createProgram(data: ProgramData): Program {
  const sorted = [...data.keyframes].sort((a, b) => a.t - b.t);
  const m = sorted.length;
  if (m < 2) throw new Error('The program needs at least two keyframes.');
  const vec4 = (k: Keyframe): Vec4 => [k.T[0] ?? 0, k.T[1] ?? 0, k.T[2] ?? 0, k.logf];
  const segments: Segment[] = [];
  for (let i = 0; i < m - 1; i++) {
    const a = at(sorted, i);
    const b = at(sorted, i + 1);
    const dt = Math.max(b.t - a.t, 1e-9);
    const va = vec4(a);
    const vb = vec4(b);
    const rot = logMap(mul(quatToMat(b.q), transpose(quatToMat(a.q))));
    segments.push({
      v: [(vb[0] - va[0]) / dt, (vb[1] - va[1]) / dt, (vb[2] - va[2]) / dt, (vb[3] - va[3]) / dt],
      w: [rot[0] / dt, rot[1] / dt, rot[2] / dt],
    });
  }
  const keys: Key[] = sorted.map((k, i) => {
    let lim = Number.POSITIVE_INFINITY;
    if (i > 0) lim = Math.min(lim, Math.max(k.t - at(sorted, i - 1).t, 1e-9) / 2);
    if (i < m - 1) lim = Math.min(lim, Math.max(at(sorted, i + 1).t - k.t, 1e-9) / 2);
    const before = at(segments, Math.max(i - 1, 0));
    const after = at(segments, Math.min(i, m - 2));
    return {
      t: k.t,
      w: Math.min(Math.abs(k.w), lim),
      v: vec4(k),
      R: quatToMat(k.q),
      vIn: before.v,
      vOut: after.v,
      wIn: before.w,
      wOut: after.w,
    };
  });

  return {
    keyTimes: keys.map(k => k.t),
    b: data.b,
    cameraAt(x: number): CameraState {
      const i = segmentIndex(keys, x);
      const seg = at(segments, i);
      let key = at(keys, i);
      const u = x - key.t;
      let chan: Vec4 = [0, 1, 2, 3].map(c => (key.v[c] ?? 0) + u * (seg.v[c] ?? 0)) as Vec4;
      let arg: Vec3 = [u * seg.w[0], u * seg.w[1], u * seg.w[2]];
      // A blend replaces the linear motion within w of its key (blends never overlap).
      for (let k = Math.max(0, i - 1); k <= Math.min(m - 1, i + 2); k++) {
        const blend = at(keys, k);
        const d = x - blend.t;
        if (blend.w <= 1e-6 || Math.abs(d) >= blend.w) continue;
        const p = ((d + blend.w) * (d + blend.w)) / (4 * blend.w);
        const lerp = (start: number, vIn: number, vOut: number) =>
          start + d * vIn + (vOut - vIn) * p;
        chan = [0, 1, 2, 3].map(c =>
          lerp(blend.v[c] ?? 0, blend.vIn[c] ?? 0, blend.vOut[c] ?? 0),
        ) as Vec4;
        arg = [0, 1, 2].map(c => lerp(0, blend.wIn[c] ?? 0, blend.wOut[c] ?? 0)) as Vec3;
        key = blend;
      }
      const R = mul(expMap(arg), key.R);
      const f = Math.exp(Math.min(Math.max(chan[3], LOGF_MIN), LOGF_MAX));
      const bf = data.b * f;
      const eye: Vec3 = [chan[0] - bf * R[6], chan[1] - bf * R[7], chan[2] - bf * R[8]];
      return { R, eye, f };
    },
  };
}
