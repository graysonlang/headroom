import { type Accessor, createEffect, createMemo, createSignal, on, onCleanup } from 'solid-js';
import { LOOP_FRAMES } from '../src/frames.js';
import type { LookOptions } from '../src/look.js';
import {
  BACKGROUND_WIDTHS,
  clampFrame,
  clockTime,
  DEFAULT_MOVIE,
  EXPORT_TARGETS,
  type ExportTarget,
  exportFrame,
  MOVIE_FORMATS,
  MOVIE_QUALITIES,
  MOVIE_RATES,
  MOVIE_SCALES,
  type MovieFormatId,
  type MovieSettings,
  movieFileName,
  movieFrameCount,
  movieHeight,
  movieWidth,
  stillFileName,
  targetSettings,
} from '../src/movie.js';
import type { Renderer } from '../src/render/renderer.js';
import { renderStill } from '../src/still.js';
import { h } from '../src/ui/dom.js';
import { download } from '../src/ui/download.js';

// The export controls: a 4:3 movie, a Zoom background (16:9 video) or a Teams background (a 16:9
// still of the current frame, since Teams takes no video). An export renders the look as it is
// when the export starts, offscreen at its own size, and saves the file when it is done. The movie
// encoder, with Mediabunny, loads when the section first opens, so the page itself stays small.

let encoder: Promise<typeof import('../src/encode.js')> | undefined;
const loadEncoder = () => {
  encoder ??= import('../src/encode.js');
  return encoder;
};

export interface ExportInputs {
  renderer: Accessor<Renderer | undefined>;
  options: Accessor<LookOptions>;
  /** The preset the options match, or 'custom'; it names the file. */
  preset: Accessor<string>;
  /** The page's current loop frame, for stills. */
  frame: Accessor<number>;
  /** Called as an export starts and ends, so the page can pause and stay out of its way. */
  onBusy: (busy: boolean) => void;
}

interface Saved {
  url: string;
  name: string;
  size: number;
}

const count = (n: number) => n.toLocaleString('en-US');

