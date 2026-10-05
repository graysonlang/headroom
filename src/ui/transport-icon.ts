import { type Accessor, createEffect } from 'solid-js';

// Transport icons, and the three dots of a menu button: filled paths on a 24x24 grid in the text
// color. Frame steps are a triangle beside two bars; previous and next marks are a bar and a
// triangle.
export type TransportIconName =
  | 'play'
  | 'pause'
  | 'restart'
  | 'step-back'
  | 'step-forward'
  | 'previous-mark'
  | 'next-mark'
  | 'more';

const PATHS: Record<TransportIconName, string> = {
  play: 'M6 3 L21 12 L6 21 Z',
  pause: 'M5 3 H10 V21 H5 Z M14 3 H19 V21 H14 Z',
  'step-back': 'M2 12 L10 4 V20 Z M12 4 H15 V20 H12 Z M18 4 H21 V20 H18 Z',
  'step-forward': 'M3 4 H6 V20 H3 Z M9 4 H12 V20 H9 Z M14 4 L22 12 L14 20 Z',
  'previous-mark': 'M3 4 H6 V20 H3 Z M20 4 L7 12 L20 20 Z',
  'next-mark': 'M18 4 H21 V20 H18 Z M4 4 L17 12 L4 20 Z',
  restart: 'M4 3 H7 V21 H4 Z M20 3 L8 12 L20 21 Z',
  more: 'M3 12 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z M10 12 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z M17 12 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z',
};

export function transportIcon(name: Accessor<TransportIconName>): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('fill', 'currentColor');
  svg.append(path);
  createEffect(() => path.setAttribute('d', PATHS[name()]));
  return svg;
}
