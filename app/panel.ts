import type { Accessor } from 'solid-js';
import type { LookOptions } from '../src/look.js';
import { type Check, GROUPS, type Group, type Range, SECTIONS } from '../src/options.js';
import { h } from '../src/ui/dom.js';

type SetOption = <K extends keyof LookOptions>(key: K, value: LookOptions[K]) => void;

function format(value: number, step: number): string {
  const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  return value.toFixed(digits);
}

function rangeRow(
  range: Range,
  options: Accessor<LookOptions>,
  set: SetOption,
  enabled: Accessor<boolean>,
) {
  const id = `opt-${range.key}`;
  return h(
    'div',
    { className: () => (enabled() ? 'range' : 'range off') },
    h('label', { htmlFor: id }, range.label),
    h('input', {
      id,
      type: 'range',
      min: range.min,
      max: range.max,
      step: range.step,
      value: () => options()[range.key],
      disabled: () => !enabled(),
      onInput: (event: Event) => set(range.key, Number((event.target as HTMLInputElement).value)),
    }),
    h(
      'output',
      { htmlFor: id },
      () => `${format(options()[range.key], range.step)}${range.unit ? ` ${range.unit}` : ''}`,
    ),
  );
}

function checkRow(
  check: Check,
  options: Accessor<LookOptions>,
  set: SetOption,
  enabled: Accessor<boolean>,
) {
  return h(
    'label',
    { className: () => (enabled() ? 'check' : 'check off') },
    h('input', {
      type: 'checkbox',
      checked: () => options()[check.key],
      disabled: () => !enabled(),
      onChange: (event: Event) => set(check.key, (event.target as HTMLInputElement).checked),
    }),
    check.label,
  );
}

function groupBlock(group: Group, options: Accessor<LookOptions>, set: SetOption) {
  const toggle = group.toggle;
  const enabled = () => (toggle ? options()[toggle] : true);
  const title = toggle
    ? h(
        'label',
        { className: 'group-title' },
        h('input', {
          type: 'checkbox',
          checked: () => options()[toggle],
          onChange: (event: Event) => set(toggle, (event.target as HTMLInputElement).checked),
        }),
        group.title,
      )
    : h('div', { className: 'group-title' }, group.title);
  return h(
    'fieldset',
    { className: 'group' },
    title,
    group.ranges.map(r => rangeRow(r, options, set, enabled)),
    (group.checks ?? []).map(c => checkRow(c, options, set, enabled)),
  );
}

export function createPanel(options: Accessor<LookOptions>, set: SetOption): HTMLElement {
  const children: HTMLElement[] = [];
  let section = '';
  for (const g of GROUPS) {
    if (g.section !== section) {
      section = g.section;
      children.push(h('h2', { className: 'section' }, SECTIONS[g.section]));
    }
    children.push(groupBlock(g, options, set));
  }
  return h('div', { className: 'options' }, children);
}
