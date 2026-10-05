// Offscreen captures for verification: window.headroomCapture(frame, look, width, field) renders a
// loop frame (numbered as the page plays the loop) without a canvas and resolves to a PNG data URL. `look` is a preset id ('matched',
// 'clean', 'crt') or an object of option overrides with an optional `preset`. Used by headless
// checks, which cannot present a WebGPU canvas.

import distortionJson from '../data/distortion.json';
import lookJson from '../data/look.json';
import programJson from '../data/program.json';
import index from './capture.html';
import { type LookData, type LookOptions, presetOptions } from '../src/look.js';
import { createProgram, type ProgramData } from '../src/program.js';
import { createRenderer } from '../src/render/renderer.js';
import { createWarp } from '../src/warp.js';

export function getFilePaths() {
  return { index };
}

type LookSpec = string | (Partial<LookOptions> & { preset?: string });

declare global {
  interface Window {
    headroomCapture?: (
      frame: number,
      look?: LookSpec,
      width?: number,
      field?: number,
    ) => Promise<string>;
  }
}

const data = programJson as unknown as ProgramData;
const look = (lookJson as unknown as { look: LookData }).look;
const status = document.getElementById('status');

async function start(): Promise<void> {
  const renderer = await createRenderer(
    null,
    { program: createProgram(data), data, warp: createWarp(distortionJson) },
    message => {
      if (status) status.textContent = message;
    },
  );
  window.headroomCapture = async (frame, spec = 'matched', width = 960, field = 0) => {
    const { preset, ...overrides } = typeof spec === 'string' ? { preset: spec } : spec;
    const options = { ...presetOptions(look, preset), ...overrides };
    const shot = await renderer.capture(frame, options, width, field);
    const canvas = new OffscreenCanvas(shot.width, shot.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No 2D context for encoding.');
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(shot.rgba), shot.width, shot.height),
      0,
      0,
    );
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:image/png;base64,${btoa(binary)}`;
  };
  if (status) status.textContent = 'ready';
}

start().catch(error => {
  if (status) status.textContent = error instanceof Error ? error.message : String(error);
});
