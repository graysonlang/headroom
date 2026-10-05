// The look: how the lines are drawn and how the analog transfer softens them (data/look.json,
// matched to the original), as live renderer options, plus extra effects the match leaves out:
// line shading, PAL composite artifacts, tape noise, scanlines, interlace and CRT glass. Every part
// can be switched off; "Matched" is the matched look alone, "Clean" drops all of the analog parts
// and "CRT" adds the extra effects to the matched look.
//
// Lengths are in source pixels (960x720); the renderer scales them to its output resolution.

export interface LookData {
  width: number;
  cap: number;
  depth_start: number;
  depth_end: number;
  depth_floor: number;
  diagonal: number;
  vertical: number;
  vignette_x: number;
  vignette_y: number;
  vignette_tilt: number;
  luma_core: number[];
  luma_skirt: number;
  luma_skirt_share: number;
  echo_gain: number;
  echo_offset: number;
  chroma_blur: number[];
  chroma_smear: number;
  chroma_shift: number;
  field_ycbcr: number[];
  colors: Record<string, number[]>;
  floor_pitch: number;
}

export type YCbCr = [number, number, number];

export interface LookOptions {
  width: number;
  cap: number;
  floorOver: boolean;
  depthCue: boolean;
  depthStart: number;
  depthEnd: number;
  depthFloor: number;
  angleDimming: boolean;
  diagonal: number;
  vertical: number;
  vignette: boolean;
  vignetteX: number;
  vignetteY: number;
  vignetteTilt: number;
  softness: boolean;
  lumaCoreX: number;
  lumaCoreY: number;
  lumaSkirt: number;
  lumaSkirtShare: number;
  echo: boolean;
  echoGain: number;
  echoOffset: number;
  chromaBlur: boolean;
  chromaBlurX: number;
  chromaBlurY: number;
  chromaSmear: boolean;
  chromaSmearPx: number;
  chromaShift: boolean;
  chromaShiftPx: number;
  field: YCbCr;
  magenta: YCbCr;
  green: YCbCr;
  yellow: YCbCr;
  /** The field's brightness: 0 is black (for compositing), 1 the matched field, 2 twice as far. */
  background: number;
  /** Line cross-section (1 - u^2)^roundness: 0 is flat, 0.5 a lit cylinder, 2 a narrow beam. */
  roundness: number;
  /** White-hot core along each line, 0 to 1, and its width as a share of the line width. */
  hotCore: number;
  coreWidth: number;
  /** PAL composite artifacts: chroma left in luma (dot crawl) and luma decoded as chroma. */
  pal: boolean;
  dotCrawl: number;
  crossColor: number;
  /** Tape noise: luma and chroma noise (8-bit levels), grain length and line jitter (px). */
  noise: boolean;
  noiseLuma: number;
  noiseChroma: number;
  grain: number;
  jitter: number;
  /** Scanlines: beams per frame, how dark the gaps get, and beam width as a share of the pitch. */
  scanlines: boolean;
  scanlineCount: number;
  scanlineStrength: number;
  beamWidth: number;
  /** Interlace: alternate fields each display refresh; the other field glows at `persistence`. */
  interlace: boolean;
  persistence: number;
  /** CRT glass: tube curvature, rounded corners, darker edges, phosphor glow and a faint glare. */
  crt: boolean;
  curvature: number;
  corners: number;
  edgeDarkening: number;
  glow: number;
  glowRadius: number;
  glare: number;
  /** Bloom: light above a threshold (linear, 0 to 1) spread wide (px) and added back. */
  bloom: boolean;
  bloomIntensity: number;
  bloomRadius: number;
  bloomThreshold: number;
}

function ycbcr(v: readonly number[] | undefined, fallback: YCbCr): YCbCr {
  return v && v.length >= 3 ? [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0] : fallback;
}

/** The extra effects, all off; their values are the CRT preset's, ready when switched on. */
const EXTRAS_OFF = {
  roundness: 0,
  hotCore: 0,
  coreWidth: 0.35,
  pal: false,
  dotCrawl: 1,
  crossColor: 1,
  noise: false,
  noiseLuma: 2.5,
  noiseChroma: 2,
  grain: 1.2,
  jitter: 0.15,
  scanlines: false,
  scanlineCount: 576,
  scanlineStrength: 0.6,
  beamWidth: 0.6,
  interlace: false,
  persistence: 0.5,
  crt: false,
  curvature: 0.06,
  corners: 0.05,
  edgeDarkening: 0.25,
  glow: 0.12,
  glowRadius: 4,
  glare: 0.004,
  bloom: false,
  bloomIntensity: 0.35,
  bloomRadius: 4,
  bloomThreshold: 0.6,
} satisfies Partial<LookOptions>;

