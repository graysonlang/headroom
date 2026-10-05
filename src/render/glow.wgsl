// Glow and bloom: soft copies of the picture in linear light, blurred separably at a reduced
// resolution. Glow reads the composed R'G'B' picture. Bloom reads the sharp lines (their Y'CbCr over
// the field, with the hot cores), so how much light blooms depends on how bright the lines are, not
// on how soft the transfer draws them, and keeps only the light above a threshold (soft knee). The
// horizontal pass linearizes and averages the rows its output texel covers. Wide blurs step through
// the input with a stride, which bilinear taps keep smooth.

struct Glow {
  direction: vec2f,  // (1, 0) or (0, 1)
  outSize: vec2f,    // this pass's output size in px
  sigma: f32,        // in texels of this pass's input
  linearize: f32,    // 1 on the first pass
  threshold: f32,    // > 0: bloom's bright pass, on the brightest channel in linear light
  spread: f32,       // rows above and below to average, in input texels (first pass)
  field: vec4f,      // w = 1: the source is the sharp image, xyz the field's Y'CbCr to add
}

@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var bilinear: sampler;
@group(0) @binding(2) var<uniform> g: Glow;

@vertex
fn vertexMain(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

fn toRgb(ycc: vec3f) -> vec3f {
  let y = 1.164 * (ycc.x - 16.0);
  let cb = ycc.y - 128.0;
  let cr = ycc.z - 128.0;
  return clamp(vec3f(y + 1.596 * cr, y - 0.392 * cb - 0.813 * cr, y + 2.017 * cb) / 255.0, vec3f(0.0), vec3f(1.0));
}

fn tap(uv: vec2f) -> vec3f {
  let raw = textureSampleLevel(source, bilinear, uv, 0.0);
  var s = raw.rgb;
  if (g.field.w > 0.5) {
    s = toRgb(g.field.xyz + raw.xyz + vec3f(raw.w, 0.0, 0.0));
  }
  if (g.linearize > 0.5) {
    s = pow(s, vec3f(2.2));
    if (g.threshold > 0.0) {
      let bright = max(s.r, max(s.g, s.b));
      let knee = 0.5 * g.threshold;
      let soft = clamp(bright - g.threshold + knee, 0.0, 2.0 * knee);
      let kept = max(soft * soft / (4.0 * knee), bright - g.threshold);
      s *= kept / max(bright, 1e-4);
    }
  }
  return s;
}

@fragment
fn glowMain(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = pos.xy / g.outSize;
  let texel = 1.0 / vec2f(textureDimensions(source));
  let step = g.direction * texel;
  let across = vec2f(g.direction.y, g.direction.x) * texel * g.spread;
  let sigma = max(g.sigma, 0.25);
  let stride = max(1.0, sigma / 16.0);
  let r = i32(ceil(3.0 * sigma / stride));
  var sum = vec3f(0.0);
  var total = 0.0;
  for (var i = -r; i <= r; i++) {
    let t = f32(i) * stride;
    let w = exp(-0.5 * t * t / (sigma * sigma));
    var s: vec3f;
    if (g.spread > 0.0) {
      s = 0.5 * (tap(uv + step * t - across) + tap(uv + step * t + across));
    } else {
      s = tap(uv + step * t);
    }
    sum += w * s;
    total += w;
  }
  return vec4f(sum / total, 1.0);
}