export function createExportPanel(inputs: ExportInputs): HTMLElement {
  const [settings, setSettings] = createSignal<MovieSettings>({ ...DEFAULT_MOVIE });
  // Formats that encode at the chosen size, rate and quality; undefined while checking.
  const [encodable, setEncodable] = createSignal<MovieFormatId[] | undefined>();
  const [running, setRunning] = createSignal(false);
  const [done, setDone] = createSignal(0);
  const [total, setTotal] = createSignal(0);
  const [message, setMessage] = createSignal('');
  const [saved, setSaved] = createSignal<Saved | undefined>();
  const [opened, setOpened] = createSignal(false);
  let controller: AbortController | undefined;

  const set = <K extends keyof MovieSettings>(key: K, value: MovieSettings[K]) =>
    setSettings(s => ({ ...s, [key]: value }));
  const target = () => settings().target;
  const is = (...targets: ExportTarget[]) => targets.includes(target());

  // Check what encodes whenever the frame size, rate or quality changes (movies and Zoom only).
  const encodeKey = createMemo(() => {
    const s = targetSettings(settings());
    const { width, height } = exportFrame(s);
    return s.target === 'teams' ? '' : `${width} ${height} ${s.rate} ${s.quality}`;
  });
  createEffect(
    on([opened, encodeKey], ([open, key]) => {
      if (!open || !key) return;
      let current = true;
      onCleanup(() => {
        current = false;
      });
      setEncodable(undefined);
      loadEncoder()
        .then(m => m.encodableFormats(targetSettings(settings())))
        .catch((): MovieFormatId[] => [])
        .then(ids => {
          if (!current) return;
          setEncodable(ids);
          const first = ids[0];
          if (first && !ids.includes(settings().format)) set('format', first);
        });
    }),
  );
  const canExport = () => {
    if (!inputs.renderer()) return false;
    if (is('teams')) return true;
    return encodable()?.includes(targetSettings(settings()).format) ?? false;
  };
  const unsupported = () => {
    const ids = encodable();
    if (!ids || is('teams')) return '';
    if (is('zoom') && !ids.includes('mp4')) return 'This browser cannot encode H.264 for Zoom.';
    return ids.length === 0 ? 'This browser cannot encode video.' : '';
  };

  const choice = (
    id: string,
    label: string,
    items: { value: string; label: string | Accessor<string>; disabled?: Accessor<boolean> }[],
    selected: Accessor<string>,
    pick: (value: string) => void,
    shown: Accessor<boolean> = () => true,
  ) =>
    h(
      'div',
      { className: 'choice', hidden: () => !shown() },
      h('label', { htmlFor: id }, label),
      h(
        'select',
        {
          id,
          disabled: running,
          onChange: (event: Event) => pick((event.target as HTMLSelectElement).value),
        },
        items.map(item =>
          h(
            'option',
            {
              value: item.value,
              selected: () => selected() === item.value,
              disabled: item.disabled ?? false,
            },
            item.label,
          ),
        ),
      ),
    );

  const frameInput = (key: 'first' | 'last', label: string) => {
    const input = h('input', {
      className: 'frame-number',
      type: 'number',
      min: 0,
      max: LOOP_FRAMES - 1,
      step: 1,
      value: () => String(settings()[key]),
      disabled: running,
      'aria-label': label,
      onChange: () => {
        set(key, clampFrame(Number(input.value)));
        input.value = String(settings()[key]);
      },
    });
    return input;
  };

  const finish = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    setSaved({ url, name, size: blob.size });
    setMessage('');
    download(url, name);
  };

  const start = async () => {
    const renderer = inputs.renderer();
    if (!renderer || running() || !canExport()) return;
    const s = targetSettings(settings());
    const options = inputs.options();
    const frame = Math.round(inputs.frame());
    const old = saved();
    if (old) URL.revokeObjectURL(old.url);
    setSaved(undefined);
    controller = new AbortController();
    const signal = controller.signal;
    const began = performance.now();
    setDone(0);
    setTotal(s.target === 'teams' ? 1 : movieFrameCount(s));
    setMessage(s.target === 'teams' ? 'Rendering...' : 'Starting...');
    setRunning(true);
    inputs.onBusy(true);
    try {
      if (s.target === 'teams') {
        const blob = await renderStill(renderer, options, frame, exportFrame(s));
        finish(blob, stillFileName(s, inputs.preset(), frame));
      } else {
        const { encodeMovie } = await loadEncoder();
        const blob = await encodeMovie(
          renderer,
          options,
          s,
          (n, of) => {
            setDone(n);
            const left = (((performance.now() - began) / n) * (of - n)) / 1000;
            setMessage(`Frame ${count(n)} of ${count(of)}, about ${clockTime(left)} left`);
          },
          signal,
        );
        finish(blob, movieFileName(s, inputs.preset()));
      }
    } catch (error) {
      setMessage(
        signal.aborted
          ? 'Export canceled.'
          : `Export failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      controller = undefined;
      setRunning(false);
      inputs.onBusy(false);
    }
  };

  onCleanup(() => {
    controller?.abort();
    const old = saved();
    if (old) URL.revokeObjectURL(old.url);
  });

  const backgroundSizes = BACKGROUND_WIDTHS.map(w => ({
    value: String(w),
    label: `${w}x${Math.round((w * 9) / 16)}`,
  }));

  return h(
    'details',
    {
      className: 'export',
      onToggle: (event: Event) => {
        if ((event.target as HTMLDetailsElement).open) setOpened(true);
      },
    },
    h('summary', { className: 'group-title' }, 'Export'),
    choice(
      'export-target',
      'For',
      EXPORT_TARGETS.map(t => ({ value: t.id, label: t.label })),
      target,
      value => set('target', EXPORT_TARGETS.find(t => t.id === value)?.id ?? 'movie'),
    ),
    choice(
      'movie-format',
      'Format',
      MOVIE_FORMATS.map(f => ({
        value: f.id,
        label: () =>
          encodable() && !encodable()?.includes(f.id) ? `${f.label}, unsupported` : f.label,
        disabled: () => !!encodable() && !encodable()?.includes(f.id),
      })),
      () => settings().format,
      value => set('format', value as MovieFormatId),
      () => is('movie'),
    ),
    choice(
      'movie-size',
      'Size',
      MOVIE_SCALES.map(scale => {
        const w = movieWidth(scale);
        return { value: String(w), label: `${scale}x (${w}x${movieHeight(w)})` };
      }),
      () => String(settings().width),
      value => set('width', Number(value)),
      () => is('movie'),
    ),
    choice(
      'background-size',
      'Size',
      backgroundSizes,
      () => String(settings().backgroundWidth),
      value => set('backgroundWidth', Number(value)),
      () => is('zoom', 'teams'),
    ),
    choice(
      'movie-rate',
      'Rate',
      MOVIE_RATES.map(r => ({ value: String(r.fps), label: r.label })),
      () => String(settings().rate),
      value => set('rate', value === '50' ? 50 : 25),
      () => is('movie'),
    ),
    choice(
      'movie-quality',
      'Quality',
      MOVIE_QUALITIES.map(q => ({ value: q.id, label: q.label })),
      () => settings().quality,
      value => set('quality', MOVIE_QUALITIES.find(q => q.id === value)?.id ?? 'high'),
      () => is('movie', 'zoom'),
    ),
    h(
      'div',
      { className: 'choice', hidden: () => is('teams') },
      h('span', null, 'Frames'),
      h(
        'div',
        { className: 'frames' },
        frameInput('first', 'First frame'),
        h('span', null, 'to'),
        frameInput('last', 'Last frame'),
        h(
          'button',
          {
            type: 'button',
            title: 'The whole loop',
            disabled: running,
            onClick: () => setSettings(s => ({ ...s, first: 0, last: LOOP_FRAMES - 1 })),
          },
          'All',
        ),
      ),
    ),
    h('p', { className: 'note' }, () => {
      const s = targetSettings(settings());
      if (s.target === 'teams') {
        const frame = Math.round(inputs.frame());
        return (
          `Teams takes still images, so this saves frame ${frame} as a JPEG: 16:9 from the ` +
          'middle of the picture, with the current look.'
        );
      }
      const n = movieFrameCount(s);
      const length = `${count(n)} frames, ${clockTime(n / s.rate)}, with the current look`;
      if (s.target === 'movie') return `${length}.`;
      const whole = s.first === 0 && s.last === LOOP_FRAMES - 1;
      const loop = whole ? ' The whole loop repeats seamlessly in Zoom.' : '';
      return `MP4 (H.264), 16:9 from the middle of the picture: ${length}.${loop}`;
    }),
    h(
      'div',
      { className: 'export-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'primary',
          hidden: running,
          disabled: () => !canExport(),
          onClick: start,
        },
        () => (is('teams') ? 'Save image' : 'Export'),
      ),
      h(
        'button',
        {
          type: 'button',
          hidden: () => !running() || is('teams'),
          onClick: () => controller?.abort(),
        },
        'Cancel',
      ),
      h('progress', { max: total, value: done, hidden: () => !running() || is('teams') }),
    ),
    h(
      'p',
      { className: 'note', hidden: () => !message() && !unsupported() },
      () => message() || unsupported(),
    ),
    h(
      'p',
      { className: 'note', hidden: () => !saved() },
      'Saved ',
      h(
        'a',
        { href: () => saved()?.url ?? '', download: () => saved()?.name ?? '' },
        () => saved()?.name,
      ),
      () => {
        const size = saved()?.size ?? 0;
        return ` (${(size / 1e6).toFixed(1)} MB)`;
      },
    ),
  );
}
