// The analog transfer as separable passes over the sharp image's excess over the field (Y'CbCr):
//   horizontal: luma core and skirt (lanes x, y) and chroma (lane z: Gaussian, one-sided smear, shift);
//   vertical:   luma core and skirt with their shares folded in, chroma.
// The compose pass adds the echo and the field back.

struct Taps {
  start: i32,
  count: i32,
  _pad0: i32,
  _pad1: i32,
}

@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var<storage, read> weights: array<vec4f>;
@group(0) @binding(2) var<uniform> taps: Taps;

@vertex
fn vertexMain(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

fn texel(p: vec2i) -> vec4f {
  let size = vec2i(textureDimensions(source));
  return textureLoad(source, clamp(p, vec2i(0), size - 1), 0);
}

@fragment
fn horizontalMain(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  var out = vec4f(0.0);
  for (var i = 0; i < taps.count; i++) {
    let w = weights[i];
    let s = texel(p + vec2i(taps.start + i, 0));
    out += vec4f(w.x * s.x, w.y * s.x, w.z * s.y, w.z * s.z);
  }
  return out;
}

@fragment
fn verticalMain(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  var out = vec4f(0.0, 0.0, 0.0, 1.0);
  for (var i = 0; i < taps.count; i++) {
    let w = weights[i];
    let s = texel(p + vec2i(0, taps.start + i));
    out.x += w.x * s.x + w.y * s.y;
    out.y += w.z * s.z;
    out.z += w.z * s.w;
  }
  return out;
}
