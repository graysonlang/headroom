import backgroundShader from './background.wgsl';
import composeShader from './compose.wgsl';
import glowShader from './glow.wgsl';
import screenShader from './screen.wgsl';
import transferShader from './transfer.wgsl';
import { cgTimeAt, frameCamera, LOOP_FRAMES, rayMatrix, SOURCE_WIDTH } from '../frames.js';
import { planeTerms } from '../geometry.js';
import {
  fieldColor,
  type Kernel,
  type LookOptions,
  packKernels,
  transferKernels,
} from '../look.js';
import type { Program, ProgramData } from '../program.js';
import type { Warp } from '../warp.js';

export interface RenderInputs {
  program: Program;
  data: ProgramData;
  warp: Warp;
}

export interface Capture {
  width: number;
  height: number;
  /** RGBA, 8 bits per channel, rows top to bottom, tightly packed. */
  rgba: Uint8Array;
}

/** Output size and the size the signal path ran at (they differ when a soft look is upsampled). */
export interface Sizes {
  output: [number, number];
  signal: [number, number];
}

/** Offscreen pixels while they are mapped: RGBA rows top to bottom, `stride` bytes apart. */
export type ReadPixels<T> = (
  pixels: Uint8Array,
  stride: number,
  width: number,
  height: number,
) => T;

export interface Renderer {
  /**
   * Draw a (possibly fractional) loop frame to the canvas; integer frames are the source's frames.
   * `field` (0 or 1) is the interlaced field this refresh draws.
   */
  draw(frame: number, options: LookOptions, field?: number): Sizes | undefined;
  /**
   * Render a frame offscreen at the given width (4:3) and hand its pixels to `use`, which must not
   * keep them: they are only mapped during the call. Offscreen renders run one at a time and reuse
   * their output and readback buffers, so a movie export does not allocate per frame.
   */
  read<T>(
    frame: number,
    options: LookOptions,
    width: number,
    field: number,
    use: ReadPixels<T>,
  ): Promise<T>;
  /** Render a frame offscreen at the given width (4:3; default 960x720) and read it back. */
  capture(frame: number, options: LookOptions, width?: number, field?: number): Promise<Capture>;
  dispose(): void;
}

const FRAME_FLOATS = 100;
const COMPOSE_FLOATS = 20;
const GLOW_FLOATS = 12;
const SCREEN_FLOATS = 20;
const MAX_TAPS = 512;
const INTERMEDIATE: GPUTextureFormat = 'rgba16float';
const CAPTURE_FORMAT: GPUTextureFormat = 'rgba8unorm';

/**
 * Signal-path resolution in px per source px. Sharp lines want the output resolution; a soft
 * transfer needs no more than puts its narrowest blur at 1.5 px, and the screen pass upsamples the
 * rest of the way (the matched look runs at 960x720 at any output size). At most 2, which bounds the
 * transfer's cost: its kernels grow with the resolution.
 */
export function signalScale(outputScale: number, o: LookOptions): number {
  let s = outputScale;
  if (o.softness) {
    const sigma = Math.min(o.lumaCoreX, o.lumaCoreY);
    s = Math.min(s, Math.max(1, 1.5 / Math.max(sigma, 0.05)));
  }
  return Math.min(s, 2);
}

/**
 * Bloom runs at a full, half or quarter of the signal resolution: as coarse as its blur (sigma in
 * signal px) allows, so small radii stay sharp and large ones stay cheap.
 */
export function bloomDivisor(sigma: number): 1 | 2 | 4 {
  return sigma >= 8 ? 4 : sigma >= 4 ? 2 : 1;
}

/**
 * Bloom's blur across and down in source px. It spreads the sharp lines' bright light, so it also
 * takes the luma softness: a bloom is never sharper than the lines it comes from.
 */
export function bloomSigma(o: LookOptions): [number, number] {
  const soft = o.softness ? [o.lumaCoreX, o.lumaCoreY] : [0, 0];
  return [Math.hypot(o.bloomRadius, soft[0] ?? 0), Math.hypot(o.bloomRadius, soft[1] ?? 0)];
}

