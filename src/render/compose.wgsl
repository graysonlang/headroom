// Compose: the transferred image (excess over the field, Y'CbCr) with the luma echo and the field
// added back, the lines' hot cores (unsoftened, as the display's beam draws them), and the signal
// chain's optional damage -- PAL composite artifacts and tape noise -- then BT.601 limited range to
// R'G'B'. Runs at the signal resolution (`scale` px per source px).
//
// PAL is modelled on the sharp image, before the transfer softens it: the encoder band-limits
// chroma and puts it on a 4.43 MHz subcarrier whose phase steps 0.7516 cycles a line and 0.75 a
// frame (the four-frame sequence), with the V axis switched every line. The decoder separates luma
// with a trap at the subcarrier, which leaves chroma that changes along the line in luma (dot crawl),
// and demodulates chroma over two subcarrier cycles, averaged with the line before through the PAL
// delay line, which turns fine luma detail into false color (cross color).

struct Compose {
  field: vec4f,      // xyz: the field's Y'CbCr
  echoGain: f32,
  echoOffset: f32,   // signal px
  scale: f32,        // signal px per source px
  frame: f32,        // whole loop frame, for the subcarrier phase and the noise
  pal: f32,          // 1: composite artifacts on
  dotCrawl: f32,
  crossColor: f32,
  noise: f32,        // 1: tape noise on
  noiseLuma: f32,    // 8-bit levels
  noiseChroma: f32,
  grain: f32,        // signal px
  jitter: f32,       // signal px
  hotCore: f32,      // > 0: add the sharp image's hot cores
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
}

@group(0) @binding(0) var transferred: texture_2d<f32>;
@group(0) @binding(1) var sharp: texture_2d<f32>;
@group(0) @binding(2) var bilinear: sampler;
@group(0) @binding(3) var<uniform> c: Compose;

const LINES: f32 = 576.0;        // PAL active lines per frame
const SUBCARRIER: f32 = 4.164;   // subcarrier period in source px: 230.5 cycles in 52 us over 960 px
const TAU: f32 = 6.2831853;