export function matchedOptions(look: LookData): LookOptions {
  return {
    width: look.width,
    cap: look.cap,
    floorOver: true,
    depthCue: true,
    depthStart: look.depth_start,
    depthEnd: look.depth_end,
    depthFloor: look.depth_floor,
    angleDimming: true,
    diagonal: look.diagonal,
    vertical: look.vertical,
    vignette: true,
    vignetteX: look.vignette_x,
    vignetteY: look.vignette_y,
    vignetteTilt: look.vignette_tilt,
    softness: true,
    lumaCoreX: look.luma_core[0] ?? 0,
    lumaCoreY: look.luma_core[1] ?? 0,
    lumaSkirt: look.luma_skirt,
    lumaSkirtShare: look.luma_skirt_share,
    echo: true,
    echoGain: look.echo_gain,
    echoOffset: look.echo_offset,
    chromaBlur: true,
    chromaBlurX: look.chroma_blur[0] ?? 0,
    chromaBlurY: look.chroma_blur[1] ?? 0,
    chromaSmear: true,
    chromaSmearPx: look.chroma_smear,
    chromaShift: true,
    chromaShiftPx: look.chroma_shift,
    field: ycbcr(look.field_ycbcr, [16, 128, 128]),
    magenta: ycbcr(look.colors.magenta, [170, 135, 180]),
    green: ycbcr(look.colors.green, [160, 122, 42]),
    yellow: ycbcr(look.colors.yellow, [227, 30, 147]),
    background: 1,
    ...EXTRAS_OFF,
  };
}

const BLACK: YCbCr = [16, 128, 128];

/** The field as drawn: the matched field scaled toward or past black by `background`. */
export function fieldColor(o: LookOptions): YCbCr {
  const b = o.background;
  if (b === 1) return o.field;
  return [0, 1, 2].map(i => (BLACK[i] ?? 0) + b * ((o.field[i] ?? 0) - (BLACK[i] ?? 0))) as YCbCr;
}

/**
 * The matched geometry and colors with every analog part switched off, for compositing: on black,
 * with the lines adding (no floor lines over walls) and shaded as rounded beams with hot cores.
 */
export function cleanOptions(look: LookData): LookOptions {
  return {
    ...matchedOptions(look),
    depthCue: false,
    angleDimming: false,
    vignette: false,
    softness: false,
    echo: false,
    chromaBlur: false,
    chromaSmear: false,
    chromaShift: false,
    background: 0,
    floorOver: false,
    roundness: 1,
    hotCore: 1,
    coreWidth: 1,
  };
}

/** The matched look with the extra effects on: shaded lines, PAL, noise, scanlines and glass. */
export function crtOptions(look: LookData): LookOptions {
  return {
    ...matchedOptions(look),
    roundness: 0.5,
    hotCore: 0.3,
    pal: true,
    noise: true,
    scanlines: true,
    crt: true,
  };
}

export interface Preset {
  id: string;
  label: string;
  options: (look: LookData) => LookOptions;
}

export const PRESETS: readonly Preset[] = [
  { id: 'matched', label: 'Matched', options: matchedOptions },
  { id: 'clean', label: 'Clean', options: cleanOptions },
  { id: 'crt', label: 'CRT', options: crtOptions },
];

/** A preset by id, or the matched look. */
export function presetOptions(look: LookData, id: string | null | undefined): LookOptions {
  return (PRESETS.find(p => p.id === id) ?? PRESETS[0])?.options(look) ?? matchedOptions(look);
}

/** Whether two sets of options are the same, setting for setting. */
export function sameOptions(a: LookOptions, b: LookOptions): boolean {
  return (Object.keys(a) as (keyof LookOptions)[]).every(key => {
    const x = a[key];
    const y = b[key];
    return Array.isArray(x) && Array.isArray(y)
      ? x.length === y.length && x.every((v, i) => v === y[i])
      : x === y;
  });
}

const LOOK_FILE = 'headroom-look';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The parameters as a saved file: JSON with every option, tagged with what it holds. */
export function lookToJson(o: LookOptions): string {
  return `${JSON.stringify({ format: LOOK_FILE, version: 1, options: o }, null, 2)}\n`;
}

/**
 * Parameters from a saved file, or from a bare object of options. Options the file leaves out come
 * from `base` and unknown keys are skipped, but a known option of the wrong type is an error.
 */
export function lookFromJson(text: string, base: LookOptions): LookOptions {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('the file is not JSON.');
  }
  const source = isRecord(data) && isRecord(data.options) ? data.options : data;
  if (!isRecord(source)) throw new Error('the file holds no parameters.');
  const out: Record<string, unknown> = { ...base };
  let found = 0;
  for (const [key, current] of Object.entries(base) as [string, LookOptions[keyof LookOptions]][]) {
    if (!(key in source)) continue;
    const value = source[key];
    const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
    const ok =
      typeof current === 'number'
        ? finite(value)
        : typeof current === 'boolean'
          ? typeof value === 'boolean'
          : Array.isArray(value) && value.length === current.length && value.every(finite);
    if (!ok) throw new Error(`"${key}" has the wrong type.`);
    out[key] = Array.isArray(value) ? [...value] : value;
    found++;
  }
  if (!found) throw new Error('the file holds no parameters.');
  return out as unknown as LookOptions;
}

