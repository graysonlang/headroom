// Option controls as data: the panel renders these, the renderer reads LookOptions. Lengths are in
// source pixels (960x720), so a setting means the same thing at any output size.

import type { LookOptions } from './look.js';

type Keys<T, V> = { [K in keyof T]: T[K] extends V ? K : never }[keyof T];
export type ToggleKey = Keys<LookOptions, boolean>;
export type RangeKey = Keys<LookOptions, number>;

export interface Range {
  key: RangeKey;
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
}

/** A switch shown under a group's sliders. */
export interface Check {
  key: ToggleKey;
  label: string;
}

export interface Group {
  title: string;
  /** Look: how the lines are drawn and softened (matched, plus bloom); effects: the rest. */
  section: 'look' | 'effects';
  /** Master switch for the group's effect; absent for always-on settings. */
  toggle?: ToggleKey;
  ranges: Range[];
  checks?: Check[];
}

export const SECTIONS: Record<Group['section'], string> = {
  look: 'Look',
  effects: 'Effects',
};

export const GROUPS: readonly Group[] = [
  {
    title: 'Background',
    section: 'look',
    ranges: [{ key: 'background', label: 'Brightness', min: 0, max: 2, step: 0.01 }],
  },
  {
    title: 'Lines',
    section: 'look',
    ranges: [
      { key: 'width', label: 'Width', min: 1, max: 9, step: 0.05, unit: 'px' },
      { key: 'cap', label: 'Run past edges', min: 0, max: 4, step: 0.05, unit: 'px' },
    ],
    checks: [{ key: 'floorOver', label: 'Floor lines over walls' }],
  },
  {
    title: 'Depth cue',
    section: 'look',
    toggle: 'depthCue',
    ranges: [
      { key: 'depthStart', label: 'Start', min: 0, max: 80, step: 0.5 },
      { key: 'depthEnd', label: 'End', min: 1, max: 200, step: 0.5 },
      { key: 'depthFloor', label: 'Floor', min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    title: 'Angle dimming',
    section: 'look',
    toggle: 'angleDimming',
    ranges: [
      { key: 'diagonal', label: 'Diagonal', min: -0.3, max: 0.6, step: 0.005 },
      { key: 'vertical', label: 'Vertical', min: -0.3, max: 0.6, step: 0.005 },
    ],
  },
  {
    title: 'Vignette',
    section: 'look',
    toggle: 'vignette',
    ranges: [
      { key: 'vignetteX', label: 'Sides', min: -0.5, max: 0.9, step: 0.005 },
      { key: 'vignetteY', label: 'Top and bottom', min: -0.5, max: 0.9, step: 0.005 },
      { key: 'vignetteTilt', label: 'Top brighter', min: -0.5, max: 0.5, step: 0.005 },
    ],
  },
  {
    title: 'Luma softness',
    section: 'look',
    toggle: 'softness',
    ranges: [
      { key: 'lumaCoreX', label: 'Core across', min: 0, max: 4, step: 0.01, unit: 'px' },
      { key: 'lumaCoreY', label: 'Core down', min: 0, max: 4, step: 0.01, unit: 'px' },
      { key: 'lumaSkirt', label: 'Skirt', min: 0, max: 10, step: 0.05, unit: 'px' },
      { key: 'lumaSkirtShare', label: 'Skirt share', min: 0, max: 0.9, step: 0.005 },
    ],
  },
  {
    title: 'Bloom',
    section: 'look',
    toggle: 'bloom',
    ranges: [
      { key: 'bloomIntensity', label: 'Intensity', min: 0, max: 3, step: 0.01 },
      { key: 'bloomRadius', label: 'Radius', min: 0.25, max: 10, step: 0.05, unit: 'px' },
      { key: 'bloomThreshold', label: 'Threshold', min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    title: 'Echo',
    section: 'look',
    toggle: 'echo',
    ranges: [
      { key: 'echoGain', label: 'Gain', min: 0, max: 0.5, step: 0.005 },
      { key: 'echoOffset', label: 'Offset', min: 0, max: 30, step: 0.1, unit: 'px' },
    ],
  },
  {
    title: 'Chroma blur',
    section: 'look',
    toggle: 'chromaBlur',
    ranges: [
      { key: 'chromaBlurX', label: 'Across', min: 0, max: 10, step: 0.05, unit: 'px' },
      { key: 'chromaBlurY', label: 'Down', min: 0, max: 10, step: 0.05, unit: 'px' },
    ],
  },
  {
    title: 'Chroma smear',
    section: 'look',
    toggle: 'chromaSmear',
    ranges: [{ key: 'chromaSmearPx', label: 'Length', min: 0, max: 15, step: 0.05, unit: 'px' }],
  },
  {
    title: 'Chroma shift',
    section: 'look',
    toggle: 'chromaShift',
    ranges: [{ key: 'chromaShiftPx', label: 'Right', min: -6, max: 6, step: 0.05, unit: 'px' }],
  },
  {
    title: 'Line shading',
    section: 'effects',
    ranges: [
      { key: 'roundness', label: 'Roundness', min: 0, max: 2, step: 0.05 },
      { key: 'hotCore', label: 'Hot core', min: 0, max: 1, step: 0.01 },
      { key: 'coreWidth', label: 'Core width', min: 0.1, max: 1, step: 0.01 },
    ],
  },
  {
    title: 'Composite (PAL)',
    section: 'effects',
    toggle: 'pal',
    ranges: [
      { key: 'dotCrawl', label: 'Dot crawl', min: 0, max: 3, step: 0.05 },
      { key: 'crossColor', label: 'Cross color', min: 0, max: 3, step: 0.05 },
    ],
  },
  {
    title: 'Noise',
    section: 'effects',
    toggle: 'noise',
    ranges: [
      { key: 'noiseLuma', label: 'Luma', min: 0, max: 12, step: 0.1 },
      { key: 'noiseChroma', label: 'Chroma', min: 0, max: 12, step: 0.1 },
      { key: 'grain', label: 'Grain', min: 0.5, max: 8, step: 0.05, unit: 'px' },
      { key: 'jitter', label: 'Line jitter', min: 0, max: 2, step: 0.01, unit: 'px' },
    ],
  },
  {
    title: 'Scanlines',
    section: 'effects',
    toggle: 'scanlines',
    ranges: [
      { key: 'scanlineCount', label: 'Lines', min: 144, max: 625, step: 1 },
      { key: 'scanlineStrength', label: 'Strength', min: 0, max: 1, step: 0.01 },
      { key: 'beamWidth', label: 'Beam width', min: 0.2, max: 1.2, step: 0.01 },
    ],
  },
  {
    title: 'Interlace',
    section: 'effects',
    toggle: 'interlace',
    ranges: [{ key: 'persistence', label: 'Persistence', min: 0, max: 1, step: 0.01 }],
  },
  {
    title: 'CRT glass',
    section: 'effects',
    toggle: 'crt',
    ranges: [
      { key: 'curvature', label: 'Curvature', min: 0, max: 0.25, step: 0.005 },
      { key: 'corners', label: 'Corners', min: 0, max: 0.2, step: 0.005 },
      { key: 'edgeDarkening', label: 'Edge darkening', min: 0, max: 1, step: 0.01 },
      { key: 'glow', label: 'Glow', min: 0, max: 1, step: 0.005 },
      { key: 'glowRadius', label: 'Glow radius', min: 1, max: 20, step: 0.1, unit: 'px' },
      { key: 'glare', label: 'Glare', min: 0, max: 0.05, step: 0.001 },
    ],
  },
];
