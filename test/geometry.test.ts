import assert from 'node:assert/strict';
import test from 'node:test';
import distortionJson from '../data/distortion.json';
import programJson from '../data/program.json';
import { frameCamera } from '../src/frames.js';
import { PLANES, pixelGeometry, planeTerms } from '../src/geometry.js';
import { createProgram, type ProgramData } from '../src/program.js';
import { createWarp, undistort, warpJacobian } from '../src/warp.js';
import reference from './fixtures/reference.json';

const data = programJson as unknown as ProgramData;
const program = createProgram(data);
const warp = createWarp(distortionJson);

type Key = 's' | 'P' | 'f' | 'rl' | 'z' | 'nx' | 'ny';
const KEYS: readonly Key[] = ['s', 'P', 'f', 'rl', 'z', 'nx', 'ny'];

test('the analytic warp Jacobian matches central differences', () => {
  for (const [u, v] of [
    [0.5, 0.5],
    [480.5, 360.5],
    [959.5, 719.5],
    [123.25, 650.75],
  ] as [number, number][]) {
    const [uu, vu, uv, vv] = warpJacobian(warp, u, v);
    const h = 1e-3;
    const [ux1, vx1] = undistort(warp, u + h, v);
    const [ux0, vx0] = undistort(warp, u - h, v);
    const [uy1, vy1] = undistort(warp, u, v + h);
    const [uy0, vy0] = undistort(warp, u, v - h);
    const numeric = [
      (ux1 - ux0) / (2 * h),
      (vx1 - vx0) / (2 * h),
      (uy1 - uy0) / (2 * h),
      (vy1 - vy0) / (2 * h),
    ];
    for (const [i, x] of [uu, vu, uv, vv].entries())
      assert.ok(Math.abs(x - (numeric[i] ?? Number.NaN)) < 1e-8, `J[${i}] at (${u}, ${v})`);
  }
});

test('per-pixel line geometry matches the reference', () => {
  for (const ref of reference.geometry) {
    const cam = frameCamera(program, data, ref.frame);
    const terms = planeTerms(cam, data.scene.floorPitch);
    const [px, py] = ref.pixel;
    const got = pixelGeometry(cam, terms, warp, (px ?? 0) + 0.5, (py ?? 0) + 0.5);
    const planes = ref.planes as Partial<Record<string, Record<Key, number>>>;
    for (const [i, plane] of PLANES.entries()) {
      const where = `frame ${ref.frame} pixel (${px}, ${py}) ${plane.name}`;
      const want = planes[plane.name];
      const have = got[i];
      if (!want) {
        assert.equal(have, undefined, `${where}: drawn here but not in the reference`);
        continue;
      }
      assert.ok(have, `${where}: missing`);
      for (const k of KEYS) {
        // The fixture holds float32 maps rounded to 5 decimals.
        const tol = 2e-5 + 1e-6 * Math.abs(want[k]);
        assert.ok(Math.abs(have[k] - want[k]) <= tol, `${where} ${k}: ${have[k]} vs ${want[k]}`);
      }
      // Line centers land where the reference puts them: the offset from the nearest center, in px.
      const offset = (s: number, P: number) => (s - Math.round(s)) * P;
      assert.ok(
        Math.abs(offset(have.s, have.P) - offset(want.s, want.P)) < 1e-3,
        `${where} center`,
      );
    }
  }
});
