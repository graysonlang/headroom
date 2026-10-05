// Screen: the composed picture on the display. It is copied when it already matches the output and
// nothing else is on; otherwise it is upsampled (Catmull-Rom) and optionally given scanlines
// (Gaussian beams integrated over each pixel, so they fade out instead of aliasing when too fine),
// interlaced fields, bloom, and CRT glass: curvature, rounded corners, darker edges, phosphor glow
// and a faint glare. Beams, bloom, glow and glare are combined in linear light.

struct Screen {
  outSize: vec2f,
  direct: f32,       // 1: copy the picture
  scanlines: f32,    // 1: scanlines on
  lines: f32,        // scanlines per frame
  strength: f32,
  beam: f32,         // beam width as a share of the line pitch
  interlace: f32,    // 1: interlaced fields
  persistence: f32,  // brightness of the field not being drawn
  field: f32,        // 0 or 1: the field this refresh draws
  crt: f32,          // 1: CRT glass on
  curvature: f32,
  corners: f32,      // corner radius as a share of the height
  edge: f32,
  glow: f32,
  glare: f32,
  bloom: f32,        // 1: bloom on
  bloomIntensity: f32,
  _pad0: f32,
  _pad1: f32,
}

@group(0) @binding(0) var picture: texture_2d<f32>;
@group(0) @binding(1) var glowTexture: texture_2d<f32>;
@group(0) @binding(2) var bilinear: sampler;
@group(0) @binding(3) var<uniform> sc: Screen;
@group(0) @binding(4) var bloomTexture: texture_2d<f32>;

