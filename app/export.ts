import { type Accessor, createEffect, createMemo, createSignal, on, onCleanup } from 'solid-js';
import { LOOP_FRAMES } from '../src/frames.js';
import type { LookOptions } from '../src/look.js';
import {
  clampFrame,
  clockTime,
  DEFAULT_MOVIE,
  MOVIE_FORMATS,
  MOVIE_QUALITIES,
  MOVIE_RATES,
  MOVIE_WIDTHS,
  type MovieFormatId,
  type MovieSettings,
  movieFileName,
  movieFrameCount,
  movieHeight,
} from '../src/movie.js';
import type { Renderer } from '../src/render/renderer.js';
import { h } from '../src/ui/dom.js';

// The movie export controls. An export renders the look as it is when the export starts, offscreen
// at the movie's size, and saves the file when it is done. The encoder, with Mediabunny, loads when
// the section first opens, so the page itself stays small.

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
  /** Called as an export starts and ends, so the page can pause and stay out of its way. */
  onBusy: (busy: boolean) => void;
}

interface Saved {
  url: string;
  name: string;
  size: number;
}

const count = (n: number) => n.toLocaleString('en-US');

function download(url: string, name: string): void {
  const link = h('a', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
}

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

  const target = createMemo(() => {
    const { width, rate, quality } = settings();
    return `${width} ${rate} ${quality}`;
  });
  createEffect(
    on([opened, target], ([open]) => {
      if (!open) return;
      let current = true;
      onCleanup(() => {
        current = false;
      });
      setEncodable(undefined);
      loadEncoder()
        .then(m => m.encodableFormats(settings()))
        .catch((): MovieFormatId[] => [])
        .then(ids => {
          if (!current) return;
          setEncodable(ids);
          const first = ids[0];
          if (first && !ids.includes(settings().format)) set('format', first);
        });
    }),
  );
  const canEncode = () => encodable()?.includes(settings().format) ?? false;

  const choice = (
    id: string,
    label: string,
    items: { value: string; label: string | Accessor<string>; disabled?: Accessor<boolean> }[],
    selected: Accessor<string>,
    pick: (value: string) => void,
  ) =>
    h(
      'div',
      { className: 'choice' },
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

  const start = async () => {
    const renderer = inputs.renderer();
    if (!renderer || running() || !canEncode()) return;
    const s = settings();
    const options = inputs.options();
    const name = movieFileName(s, inputs.preset());
    const old = saved();
    if (old) URL.revokeObjectURL(old.url);
    setSaved(undefined);
    controller = new AbortController();
    const signal = controller.signal;
    const began = performance.now();
    setDone(0);
    setTotal(movieFrameCount(s));
    setMessage('Starting...');
    setRunning(true);
    inputs.onBusy(true);
    try {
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
      const url = URL.createObjectURL(blob);
      setSaved({ url, name, size: blob.size });
      setMessage('');
      download(url, name);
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

  return h(
    'details',
    {
      className: 'group export',
      onToggle: (event: Event) => {
        if ((event.target as HTMLDetailsElement).open) setOpened(true);
      },
    },
    h('summary', { className: 'group-title' }, 'Export movie'),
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
    ),
    choice(
      'movie-size',
      'Size',
      MOVIE_WIDTHS.map(w => ({ value: String(w), label: `${w} x ${movieHeight(w)}` })),
      () => String(settings().width),
      value => set('width', Number(value)),
    ),
    choice(
      'movie-rate',
      'Rate',
      MOVIE_RATES.map(r => ({ value: String(r.fps), label: r.label })),
      () => String(settings().rate),
      value => set('rate', value === '50' ? 50 : 25),
    ),
    choice(
      'movie-quality',
      'Quality',
      MOVIE_QUALITIES.map(q => ({ value: q.id, label: q.label })),
      () => settings().quality,
      value => set('quality', MOVIE_QUALITIES.find(q => q.id === value)?.id ?? 'high'),
    ),
    h(
      'div',
      { className: 'choice' },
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
      const s = settings();
      const n = movieFrameCount(s);
      return `${count(n)} frames, ${clockTime(n / s.rate)}, with the current look.`;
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
          disabled: () => !inputs.renderer() || !canEncode(),
          onClick: start,
        },
        'Export',
      ),
      h(
        'button',
        { type: 'button', hidden: () => !running(), onClick: () => controller?.abort() },
        'Cancel',
      ),
      h('progress', { max: total, value: done, hidden: () => !running() }),
    ),
    h(
      'p',
      { className: 'note', hidden: () => !message() && encodable()?.length !== 0 },
      () => message() || (encodable()?.length === 0 ? 'This browser cannot encode video.' : ''),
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