interface Target {
  output: [number, number];
  signal: [number, number];
  scale: number;
  glowSize: [number, number];
  bloomSize: [number, number];
  bloomDivisor: 1 | 2 | 4;
  textures: GPUTexture[];
  buffers: GPUBuffer[];
  frame: GPUBuffer;
  compose: GPUBuffer;
  glowH: GPUBuffer;
  glowV: GPUBuffer;
  bloomH: GPUBuffer;
  bloomV: GPUBuffer;
  screen: GPUBuffer;
  hTaps: GPUBuffer;
  vTaps: GPUBuffer;
  hWeights: GPUBuffer;
  vWeights: GPUBuffer;
  views: {
    sharp: GPUTextureView;
    horizontal: GPUTextureView;
    vertical: GPUTextureView;
    picture: GPUTextureView;
    glowA: GPUTextureView;
    glowB: GPUTextureView;
    bloomA: GPUTextureView;
    bloomB: GPUTextureView;
  };
  groups: {
    sharp: GPUBindGroup;
    horizontal: GPUBindGroup;
    vertical: GPUBindGroup;
    compose: GPUBindGroup;
    glowH: GPUBindGroup;
    glowV: GPUBindGroup;
    bloomH: GPUBindGroup;
    bloomV: GPUBindGroup;
    screen: GPUBindGroup;
  };
  screenPipe: GPURenderPipeline;
  kernelKey: string;
  /** Echo gain and offset (signal px) for the current kernels. */
  echo: [number, number];
}

/**
 * The renderer. Signal path, at `signalScale`: the sharp lines in Y'CbCr over the field, the analog
 * transfer as a horizontal and a vertical pass, then compose (echo, field, PAL artifacts, tape
 * noise, BT.601 to R'G'B'). Then optional glow and bloom (two blur passes each, at half and a
 * quarter of that resolution) and the screen pass at the output resolution (upsampling,
 * scanlines, interlace, bloom, CRT glass).
 * `canvas` may be null for offscreen use (captures only).
 */
