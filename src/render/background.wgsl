// Sharp background: per pixel, the ray through the (lens-warped) pixel meets the three unbounded
// quarter-planes; every stripe k >= first is a line of a fixed width in source pixels, box-filtered
// over the pixel, cut where it starts at a room edge, and drawn on its whole plane without occlusion
// by the room. Line strength = depth cue x angle factor x vignette. The floor's lines are drawn over
// the walls'. Optional shading gives each line a rounded cross-section and a white-hot core.
// Output: the color's excess over the field in Y'CbCr (0-255 scale); alpha holds the hot core's
// extra luma, which the compose pass adds after the transfer, as the display's beam would.
//
// All lengths are in source pixels (the 960x720 raster of the source loop); `scale` is output px
// per source px.

// Per plane, for ideal pixel x = (u, v, 1): the ray's normal component d_a = den . x, the stripe
// coordinate s = (num . x) / d_a and the run coordinate (along the stripes) run = (numr . x) / d_a.
// Computed per frame on the CPU, so the shader indexes nothing at run time.
struct Plane {
  den: vec4f,   // xyz: row a of the ray matrix; w: the eye's coordinate along the normal
  num: vec4f,   // xyz: (C_j row_a - C_a row_j) / pitch; w: lowest stripe index
  numr: vec4f,  // xyz: C_r row_a - C_a row_r
}

struct Frame {
  // World ray direction for ideal pixel (u, v): rays * vec3(u, v, 1).
  rays: mat3x3f,
  planes: array<Plane, 3>,  // magenta, green, yellow
  scale: f32,
  width: f32,
  cap: f32,
  depthStart: f32,
  depthEnd: f32,
  depthFloor: f32,
  diagonal: f32,
  vertical: f32,
  vignetteX: f32,
  vignetteY: f32,
  vignetteTilt: f32,
  floorOver: f32,
  field: vec4f,
  magenta: vec4f,
  green: vec4f,
  yellow: vec4f,
  warpCenter: vec2f,
  warpScale: f32,
  _pad0: f32,
  // Coefficients of qx^2, qx qy, qy^2, qx^3, qx^2 qy, qx qy^2, qy^3 for x (warpX*) and y (warpY*).
  warpX0: vec4f,
  warpX1: vec4f,
  warpY0: vec4f,
  warpY1: vec4f,
  // x: roundness (profile exponent), y: hot core amount, z: core width as a share of the line width.
  shading: vec4f,
}

// The hot core runs up to reference white luma.
const WHITE: f32 = 235.0;

@group(0) @binding(0) var<uniform> frame: Frame;