@vertex
fn vertexMain(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

// Catmull-Rom interpolation of the picture from nine bilinear taps.
fn catmullRom(uv: vec2f) -> vec3f {
  let size = vec2f(textureDimensions(picture));
  let p = uv * size;
  let p1 = floor(p - 0.5) + 0.5;
  let f = p - p1;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let t0 = (p1 - 1.0) / size;
  let t3 = (p1 + 2.0) / size;
  let t12 = (p1 + w2 / w12) / size;
  var c = vec3f(0.0);
  c += textureSampleLevel(picture, bilinear, vec2f(t0.x, t0.y), 0.0).rgb * w0.x * w0.y;
  c += textureSampleLevel(picture, bilinear, vec2f(t12.x, t0.y), 0.0).rgb * w12.x * w0.y;
  c += textureSampleLevel(picture, bilinear, vec2f(t3.x, t0.y), 0.0).rgb * w3.x * w0.y;
  c += textureSampleLevel(picture, bilinear, vec2f(t0.x, t12.y), 0.0).rgb * w0.x * w12.y;
  c += textureSampleLevel(picture, bilinear, vec2f(t12.x, t12.y), 0.0).rgb * w12.x * w12.y;
  c += textureSampleLevel(picture, bilinear, vec2f(t3.x, t12.y), 0.0).rgb * w3.x * w12.y;
  c += textureSampleLevel(picture, bilinear, vec2f(t0.x, t3.y), 0.0).rgb * w0.x * w3.y;
  c += textureSampleLevel(picture, bilinear, vec2f(t12.x, t3.y), 0.0).rgb * w12.x * w3.y;
  c += textureSampleLevel(picture, bilinear, vec2f(t3.x, t3.y), 0.0).rgb * w3.x * w3.y;
  return c;
}

// Winitzki's approximation, error below 1.3e-4.
fn erf(x: f32) -> f32 {
  let x2 = x * x;
  let t = x2 * (1.2732395 + 0.147 * x2) / (1.0 + 0.147 * x2);
  return sign(x) * sqrt(1.0 - exp(-t));
}

// Mean light of the beams over a pixel spanning [y0, y1] in line units, relative to an even field:
// a Gaussian beam of width sigma on each line, the field not being drawn at `persistence`.
fn beams(y0: f32, y1: f32, sigma: f32) -> f32 {
  let k = 0.70710678 / sigma;
  let first = i32(floor(y0 - 3.0 * sigma));
  let last = min(i32(floor(y1 + 3.0 * sigma)), first + 12);
  var sum = 0.0;
  for (var j = first; j <= last; j++) {
    let center = f32(j) + 0.5;
    var w = 1.0;
    if (sc.interlace > 0.5 && (j & 1) != i32(sc.field)) {
      w = sc.persistence;
    }
    sum += w * 0.5 * (erf((y1 - center) * k) - erf((y0 - center) * k));
  }
  var norm = 1.0;
  if (sc.interlace > 0.5) {
    norm = 2.0 / (1.0 + sc.persistence);
  }
  return sum / max(y1 - y0, 1e-6) * norm;
}

@fragment
fn screenMain(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  if (sc.direct > 0.5) {
    return vec4f(textureLoad(picture, vec2i(pos.xy), 0).rgb, 1.0);
  }
  let screenUv = pos.xy / sc.outSize;
  var uv = screenUv;
  var shown = 1.0;
  if (sc.crt > 0.5 && sc.curvature > 0.0) {
    // Barrel on the curved face: distance measured on the 4:3 screen (1 at the corners), scaled so
    // the middle of each edge stays put and the corners fall away.
    let q = screenUv * 2.0 - 1.0;
    let r2 = (16.0 * q.x * q.x + 9.0 * q.y * q.y) / 25.0;
    let warped = q * (1.0 + sc.curvature * r2) / (1.0 + sc.curvature * vec2f(0.64, 0.36));
    uv = warped * 0.5 + 0.5;
    let inside = (1.0 - abs(warped)) * 0.5 * sc.outSize;
    shown = clamp(min(inside.x, inside.y) + 0.5, 0.0, 1.0);
  }
  let color = clamp(catmullRom(uv), vec3f(0.0), vec3f(1.0));
  if (sc.scanlines < 0.5 && sc.crt < 0.5 && sc.bloom < 0.5) {
    return vec4f(color, 1.0);
  }
  var light = pow(color, vec3f(2.2));
  if (sc.scanlines > 0.5) {
    let perPx = sc.lines / sc.outSize.y;
    let fade = 1.0 - smoothstep(0.4, 0.8, perPx);
    if (fade > 0.0) {
      let y = uv.y * sc.lines;
      // Brighter lines draw a wider beam.
      let luma = dot(color, vec3f(0.299, 0.587, 0.114));
      let sigma = 0.5 * sc.beam * (0.75 + 0.5 * luma);
      let m = beams(y - 0.5 * perPx, y + 0.5 * perPx, sigma);
      light *= mix(1.0, m, sc.strength * fade);
    }
  }
  if (sc.bloom > 0.5) {
    light += sc.bloomIntensity * textureSampleLevel(bloomTexture, bilinear, uv, 0.0).rgb;
  }
  if (sc.crt > 0.5) {
    if (sc.glow > 0.0) {
      light += sc.glow * textureSampleLevel(glowTexture, bilinear, uv, 0.0).rgb;
    }
    if (sc.edge > 0.0) {
      let e = 16.0 * uv.x * uv.y * (1.0 - uv.x) * (1.0 - uv.y);
      light *= pow(clamp(e, 0.0, 1.0), 0.5 * sc.edge);
    }
    light *= shown;
    // A soft reflection on the glass, high on the left.
    let g = (screenUv - vec2f(0.28, 0.22)) * vec2f(1.3333, 1.0);
    light += vec3f(sc.glare * exp(-dot(g, g) / 0.08));
    // The bezel's opening, with rounded corners.
    let halfSize = 0.5 * sc.outSize;
    let radius = sc.corners * sc.outSize.y;
    let d = abs(pos.xy - halfSize) - (halfSize - radius);
    let dist = length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0) - radius;
    light *= clamp(0.5 - dist, 0.0, 1.0);
  } else {
    light *= shown;
  }
  return vec4f(pow(clamp(light, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2)), 1.0);
}
