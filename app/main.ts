import { batch, createEffect, createSignal, onCleanup, onMount } from 'solid-js';
import distortionJson from '../data/distortion.json';
import lookJson from '../data/look.json';
import programJson from '../data/program.json';
import index from './index.html';
import './styles.css';
import {
  cgTimeAt,
  FPS,
  frameClock,
  LOOP_FRAMES,
  passOf,
  SOURCE_HEIGHT,
  SOURCE_WIDTH,
  sourceFrame,
} from '../src/frames.js';
import { type LookData, type LookOptions, presetOptions } from '../src/look.js';
import { createProgram, type ProgramData } from '../src/program.js';
import { createRenderer, type Renderer } from '../src/render/renderer.js';
import { h, mount } from '../src/ui/dom.js';
import { type TransportIconName, transportIcon } from '../src/ui/transport-icon.js';
import { createWarp } from '../src/warp.js';
import { createExportPanel } from './export.js';
import { createPanel } from './panel.js';
import { createPresetPicker } from './presets.js';

export function getFilePaths() {
  return { index };
}

const data = programJson as unknown as ProgramData;
const look = (lookJson as unknown as { look: LookData }).look;
const program = createProgram(data);
const warp = createWarp(distortionJson);

/** Stage sizes: multiples of the source's 960x720 in CSS px, or fit to the window. */
const SIZES: { id: string; label: string; factor: number }[] = [
  { id: '0.5', label: '0.5x', factor: 0.5 },
  { id: '1', label: '1x', factor: 1 },
  { id: '1.5', label: '1.5x', factor: 1.5 },
  { id: '2', label: '2x', factor: 2 },
  { id: 'fit', label: 'Fit', factor: 0 },
];

const wrap = (f: number) => ((f % LOOP_FRAMES) + LOOP_FRAMES) % LOOP_FRAMES;

/** Device pixels per CSS pixel, capped at 2 as the renderer caps them. */
const pixelRatio = () => Math.min(window.devicePixelRatio || 1, 2);