@vertex
fn vertexMain(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

struct Ideal {
  uv: vec2f,
  // d(ideal)/d(source): columns d/du and d/dv.
  du: vec2f,
  dv: vec2f,
}

fn undistort(p: vec2f) -> Ideal {
  let q = (p - frame.warpCenter) / frame.warpScale;
  let x = q.x;
  let y = q.y;
  // Monomials and their partial derivatives.
  let m0 = vec4f(x * x, x * y, y * y, x * x * x);
  let m1 = vec3f(x * x * y, x * y * y, y * y * y);
  let mx0 = vec4f(2.0 * x, y, 0.0, 3.0 * x * x);
  let mx1 = vec3f(2.0 * x * y, y * y, 0.0);
  let my0 = vec4f(0.0, x, 2.0 * y, 0.0);
  let my1 = vec3f(x * x, 2.0 * x * y, 3.0 * y * y);
  let ax0 = frame.warpX0;
  let ax1 = frame.warpX1.xyz;
  let ay0 = frame.warpY0;
  let ay1 = frame.warpY1.xyz;
  let d = vec2f(dot(ax0, m0) + dot(ax1, m1), dot(ay0, m0) + dot(ay1, m1));
  var out: Ideal;
  out.uv = p + d * frame.warpScale;
  out.du = vec2f(1.0 + dot(ax0, mx0) + dot(ax1, mx1), dot(ay0, mx0) + dot(ay1, mx1));
  out.dv = vec2f(dot(ax0, my0) + dot(ax1, my1), 1.0 + dot(ay0, my0) + dot(ay1, my1));
  return out;
}

struct Lines {
  // Coverage with strength (how bright the plane's color shows) and without (how much it hides:
  // the line's profile, so a rounded floor line hides walls only as far as it shows), and the hot
  // core's coverage with strength.
  drawn: f32,
  covered: f32,
  core: f32,
}

// Integral over t in [a, b] (inside [-hw, hw]) of the line profile (1 - (t / hw)^2)^n, by two-point
// Gauss-Legendre; exactly b - a for a flat profile (n = 0).
fn profileIntegral(a: f32, b: f32, hw: f32, n: f32) -> f32 {
  if (!(b > a)) {
    return 0.0;
  }
  let r = 0.5 * (b - a);
  if (n <= 0.0) {
    return 2.0 * r;
  }
  let m = 0.5 * (a + b);
  let o = 0.57735027 * r;
  let u1 = (m - o) / hw;
  let u2 = (m + o) / hw;
  return r * (pow(max(1.0 - u1 * u1, 1e-8), n) + pow(max(1.0 - u2 * u2, 1e-8), n));
}

fn planeLines(ideal: Ideal, src: vec2f, plane: Plane) -> Lines {
  var out: Lines;
  out.drawn = 0.0;
  out.covered = 0.0;
  out.core = 0.0;
  let x = vec3f(ideal.uv, 1.0);
  let dv = dot(plane.den.xyz, x);
  if (!(dv < 0.0)) {
    return out;
  }
  let nv = dot(plane.num.xyz, x);
  let rv = dot(plane.numr.xyz, x);
  let s = nv / dv;
  let run = rv / dv;
  let first = plane.num.w;
  if (!(s > first - 3.0) || !(run > -3.0)) {
    return out;
  }
  let inv = 1.0 / (dv * dv);
  // Gradients in ideal pixels, then in source pixels through the warp.
  let sI = (plane.num.xy * dv - plane.den.xy * nv) * inv;
  let rI = (plane.numr.xy * dv - plane.den.xy * rv) * inv;
  let gs = vec2f(dot(sI, ideal.du), dot(sI, ideal.dv));
  let gr = vec2f(dot(rI, ideal.du), dot(rI, ideal.dv));
  let gn = length(gs);
  if (!(gn > 0.0)) {
    return out;
  }
  let n = gs / gn;
  let P = 1.0 / gn;
  let along = abs(dot(gr, vec2f(-n.y, n.x)));
  if (!(along > 0.0)) {
    return out;
  }
  let rl = run / along;
  let foot = (abs(n.x) + abs(n.y)) / frame.scale;
  let hw = 0.5 * frame.width;
  let hf = 0.5 * foot;
  let hc = hw * frame.shading.z;
  let roundness = frame.shading.x;
  let hot = frame.shading.y > 0.0;
  let kc = round(s);
  var body = 0.0;
  var core = 0.0;
  for (var dk = -2; dk <= 2; dk++) {
    let k = kc + f32(dk);
    if (k < first) {
      continue;
    }
    // The pixel spans [d - hf, d + hf] across the line, measured from the line's center.
    let d = (s - k) * P;
    let a = max(d - hf, -hw);
    let b = min(d + hf, hw);
    body += profileIntegral(a, b, hw, roundness);
    if (hot) {
      core += profileIntegral(max(d - hf, -hc), min(d + hf, hc), hc, 1.0);
    }
  }
  let ends = clamp((rl + frame.cap) * frame.scale + 0.5, 0.0, 1.0);
  // Strength: depth cue, angle on screen, vignette.
  let z = -plane.den.w / dv * length(frame.rays * x);
  let span = max(frame.depthEnd - frame.depthStart, 1e-3);
  let cue = clamp(1.0 - (1.0 - frame.depthFloor) * (z - frame.depthStart) / span, frame.depthFloor, 1.0);
  let angle = 1.0 - frame.diagonal * 2.0 * abs(n.x * n.y) - frame.vertical * n.x * n.x;
  let xy = src * vec2f(2.0 / 960.0, 2.0 / 720.0) - 1.0;
  let vig = max(1.0 - frame.vignetteX * xy.x * xy.x - frame.vignetteY * xy.y * xy.y - frame.vignetteTilt * xy.y, 0.0);
  let strength = ends / foot * cue * angle * vig;
  out.drawn = body * strength;
  out.covered = body / foot * ends;
  out.core = core * strength;
  return out;
}

@fragment
fn fragmentMain(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // Pixel center in source pixels.
  let src = pos.xy / frame.scale;
  let ideal = undistort(src);
  var drawn = vec3f(0.0);
  var covered = vec3f(0.0);
  var core = vec3f(0.0);
  for (var i = 0; i < 3; i++) {
    let lines = planeLines(ideal, src, frame.planes[i]);
    drawn[i] = lines.drawn;
    covered[i] = lines.covered;
    core[i] = lines.core;
  }
  // The floor's lines (plane 2) are drawn over the walls'.
  let hide = select(1.0, 1.0 - clamp(covered.z, 0.0, 1.0), frame.floorOver > 0.5);
  let F = frame.field.xyz;
  let M = frame.magenta.xyz;
  let G = frame.green.xyz;
  let Y = frame.yellow.xyz;
  let excess = drawn.x * hide * (M - F) + drawn.y * hide * (G - F) + drawn.z * (Y - F);
  // The hot core lifts each line's luma toward white along its axis.
  let hot = frame.shading.y * (core.x * hide * (WHITE - M.x) + core.y * hide * (WHITE - G.x) + core.z * (WHITE - Y.x));
  return vec4f(excess, hot);
}
