import { batch, createEffect, createSignal, onCleanup, onMount } from 'solid-js';
import distortionJson from '../data/distortion.json';
import lookJson from '../data/look.json';
import programJson from '../data/program.json';
import index from './index.html';
import './styles.css';
import { cgTimeAt, FPS, LOOP_FRAMES, passOf, SOURCE_WIDTH } from '../src/frames.js';
import { type LookData, type LookOptions, PRESETS, presetOptions } from '../src/look.js';
import { createProgram, type ProgramData } from '../src/program.js';
import { createRenderer, type Renderer, type Sizes } from '../src/render/renderer.js';
import { h, mount } from '../src/ui/dom.js';
import { type TransportIconName, transportIcon } from '../src/ui/transport-icon.js';
import { createWarp } from '../src/warp.js';
import { createPanel } from './panel.js';

export function getFilePaths() {
  return { index };
}

const data = programJson as unknown as ProgramData;
const look = (lookJson as unknown as { look: LookData }).look;
const program = createProgram(data);
const warp = createWarp(distortionJson);

/** Stage sizes: multiples of the source's 960x720 in CSS px, or fit to the window. */
const SIZES: { id: string; label: string; factor: number }[] = [
  { id: '1', label: '1x', factor: 1 },
  { id: '1.5', label: '1.5x', factor: 1.5 },
  { id: '2', label: '2x', factor: 2 },
  { id: 'fit', label: 'Fit', factor: 0 },
];

const wrap = (f: number) => ((f % LOOP_FRAMES) + LOOP_FRAMES) % LOOP_FRAMES;