function App(): HTMLElement {
  // ?frame=N (paused there), ?preset=matched|clean|crt and ?size=0.5|1|1.5|2|fit. Picking a
  // preset writes it to the URL.
  const params = new URLSearchParams(location.search);
  const startFrame = params.has('frame') ? wrap(Math.round(Number(params.get('frame')) || 0)) : 0;
  const [options, setOptions] = createSignal<LookOptions>(
    presetOptions(look, params.get('preset')),
  );
  const presets = createPresetPicker(look, options, setOptions);
  const [size, setSize] = createSignal(SIZES.find(s => s.id === params.get('size'))?.id ?? 'fit');
  const [frame, setFrame] = createSignal(startFrame);
  const [playing, setPlaying] = createSignal(
    !params.has('frame') && !matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  // Interlaced fields alternate every display refresh, except while a movie exports.
  const [field, setField] = createSignal(0);
  const [exporting, setExporting] = createSignal(false);
  const [status, setStatus] = createSignal('Connecting to WebGPU...');
  const [showTime, setShowTime] = createSignal(false);

  const canvas = h('canvas', { className: 'render', 'aria-label': 'Rendered background' });
  let renderer: Renderer | undefined;
  const [ready, setReady] = createSignal<Renderer>();
  let draws = 0;
  // Read the signals before checking for the renderer, so the effect below tracks them from its
  // first run (the renderer arrives later, asynchronously).
  const draw = () => {
    const f = frame();
    const o = options();
    const fieldNow = field();
    if (!renderer) return;
    renderer.draw(f, o, fieldNow);
    draws++;
  };

  // The clock advances fractional frames at the loop's 25 fps, so display refresh interpolates.
  let last = performance.now();
  let raf = 0;
  // Frames drawn per second, updated once a second.
  const [rate, setRate] = createSignal('');
  let since = last;
  const tick = (now: number) => {
    batch(() => {
      if (playing()) setFrame(f => wrap(f + ((now - last) * FPS) / 1000));
      if (options().interlace && !exporting()) setField(f => f ^ 1);
    });
    last = now;
    if (now - since >= 1000) {
      setRate(`${Math.round((draws * 1000) / (now - since))} fps`);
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

  // The view's content box in CSS px and the pixel ratio, for the size menu's pixel counts.
  const viewport = h('section', { className: 'viewport' });
  const [view, setView] = createSignal<[number, number]>([0, 0]);
  const [ratio, setRatio] = createSignal(pixelRatio());
  // A resolution query matches only the current ratio, so it fires once when the ratio changes
  // (another display, or zoom) and is then replaced.
  let ratioQuery: MediaQueryList | undefined;
  const watchRatio = () => {
    ratioQuery = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    ratioQuery.addEventListener('change', onRatio, { once: true });
  };
  const onRatio = () => {
    setRatio(pixelRatio());
    watchRatio();
  };
  /** The canvas's size in device pixels at a stage size, as the renderer will make it. */
  const pixels = (factor: number): [number, number] => {
    const [vw, vh] = view();
    const css =
      factor > 0 ? SOURCE_WIDTH * factor : Math.min(vw, (vh * SOURCE_WIDTH) / SOURCE_HEIGHT);
    const w = Math.max(4, Math.round(css * ratio()));
    return [w, Math.round((w * 3) / 4)];
  };

  // Redraw when the stage changes size (window, size menu) even while paused.
  const resize = new ResizeObserver(() => draw());
  const watchView = new ResizeObserver(entries => {
    const box = entries[0]?.contentRect;
    if (box) setView([box.width, box.height]);
  });
  onMount(async () => {
    window.addEventListener('keydown', onKey);
    resize.observe(canvas);
    watchView.observe(viewport);
    watchRatio();
    try {
      renderer = await createRenderer(canvas, { program, data, warp }, setStatus);
      setReady(renderer);
      setStatus('');
      draw();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
    raf = requestAnimationFrame(tick);
  });
  onCleanup(() => {
    window.removeEventListener('keydown', onKey);
    ratioQuery?.removeEventListener('change', onRatio);
    resize.disconnect();
    watchView.disconnect();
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
  viewport.append(h('div', { className: stageClass, style: stageStyle }, canvas));

  const iconButton = (label: string, name: TransportIconName, onClick: () => void) =>
    h(
      'button',
      { type: 'button', className: 'icon', title: label, 'aria-label': label, onClick },
      transportIcon(() => name),
    );
  // The frame number, or the time in the loop; a click switches between them.
  const position = h(
    'button',
    {
      type: 'button',
      className: 'position',
      title: () => {
        const s = sourceFrame(frame());
        const n = Math.round(s) % LOOP_FRAMES;
        const where = `source frame ${n}, CG ${cgTimeAt(data, s).toFixed(2)}, pass ${passOf(n)}`;
        return `${showTime() ? 'Show the frame number' : 'Show the time'} (${where})`;
      },
      'aria-label': () => (showTime() ? 'Time; show the frame number' : 'Frame; show the time'),
      onClick: () => setShowTime(t => !t),
    },
    () => {
      const f = wrap(Math.round(frame()));
      return showTime() ? frameClock(f) : String(f);
    },
  );

  return h(
    'div',
    { className: 'app' },
    h('p', { className: () => (status() ? 'status' : 'status empty'), role: 'status' }, status),
    h(
      'main',
      { className: 'layout' },
      viewport,
      h(
        'aside',
        { className: 'panel' },
        // The head stays put; only the parameters below it scroll.
        h(
          'div',
          { className: 'panel-head' },
          h(
            'div',
            { className: 'transport' },
            h(
              'div',
              { className: 'transport-row' },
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
              h('span', { className: 'readout', title: 'Frames drawn per second' }, rate),
            ),
            h(
              'div',
              { className: 'transport-row' },
              position,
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
            ),
          ),
          presets.element,
          h(
            'div',
            { className: 'choice' },
            h('label', { htmlFor: 'size' }, 'Size'),
            h(
              'select',
              {
                id: 'size',
                onChange: (event: Event) => setSize((event.target as HTMLSelectElement).value),
              },
              SIZES.map(s =>
                h('option', { value: s.id, selected: () => size() === s.id }, () => {
                  const [w, hgt] = pixels(s.factor);
                  return `${s.label} (${w}x${hgt})`;
                }),
              ),
            ),
          ),
          createExportPanel({
            renderer: ready,
            options,
            preset: presets.name,
            frame: () => wrap(Math.round(frame())),
            onBusy: busy =>
              batch(() => {
                setExporting(busy);
                if (busy) setPlaying(false);
              }),
          }),
        ),
        h('div', { className: 'panel-body' }, createPanel(options, setOption)),
      ),
    ),
  );
}

const root = document.getElementById('app');
if (root) mount(App, root);
