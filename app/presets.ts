import { type Accessor, createEffect, createMemo, createSignal, type Setter } from 'solid-js';
import {
  type LookData,
  type LookOptions,
  lookFromJson,
  lookToJson,
  matchedOptions,
  PRESETS,
  presetOptions,
  sameOptions,
} from '../src/look.js';
import { h } from '../src/ui/dom.js';
import { download } from '../src/ui/download.js';
import { transportIcon } from '../src/ui/transport-icon.js';

// The preset menu: the built-in presets, a loaded file's parameters (by the file's name), and
// Custom once a setting changes. The button beside it saves the parameters to a file and loads
// them back. Picking a built-in preset writes ?preset to the URL; loading a file takes it out.

const CUSTOM = 'custom';
const FILE = 'file';

export interface PresetPicker {
  element: HTMLElement;
  /** The preset the options match, the loaded file's name, or 'custom'; it names saved files. */
  name: Accessor<string>;
}

interface Loaded {
  /** The file's name without its extension, as the menu shows it. */
  label: string;
  options: LookOptions;
}

function setPresetParam(id: string | undefined): void {
  const url = new URL(location.href);
  if (id) url.searchParams.set('preset', id);
  else url.searchParams.delete('preset');
  history.replaceState(history.state, '', url);
}

/** A label as part of a file name: nothing a file system would mind. */
function fileSafe(label: string): string {
  return label.replace(/[^\w.-]+/g, '-') || CUSTOM;
}

export function createPresetPicker(
  look: LookData,
  options: Accessor<LookOptions>,
  setOptions: Setter<LookOptions>,
): PresetPicker {
  const builtins = PRESETS.map(p => ({ id: p.id, label: p.label, values: p.options(look) }));
  const [loaded, setLoaded] = createSignal<Loaded>();
  const [error, setError] = createSignal('');

  const active = createMemo(() => {
    const o = options();
    const builtin = builtins.find(p => sameOptions(p.values, o));
    if (builtin) return builtin.id;
    const file = loaded();
    return file && sameOptions(file.options, o) ? FILE : CUSTOM;
  });
  const name = () => (active() === FILE ? fileSafe(loaded()?.label ?? '') : active());

  const pick = (id: string) => {
    setError('');
    const file = loaded();
    if (id === FILE && file) {
      setOptions(file.options);
      setPresetParam(undefined);
    } else if (builtins.some(p => p.id === id)) {
      setOptions(presetOptions(look, id));
      setPresetParam(id);
    }
  };

  const custom = h('option', { value: CUSTOM, disabled: true }, 'Custom');
  const fileEntry = h('option', { value: FILE }, () => loaded()?.label ?? '');
  const select = h(
    'select',
    { id: 'preset', onChange: (event: Event) => pick((event.target as HTMLSelectElement).value) },
    builtins.map(p => h('option', { value: p.id }, p.label)),
    custom,
  );
  // The file's entry is there only once a file has loaded: Safari shows hidden options.
  createEffect(() => {
    if (loaded()) {
      if (!fileEntry.isConnected) select.insertBefore(fileEntry, custom);
    } else {
      fileEntry.remove();
    }
    select.value = active();
  });

  const save = () => {
    setError('');
    const label = name();
    const url = URL.createObjectURL(
      new Blob([lookToJson(options())], { type: 'application/json' }),
    );
    download(url, `${active() === FILE ? label : `headroom-${label}`}.json`);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const input = h('input', {
    type: 'file',
    accept: '.json,application/json',
    hidden: true,
    onChange: async () => {
      const file = input.files?.[0];
      // Clear the choice, so picking the same file again loads it again.
      input.value = '';
      if (!file) return;
      try {
        const values = lookFromJson(await file.text(), matchedOptions(look));
        setLoaded({ label: file.name.replace(/\.json$/i, ''), options: values });
        setOptions(values);
        setPresetParam(builtins.find(p => sameOptions(p.values, values))?.id);
        setError('');
      } catch (cause) {
        const why = cause instanceof Error ? cause.message : String(cause);
        setError(`Could not load ${file.name}: ${why}`);
      }
    },
  });

  const menu = h(
    'div',
    {
      className: 'menu',
      popover: 'auto',
      role: 'menu',
      // Open under the button, right edges aligned.
      onBeforetoggle: (event: Event) => {
        if ((event as ToggleEvent).newState !== 'open') return;
        const r = button.getBoundingClientRect();
        menu.style.top = `${r.bottom + 4}px`;
        menu.style.right = `${document.documentElement.clientWidth - r.right}px`;
      },
    },
    h(
      'button',
      {
        type: 'button',
        role: 'menuitem',
        onClick: () => {
          menu.hidePopover();
          save();
        },
      },
      'Save parameters...',
    ),
    h(
      'button',
      {
        type: 'button',
        role: 'menuitem',
        onClick: () => {
          menu.hidePopover();
          input.click();
        },
      },
      'Load parameters...',
    ),
  );
  const button = h(
    'button',
    {
      type: 'button',
      className: 'icon',
      title: 'Save or load parameters',
      'aria-label': 'Save or load parameters',
      'aria-haspopup': 'menu',
      popoverTargetElement: menu,
    },
    transportIcon(() => 'more'),
  );

  const element = h(
    'div',
    { className: 'preset-picker' },
    h(
      'div',
      { className: 'choice' },
      h('label', { htmlFor: 'preset' }, 'Preset'),
      h('div', { className: 'with-button' }, select, button),
    ),
    h('p', { className: 'note', hidden: () => !error() }, error),
    menu,
    input,
  );
  return { element, name };
}