export async function createRenderer(
  canvas: HTMLCanvasElement | null,
  inputs: RenderInputs,
  onError: (message: string) => void,
): Promise<Renderer> {
  if (!window.isSecureContext) throw new Error('WebGPU requires HTTPS or localhost.');
  if (!navigator.gpu)
    throw new Error('WebGPU is unavailable. Open this page in a WebGPU-capable browser.');
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('No WebGPU adapter is available. Check browser graphics settings.');
  const device = await adapter.requestDevice();
  let disposed = false;
  let failed = false;
  const fail = (message: string) => {
    if (disposed || failed) return;
    failed = true;
    onError(message);
  };
  device.lost.then(info => {
    const why = (info.message || info.reason).replace(/\.+$/u, '');
    fail(`GPU device lost: ${why}. Reload to reconnect.`);
  });
  device.addEventListener('uncapturederror', event => fail(`WebGPU error: ${event.error.message}`));
  const context = canvas?.getContext('webgpu') ?? null;
  if (canvas && !context) throw new Error('Could not create a WebGPU canvas context.');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context?.configure({ device, format, alphaMode: 'opaque' });

  const modules = {
    background: device.createShaderModule({ code: backgroundShader }),
    transfer: device.createShaderModule({ code: transferShader }),
    compose: device.createShaderModule({ code: composeShader }),
    glow: device.createShaderModule({ code: glowShader }),
    screen: device.createShaderModule({ code: screenShader }),
  };
  const pipeline = (module: GPUShaderModule, entryPoint: string, target: GPUTextureFormat) =>
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'vertexMain' },
      fragment: { module, entryPoint, targets: [{ format: target }] },
      primitive: { topology: 'triangle-list' },
    });
  const [sharpPipe, horizontalPipe, verticalPipe, composePipe, glowPipe, screenPipe, capturePipe] =
    await Promise.all([
      pipeline(modules.background, 'fragmentMain', INTERMEDIATE),
      pipeline(modules.transfer, 'horizontalMain', INTERMEDIATE),
      pipeline(modules.transfer, 'verticalMain', INTERMEDIATE),
      pipeline(modules.compose, 'composeMain', INTERMEDIATE),
      pipeline(modules.glow, 'glowMain', INTERMEDIATE),
      pipeline(modules.screen, 'screenMain', format),
      pipeline(modules.screen, 'screenMain', CAPTURE_FORMAT),
    ]);
  const bilinear = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });

  function createTarget(
    width: number,
    height: number,
    scale: number,
    screenPipeline: GPURenderPipeline,
    bloomDiv: 1 | 2 | 4,
  ): Target {
    const sw = Math.max(4, Math.round(SOURCE_WIDTH * scale));
    const sh = Math.max(3, Math.round((sw * 3) / 4));
    const gw = Math.max(1, Math.ceil(sw / 2));
    const gh = Math.max(1, Math.ceil(sh / 2));
    const bw = Math.max(1, Math.ceil(sw / bloomDiv));
    const bh = Math.max(1, Math.ceil(sh / bloomDiv));
    const texture = (w: number, h: number) =>
      device.createTexture({
        size: [w, h],
        format: INTERMEDIATE,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
    const textures = [
      texture(sw, sh),
      texture(sw, sh),
      texture(sw, sh),
      texture(sw, sh),
      texture(gw, gh),
      texture(gw, gh),
      texture(bw, bh),
      texture(bw, bh),
    ];
    const [sharp, horizontal, vertical, picture, glowA, glowB, bloomA, bloomB] = textures.map(t =>
      t.createView(),
    ) as [
      GPUTextureView,
      GPUTextureView,
      GPUTextureView,
      GPUTextureView,
      GPUTextureView,
      GPUTextureView,
      GPUTextureView,
      GPUTextureView,
    ];
    const buffer = (size: number, usage: number) =>
      device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
    const uniform = (floats: number) => buffer(floats * 4, GPUBufferUsage.UNIFORM);
    const frame = uniform(FRAME_FLOATS);
    const compose = uniform(COMPOSE_FLOATS);
    const glowH = uniform(GLOW_FLOATS);
    const glowV = uniform(GLOW_FLOATS);
    const bloomH = uniform(GLOW_FLOATS);
    const bloomV = uniform(GLOW_FLOATS);
    const screen = uniform(SCREEN_FLOATS);
    const hTaps = uniform(4);
    const vTaps = uniform(4);
    const hWeights = buffer(MAX_TAPS * 16, GPUBufferUsage.STORAGE);
    const vWeights = buffer(MAX_TAPS * 16, GPUBufferUsage.STORAGE);
    const group = (pipe: GPURenderPipeline, resources: GPUBindingResource[]) =>
      device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: resources.map((resource, binding) => ({ binding, resource })),
      });
    return {
      output: [width, height],
      signal: [sw, sh],
      scale: sw / SOURCE_WIDTH,
      glowSize: [gw, gh],
      bloomSize: [bw, bh],
      bloomDivisor: bloomDiv,
      textures,
      buffers: [
        frame,
        compose,
        glowH,
        glowV,
        bloomH,
        bloomV,
        screen,
        hTaps,
        vTaps,
        hWeights,
        vWeights,
      ],
      frame,
      compose,
      glowH,
      glowV,
      bloomH,
      bloomV,
      screen,
      hTaps,
      vTaps,
      hWeights,
      vWeights,
      views: { sharp, horizontal, vertical, picture, glowA, glowB, bloomA, bloomB },
      groups: {
        sharp: group(sharpPipe, [{ buffer: frame }]),
        horizontal: group(horizontalPipe, [sharp, { buffer: hWeights }, { buffer: hTaps }]),
        vertical: group(verticalPipe, [horizontal, { buffer: vWeights }, { buffer: vTaps }]),
        compose: group(composePipe, [vertical, sharp, bilinear, { buffer: compose }]),
        glowH: group(glowPipe, [picture, bilinear, { buffer: glowH }]),
        glowV: group(glowPipe, [glowA, bilinear, { buffer: glowV }]),
        bloomH: group(glowPipe, [sharp, bilinear, { buffer: bloomH }]),
        bloomV: group(glowPipe, [bloomA, bilinear, { buffer: bloomV }]),
        screen: group(screenPipeline, [picture, glowB, bilinear, { buffer: screen }, bloomB]),
      },
      screenPipe: screenPipeline,
      kernelKey: '',
      echo: [0, 0],
    };
  }

  function destroyTarget(t: Target | undefined): void {
    if (!t) return;
    for (const x of t.textures) x.destroy();
    for (const b of t.buffers) b.destroy();
  }

  /** The target for this output size, signal scale and look, reusing `t` when it still fits. */
  function fitTarget(
    t: Target | undefined,
    width: number,
    height: number,
    scale: number,
    screenPipeline: GPURenderPipeline,
    o: LookOptions,
  ): Target {
    const sw = Math.max(4, Math.round(SOURCE_WIDTH * scale));
    // Bloom off: keep its textures small.
    const div = o.bloom ? bloomDivisor((Math.min(...bloomSigma(o)) * sw) / SOURCE_WIDTH) : 4;
    if (
      t &&
      t.output[0] === width &&
      t.output[1] === height &&
      t.signal[0] === sw &&
      t.bloomDivisor === div
    )
      return t;
    destroyTarget(t);
    return createTarget(width, height, scale, screenPipeline, div);
  }

  const writeTaps = (weights: GPUBuffer, count: GPUBuffer, kernels: readonly Kernel[]) => {
    const { start, taps } = packKernels(kernels);
    const n = Math.min(taps.length / 4, MAX_TAPS);
    device.queue.writeBuffer(weights, 0, taps.slice(0, n * 4));
    device.queue.writeBuffer(count, 0, new Int32Array([start, n, 0, 0]));
  };

  const frameData = new Float32Array(FRAME_FLOATS);
  const composeData = new Float32Array(COMPOSE_FLOATS);
  const glowData = new Float32Array(GLOW_FLOATS);
  const screenData = new Float32Array(SCREEN_FLOATS);

  function writeUniforms(t: Target, frame: number, o: LookOptions, field: number): void {
    const { data, program, warp } = inputs;
    const nearest = ((Math.round(frame) % LOOP_FRAMES) + LOOP_FRAMES) % LOOP_FRAMES;
    const cam = frameCamera(program, data, nearest, cgTimeAt(data, frame));
    const M = rayMatrix(cam);
    const f = frameData;
    f.fill(0);
    // mat3x3f: three columns, each padded to vec4.
    for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) f[c * 4 + r] = M[r * 3 + c] ?? 0;
    planeTerms(cam, data.scene.floorPitch).forEach((p, i) => {
      const at = 12 + 12 * i;
      f.set(p.den, at);
      f[at + 3] = p.ca;
      f.set(p.num, at + 4);
      f[at + 7] = p.first;
      f.set(p.numr, at + 8);
    });
    f[48] = t.scale;
    f[49] = o.width;
    f[50] = o.cap;
    f[51] = o.depthStart;
    f[52] = o.depthEnd;
    f[53] = o.depthCue ? o.depthFloor : 1;
    f[54] = o.angleDimming ? o.diagonal : 0;
    f[55] = o.angleDimming ? o.vertical : 0;
    f[56] = o.vignette ? o.vignetteX : 0;
    f[57] = o.vignette ? o.vignetteY : 0;
    f[58] = o.vignette ? o.vignetteTilt : 0;
    f[59] = o.floorOver ? 1 : 0;
    const fieldYcc = fieldColor(o);
    f.set(fieldYcc, 60);
    f.set(o.magenta, 64);
    f.set(o.green, 68);
    f.set(o.yellow, 72);
    f.set(warp.center, 76);
    f[78] = warp.scale;
    f.set(warp.x.slice(0, 4), 80);
    f.set(warp.x.slice(4, 7), 84);
    f.set(warp.y.slice(0, 4), 88);
    f.set(warp.y.slice(4, 7), 92);
    f[96] = o.roundness;
    f[97] = o.hotCore;
    f[98] = o.coreWidth;
    device.queue.writeBuffer(t.frame, 0, f);

    const key = JSON.stringify([t.scale, o]);
    if (key !== t.kernelKey) {
      t.kernelKey = key;
      const k = transferKernels(o, t.scale);
      writeTaps(t.hWeights, t.hTaps, [k.lumaCoreX, k.lumaSkirtX, k.chromaX]);
      writeTaps(t.vWeights, t.vTaps, [k.lumaCoreY, k.lumaSkirtY, k.chromaY]);
      t.echo = [k.echoGain, k.echoOffset];
    }

    const c = composeData;
    c.fill(0);
    c.set(fieldYcc, 0);
    c[4] = t.echo[0];
    c[5] = t.echo[1];
    c[6] = t.scale;
    c[7] = nearest;
    c[8] = o.pal ? 1 : 0;
    c[9] = o.dotCrawl;
    c[10] = o.crossColor;
    c[11] = o.noise ? 1 : 0;
    c[12] = o.noiseLuma;
    c[13] = o.noiseChroma;
    c[14] = o.grain * t.scale;
    c[15] = o.jitter * t.scale;
    c[16] = o.hotCore;
    device.queue.writeBuffer(t.compose, 0, c);

    // Glow and bloom passes: direction, output size, sigma in input texels, linearize, bright-pass
    // threshold, rows to average, then the field (w = 1 when reading the sharp image).
    const g = glowData;
    const [gw, gh] = t.glowSize;
    const [bw, bh] = t.bloomSize;
    g.fill(0);
    g.set([1, 0, gw, gh, o.glowRadius * t.scale, 1, 0, 0]);
    device.queue.writeBuffer(t.glowH, 0, g);
    g.set([0, 1, gw, gh, (o.glowRadius * t.scale) / 2, 0, 0, 0]);
    device.queue.writeBuffer(t.glowV, 0, g);
    const threshold = Math.max(o.bloomThreshold, 1e-3);
    const div = t.bloomDivisor;
    const [bx, by] = bloomSigma(o);
    g.set([1, 0, bw, bh, bx * t.scale, 1, threshold, div === 4 ? 1 : 0, ...fieldYcc, 1]);
    device.queue.writeBuffer(t.bloomH, 0, g);
    g.fill(0);
    g.set([0, 1, bw, bh, (by * t.scale) / div, 0, 0, 0]);
    device.queue.writeBuffer(t.bloomV, 0, g);

    const s = screenData;
    const same = t.output[0] === t.signal[0] && t.output[1] === t.signal[1];
    s.set([
      t.output[0],
      t.output[1],
      same && !o.scanlines && !o.crt && !o.bloom ? 1 : 0,
      o.scanlines ? 1 : 0,
      o.scanlineCount,
      o.scanlineStrength,
      o.beamWidth,
      o.interlace ? 1 : 0,
      o.persistence,
      field & 1,
      o.crt ? 1 : 0,
      o.curvature,
      o.corners,
      o.edgeDarkening,
      o.glow,
      o.glare,
      o.bloom ? 1 : 0,
      o.bloomIntensity,
      0,
      0,
    ]);
    device.queue.writeBuffer(t.screen, 0, s);
  }

  function encode(t: Target, output: GPUTextureView, o: LookOptions): GPUCommandEncoder {
    const encoder = device.createCommandEncoder();
    const pass = (view: GPUTextureView, pipe: GPURenderPipeline, group: GPUBindGroup) => {
      const p = encoder.beginRenderPass({
        colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
      });
      p.setPipeline(pipe);
      p.setBindGroup(0, group);
      p.draw(3);
      p.end();
    };
    pass(t.views.sharp, sharpPipe, t.groups.sharp);
    pass(t.views.horizontal, horizontalPipe, t.groups.horizontal);
    pass(t.views.vertical, verticalPipe, t.groups.vertical);
    pass(t.views.picture, composePipe, t.groups.compose);
    if (o.crt && o.glow > 0) {
      pass(t.views.glowA, glowPipe, t.groups.glowH);
      pass(t.views.glowB, glowPipe, t.groups.glowV);
    }
    if (o.bloom && o.bloomIntensity > 0) {
      pass(t.views.bloomA, glowPipe, t.groups.bloomH);
      pass(t.views.bloomB, glowPipe, t.groups.bloomV);
    }
    pass(output, t.screenPipe, t.groups.screen);
    return encoder;
  }

  let screen: Target | undefined;
  let offscreen: Target | undefined;
  // The offscreen output texture and its readback buffer, kept while the size holds.
  let readback:
    | { width: number; height: number; row: number; texture: GPUTexture; buffer: GPUBuffer }
    | undefined;
  let reads: Promise<unknown> = Promise.resolve();

  function destroyReadback(): void {
    readback?.texture.destroy();
    readback?.buffer.destroy();
    readback = undefined;
  }

  async function readNow<T>(
    frame: number,
    options: LookOptions,
    width: number,
    field: number,
    use: ReadPixels<T>,
  ): Promise<T> {
    if (disposed || failed) throw new Error('The renderer is not available.');
    const w = Math.round(width);
    const h = Math.round((w * 3) / 4);
    const scale = signalScale(w / SOURCE_WIDTH, options);
    offscreen = fitTarget(offscreen, w, h, scale, capturePipe, options);
    writeUniforms(offscreen, frame, options, field);
    if (!readback || readback.width !== w || readback.height !== h) {
      destroyReadback();
      const row = Math.ceil((w * 4) / 256) * 256;
      readback = {
        width: w,
        height: h,
        row,
        texture: device.createTexture({
          size: [w, h],
          format: CAPTURE_FORMAT,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        }),
        buffer: device.createBuffer({
          size: row * h,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        }),
      };
    }
    const { texture, buffer, row } = readback;
    const encoder = encode(offscreen, texture.createView(), options);
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [w, h]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    try {
      return use(new Uint8Array(buffer.getMappedRange()), row, w, h);
    } finally {
      buffer.unmap();
    }
  }

  function read<T>(
    frame: number,
    options: LookOptions,
    width: number,
    field: number,
    use: ReadPixels<T>,
  ): Promise<T> {
    const run = reads.then(() => readNow(frame, options, width, field, use));
    reads = run.catch(() => undefined);
    return run;
  }

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      destroyTarget(screen);
      destroyTarget(offscreen);
      destroyReadback();
      context?.unconfigure();
      device.destroy();
    },

    draw(frame, options, field = 0) {
      if (disposed || failed || !canvas || !context) return undefined;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const limit = device.limits.maxTextureDimension2D;
      // 4:3 like the source; the height follows the width.
      const width = Math.max(4, Math.min(limit, Math.round(canvas.clientWidth * ratio)));
      const height = Math.max(3, Math.round((width * 3) / 4));
      const scale = signalScale(width / SOURCE_WIDTH, options);
      screen = fitTarget(screen, width, height, scale, screenPipe, options);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      writeUniforms(screen, frame, options, field);
      const encoder = encode(screen, context.getCurrentTexture().createView(), options);
      device.queue.submit([encoder.finish()]);
      return { output: screen.output, signal: screen.signal };
    },

    read,

    capture(frame, options, width = SOURCE_WIDTH, field = 0) {
      return read(frame, options, width, field, (pixels, stride, w, h) => {
        const rgba = new Uint8Array(w * h * 4);
        for (let y = 0; y < h; y++)
          rgba.set(pixels.subarray(y * stride, y * stride + w * 4), y * w * 4);
        return { width: w, height: h, rgba };
      });
    },
  };
}