/** A 1-D kernel: out[x] = sum over i of weights[i] * in[x + start + i]. */
export interface Kernel {
  start: number;
  weights: number[];
}

const DELTA: Kernel = { start: 0, weights: [1] };

export function gaussian(sigma: number): Kernel {
  if (!(sigma > 0.05)) return DELTA;
  const r = Math.ceil(4 * sigma);
  const w: number[] = [];
  for (let i = -r; i <= r; i++) w.push(Math.exp((-0.5 * i * i) / (sigma * sigma)));
  const sum = w.reduce((a, b) => a + b, 0);
  return { start: -r, weights: w.map(x => x / sum) };
}

/** One-sided exponential to the right (content trails rightward), mean delay about tau px. */
export function smear(tau: number): Kernel {
  if (!(tau > 0.05)) return DELTA;
  const a = Math.exp(-1 / tau);
  const n = Math.ceil(10 * tau);
  const w: number[] = [];
  for (let i = 0; i <= n; i++) w.push((1 - a) * a ** i);
  const sum = w.reduce((x, y) => x + y, 0);
  // Taps reach back to the left: out[x] gets in[x - i].
  return { start: -n, weights: w.reverse().map(x => x / sum) };
}

/** Content moved right by dx px with linear interpolation. */
export function shift(dx: number): Kernel {
  if (Math.abs(dx) < 1e-9) return DELTA;
  const n = Math.floor(dx);
  const t = dx - n;
  if (t < 1e-9) return { start: -n, weights: [1] };
  return { start: -n - 1, weights: [t, 1 - t] };
}

export function convolve(a: Kernel, b: Kernel): Kernel {
  const w = new Array(a.weights.length + b.weights.length - 1).fill(0) as number[];
  a.weights.forEach((x, i) => {
    b.weights.forEach((y, j) => {
      w[i + j] = (w[i + j] ?? 0) + x * y;
    });
  });
  return { start: a.start + b.start, weights: w };
}

export function scaleKernel(k: Kernel, s: number): Kernel {
  return { start: k.start, weights: k.weights.map(x => x * s) };
}

export interface TransferKernels {
  /** Horizontal pass: luma core, luma skirt, chroma. */
  lumaCoreX: Kernel;
  lumaSkirtX: Kernel;
  chromaX: Kernel;
  /** Vertical pass: luma core and skirt with their shares folded in, chroma. */
  lumaCoreY: Kernel;
  lumaSkirtY: Kernel;
  chromaY: Kernel;
  echoGain: number;
  echoOffset: number;
}

/** Kernels of the analog transfer at `scale` output px per source px. */
export function transferKernels(o: LookOptions, scale: number): TransferKernels {
  const share = o.softness ? o.lumaSkirtShare : 0;
  const coreX = o.softness ? gaussian(o.lumaCoreX * scale) : DELTA;
  const coreY = o.softness ? gaussian(o.lumaCoreY * scale) : DELTA;
  const skirt = o.softness ? gaussian(o.lumaSkirt * scale) : DELTA;
  let chromaX = o.chromaBlur ? gaussian(o.chromaBlurX * scale) : DELTA;
  if (o.chromaSmear) chromaX = convolve(chromaX, smear(o.chromaSmearPx * scale));
  if (o.chromaShift) chromaX = convolve(chromaX, shift(o.chromaShiftPx * scale));
  const chromaY = o.chromaBlur ? gaussian(o.chromaBlurY * scale) : DELTA;
  return {
    lumaCoreX: coreX,
    lumaSkirtX: skirt,
    chromaX,
    lumaCoreY: scaleKernel(coreY, 1 - share),
    lumaSkirtY: scaleKernel(skirt, share),
    chromaY,
    echoGain: o.echo ? o.echoGain : 0,
    echoOffset: o.echo ? o.echoOffset * scale : 0,
  };
}

/**
 * Pack kernels that run in one pass into a shared tap range: per tap one vec4 of weights
 * (unused lanes zero). Returns the first offset and the flat weights.
 */
export function packKernels(kernels: readonly Kernel[]): {
  start: number;
  taps: Float32Array<ArrayBuffer>;
} {
  const start = Math.min(...kernels.map(k => k.start));
  const end = Math.max(...kernels.map(k => k.start + k.weights.length));
  const n = end - start;
  const taps = new Float32Array(n * 4);
  kernels.forEach((k, lane) => {
    k.weights.forEach((w, i) => {
      taps[(k.start - start + i) * 4 + lane] = w;
    });
  });
  return { start, taps };
}