@vertex
fn vertexMain(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

fn load(x: i32, y: i32) -> vec4f {
  let size = vec2i(textureDimensions(transferred));
  return textureLoad(transferred, clamp(vec2i(x, y), vec2i(0), size - 1), 0);
}

// The transferred image at pixel index x (fractional) on row y: linear, exact at whole pixels.
fn transferredAt(x: f32, y: i32) -> vec4f {
  let x0 = floor(x);
  let t = x - x0;
  let a = load(i32(x0), y);
  if (t == 0.0) {
    return a;
  }
  return mix(a, load(i32(x0) + 1, y), t);
}

// The hot core's extra luma (the sharp image's alpha) at pixel index x on row y.
fn coreAt(x: f32, y: i32) -> f32 {
  let size = vec2i(textureDimensions(sharp));
  let x0 = floor(x);
  let t = x - x0;
  let i = clamp(vec2i(i32(x0), y), vec2i(0), size - 1);
  let j = clamp(vec2i(i32(x0) + 1, y), vec2i(0), size - 1);
  return mix(textureLoad(sharp, i, 0).w, textureLoad(sharp, j, 0).w, t);
}

// The sharp image (absolute Y'CbCr) at a point in signal px.
fn sharpAt(p: vec2f) -> vec3f {
  let size = vec2f(textureDimensions(sharp));
  return c.field.xyz + textureSampleLevel(sharp, bilinear, p / size, 0.0).xyz;
}

// PAL U and V (in luma units, Y' from 0 to 1) of a Y'CbCr color.
fn uv(ycc: vec3f) -> vec2f {
  return vec2f(0.874, 1.230) * (ycc.yz - 128.0) / 224.0;
}

// Chroma as the encoder passes it: band-limited along the line (binomial, sigma d).
fn encodedUv(x: f32, y: f32, d: f32) -> vec2f {
  var sum = 6.0 * uv(sharpAt(vec2f(x, y)));
  sum += 4.0 * (uv(sharpAt(vec2f(x - d, y))) + uv(sharpAt(vec2f(x + d, y))));
  sum += uv(sharpAt(vec2f(x - 2.0 * d, y))) + uv(sharpAt(vec2f(x + 2.0 * d, y)));
  return sum / 16.0;
}

// Luma demodulated as chroma on one line: (U, V) over two subcarrier cycles at x, with the line's
// phase at x and its V switch.
fn crossColorAt(x: f32, y: f32, phase: f32, vswitch: f32, period: f32) -> vec2f {
  var u = 0.0;
  var v = 0.0;
  for (var k = 0; k < 8; k++) {
    let o = (f32(k) - 3.5) * 0.25 * period;
    let w = (4.0 - abs(f32(k) - 3.5)) / 16.0;
    let luma = (sharpAt(vec2f(x + o, y)).x - 16.0) / 219.0;
    let p = phase + TAU * o / period;
    u += w * luma * sin(p);
    v += w * luma * cos(p);
  }
  return 2.0 * vec2f(u, vswitch * v);
}

fn hash(x: u32) -> u32 {
  let v = x * 747796405u + 2891336453u;
  let w = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u;
  return (w >> 22u) ^ w;
}

fn rand(a: u32, b: u32, k: u32) -> f32 {
  return f32(hash(a ^ hash(b ^ hash(k)))) * (1.0 / 4294967296.0);
}

// Roughly normal, unit variance.
fn gauss(a: u32, b: u32, k: u32) -> f32 {
  let s = rand(a, b, k) + rand(a, b, k + 101u) + rand(a, b, k + 202u) + rand(a, b, k + 303u);
  return (s - 2.0) * 1.7320508;
}

// Smooth noise along a line with unit variance: x in grain cells, one stream per (line, frame, k).
fn lineNoise(x: f32, line: u32, frame: u32, k: u32) -> f32 {
  let cell = floor(x);
  let t = x - cell;
  let s = t * t * (3.0 - 2.0 * t);
  let i = u32(i32(cell) + 65536);
  let a = gauss(i, line * 4099u + frame, k);
  let b = gauss(i + 1u, line * 4099u + frame, k);
  return mix(a, b, s) / sqrt((1.0 - s) * (1.0 - s) + s * s);
}

fn toRgb(ycc: vec3f) -> vec3f {
  let y = 1.164 * (ycc.x - 16.0);
  let cb = ycc.y - 128.0;
  let cr = ycc.z - 128.0;
  return clamp(vec3f(y + 1.596 * cr, y - 0.392 * cb - 0.813 * cr, y + 2.017 * cb) / 255.0, vec3f(0.0), vec3f(1.0));
}

@fragment
fn composeMain(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(transferred));
  let row = i32(pos.y);
  let frame = u32(max(c.frame, 0.0));
  // TV line under this pixel, top to bottom.
  let lineHeight = size.y / LINES;
  let line = u32(clamp(floor(pos.y / lineHeight), 0.0, LINES - 1.0));
  // Timebase jitter: each line lands a little left or right, wandering over a few lines.
  var slip = 0.0;
  if (c.noise > 0.5 && c.jitter > 0.0) {
    let wander = lineNoise(f32(line) / 6.0, 0u, frame, 7u);
    let fine = gauss(line, frame, 9u);
    slip = c.jitter * (0.8 * wander + 0.3 * fine);
  }
  let x = pos.x - 0.5 + slip;
  let here = transferredAt(x, row);
  let echo = transferredAt(x - c.echoOffset, row).x;
  var ycc = c.field.xyz + vec3f(here.x + c.echoGain * echo, here.y, here.z);
  if (c.hotCore > 0.0) {
    ycc.x += coreAt(x, row);
  }

  if (c.pal > 0.5) {
    let period = SUBCARRIER * c.scale;
    let y = (f32(line) + 0.5) * lineHeight;
    let xs = x + 0.5;
    // Subcarrier phase at the line's start: 283.7516 cycles a line in transmission order, the
    // second field starting 312.5 lines after the first, and 0.75 cycles more each frame.
    let odd = (line & 1u) == 1u;
    let pair = line >> 1u;
    let start = fract(0.7516 * f32(pair) + select(0.0, 0.375, odd) + 0.75 * f32(frame % 4u));
    let lineNo = select(pair, 313u + pair, odd);
    let vswitch = select(1.0, -1.0, ((lineNo + frame) & 1u) == 1u);
    let phase = TAU * (start + xs / period);
    // Dot crawl: the trap [1, 2, 1] / 4 at half-period spacing passes the modulated chroma's second
    // difference, back on the subcarrier.
    let d = 1.5 * c.scale;
    let h = 0.5 * period;
    let curve = encodedUv(xs - h, y, d) + encodedUv(xs + h, y, d) - 2.0 * encodedUv(xs, y, d);
    let residual = -0.25 * (curve.x * sin(phase) + vswitch * curve.y * cos(phase));
    ycc.x += c.dotCrawl * 219.0 * residual;
    // Cross color, through the delay line: this line and the one before it in the same field (two
    // lines up, 0.7516 cycles earlier, V switched the other way).
    let before = max(y - 2.0 * lineHeight, 0.5 * lineHeight);
    let phaseBefore = phase - TAU * 0.7516;
    let cross = 0.5 * (crossColorAt(xs, y, phase, vswitch, period) + crossColorAt(xs, before, phaseBefore, -vswitch, period));
    ycc.y += c.crossColor * 224.0 * cross.x / 0.874;
    ycc.z += c.crossColor * 224.0 * cross.y / 1.230;
  }

  if (c.noise > 0.5) {
    let g = pos.x / max(c.grain, 0.25);
    ycc.x += c.noiseLuma * lineNoise(g, line, frame, 11u);
    ycc.y += c.noiseChroma * lineNoise(g / 3.0, line, frame, 12u);
    ycc.z += c.noiseChroma * lineNoise(g / 3.0, line, frame, 13u);
  }
  return vec4f(toRgb(ycc), 1.0);
}