function App(): HTMLElement {
  // ?frame=N (paused there), ?look=fitted|clean|crt and ?size=1|1.5|2|fit.
  const params = new URLSearchParams(location.search);
  const startFrame = params.has('frame') ? wrap(Math.round(Number(params.get('frame')) || 0)) : 0;
  const [options, setOptions] = createSignal<LookOptions>(presetOptions(look, params.get('look')));
  const [size, setSize] = createSignal(SIZES.find(s => s.id === params.get('size'))?.id ?? 'fit');
  const [frame, setFrame] = createSignal(startFrame);
  const [playing, setPlaying] = createSignal(
    !params.has('frame') && !matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  // Interlaced fields alternate every display refresh.
  const [field, setField] = createSignal(0);
  const [status, setStatus] = createSignal('Connecting to WebGPU...');

  const canvas = h('canvas', { className: 'render', 'aria-label': 'Rendered background' });
  let renderer: Renderer | undefined;
  let sizes: Sizes | undefined;
  let draws = 0;
  // Read the signals before checking for the renderer, so the effect below tracks them from its
  // first run (the renderer arrives later, asynchronously).
  const draw = () => {
    const f = frame();
    const o = options();
    const fieldNow = field();
    if (!renderer) return;
    sizes = renderer.draw(f, o, fieldNow) ?? sizes;
    draws++;
  };

  // The clock advances fractional frames at the loop's 25 fps, so display refresh interpolates.
  let last = performance.now();
  let raf = 0;
  // Drawing size and rate, once a second, for the real-time check.
  const [perf, setPerf] = createSignal('');
  let since = last;
  const tick = (now: number) => {
    batch(() => {
      if (playing()) setFrame(f => wrap(f + ((now - last) * FPS) / 1000));
      if (options().interlace) setField(f => f ^ 1);
    });
    last = now;
    if (now - since >= 1000) {
      const rate = Math.round((draws * 1000) / (now - since));
      const out = sizes
        ? `${sizes.output[0]}x${sizes.output[1]}`
        : `${canvas.width}x${canvas.height}`;
      const signal =
        sizes && sizes.signal[0] !== sizes.output[0]
          ? `, signal ${sizes.signal[0]}x${sizes.signal[1]}`
          : '';
      setPerf(`${out} px${signal} - ${rate} fps`);
      draws = 0;
      since = now;
    }
    raf = requestAnimationFrame(tick);
  };

  createEffect(draw);

  const step = (delta: number) =>
    batch(() => {
      setPlaying(false);
      setFrame(f => wrap(Math.round(f) + delta));
    });
  // Space plays and pauses, the arrows step a frame (a second with Shift).
  const onKey = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName ?? '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (event.key === ' ' && tag !== 'BUTTON') {
      event.preventDefault();
      setPlaying(p => !p);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const n = event.shiftKey ? FPS : 1;
      step(event.key === 'ArrowLeft' ? -n : n);
    }
  };

  // Redraw when the stage changes size (window, size menu) even while paused.
  const resize = new ResizeObserver(() => draw());
  onMount(async () => {
    window.addEventListener('keydown', onKey);
    resize.observe(canvas);
    try {
      renderer = await createRenderer(canvas, { program, data, warp }, setStatus);
      setStatus('');
      draw();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
    raf = requestAnimationFrame(tick);
  });
  onCleanup(() => {
    window.removeEventListener('keydown', onKey);
    resize.disconnect();
    cancelAnimationFrame(raf);
    renderer?.dispose();
  });

  const setOption = <K extends keyof LookOptions>(key: K, value: LookOptions[K]) =>
    setOptions(o => ({ ...o, [key]: value }));
  const scrub = (event: Event) => {
    batch(() => {
      setPlaying(false);
      setFrame(Number((event.target as HTMLInputElement).value));
    });
  };
  const stageClass = () => (size() === 'fit' ? 'stage fit' : 'stage');
  const stageStyle = () => {
    const factor = SIZES.find(s => s.id === size())?.factor ?? 0;
    return factor > 0 ? `width: ${SOURCE_WIDTH * factor}px` : '';
  };
  const frameInput = h('input', {
    className: 'frame',
    type: 'number',
    min: 0,
    max: LOOP_FRAMES - 1,
    step: 1,
    value: () => String(wrap(Math.round(frame()))),
    title: () => {
      const f = frame();
      return `CG ${cgTimeAt(data, f).toFixed(2)}, pass ${passOf(wrap(Math.round(f)))}`;
    },
    'aria-label': 'Frame',
    onFocus: () => setPlaying(false),
    onChange: () => {
      const v = Number(frameInput.value);
      if (Number.isFinite(v)) setFrame(wrap(Math.round(v)));
    },
  });
  const iconButton = (label: string, name: TransportIconName, onClick: () => void) =>
    h(
      'button',
      { type: 'button', className: 'icon', title: label, 'aria-label': label, onClick },
      transportIcon(() => name),
    );

  return h(
    'div',
    { className: 'app' },
    h('p', { className: () => (status() ? 'status' : 'status empty'), role: 'status' }, status),
    h(
      'main',
      { className: 'layout' },
      h(
        'section',
        { className: 'viewport' },
        h('div', { className: stageClass, style: stageStyle }, canvas),
      ),
      h(
        'aside',
        { className: 'panel' },
        h(
          'div',
          { className: 'transport' },
          iconButton('Previous frame (Left)', 'step-back', () => step(-1)),
          h(
            'button',
            {
              type: 'button',
              className: 'icon',
              title: () => (playing() ? 'Pause (Space)' : 'Play (Space)'),
              'aria-label': () => (playing() ? 'Pause' : 'Play'),
              onClick: () => setPlaying(p => !p),
            },
            transportIcon(() => (playing() ? 'pause' : 'play')),
          ),
          iconButton('Next frame (Right)', 'step-forward', () => step(1)),
          frameInput,
          h('input', {
            className: 'scrubber',
            type: 'range',
            min: 0,
            max: LOOP_FRAMES - 1,
            step: 1,
            value: () => Math.round(frame()),
            onInput: scrub,
            'aria-label': 'Frame',
          }),
          h('div', { className: 'readout' }, perf),
        ),
        h(
          'div',
          { className: 'range' },
          h('label', { htmlFor: 'size' }, 'Size'),
          h(
            'select',
            {
              id: 'size',
              onChange: (event: Event) => setSize((event.target as HTMLSelectElement).value),
            },
            SIZES.map(s => h('option', { value: s.id, selected: () => size() === s.id }, s.label)),
          ),
        ),
        h(
          'div',
          { className: 'presets', role: 'group', 'aria-label': 'Look presets' },
          PRESETS.map(p =>
            h('button', { type: 'button', onClick: () => setOptions(p.options(look)) }, p.label),
          ),
        ),
        createPanel(options, setOption),
      ),
    ),
  );
}

const root = document.getElementById('app');
if (root) mount(App, root);
