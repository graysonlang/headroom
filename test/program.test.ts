import assert from 'node:assert/strict';
import test from 'node:test';
import programJson from '../data/program.json';
import distortionJson from '../data/distortion.json';
import reference from './fixtures/reference.json';
import {
  cgTimeAt,
  frameCamera,
  frameClock,
  LOOP_FRAMES,
  passOf,
  sourceFrame,
} from '../src/frames.js';
import { createProgram, expMap, logMap, type ProgramData, type Vec3 } from '../src/program.js';
import { createWarp, undistort } from '../src/warp.js';

const data = programJson as unknown as ProgramData;
const program = createProgram(data);

function close(actual: number, expected: number, tol: number, what: string): void {
  assert.ok(Math.abs(actual - expected) <= tol, `${what}: ${actual} vs ${expected} (tol ${tol})`);
}

test('rotation exp and log invert each other', () => {
  for (const v of [
    [0.1, -0.2, 0.3],
    [1e-8, 0, 0],
    [2.5, 0.4, -1.1],
    [0, 0, 0],
  ] as Vec3[]) {
    const back = logMap(expMap(v));
    for (let i = 0; i < 3; i++)
      close(back[i] ?? Number.NaN, v[i] ?? Number.NaN, 1e-12, `component ${i}`);
  }
});

test('cameras match the reference at sample frames', () => {
  for (const ref of reference.frames) {
    const cam = frameCamera(program, data, ref.frame);
    close(cam.t, ref.t, 0, `frame ${ref.frame} time`);
    assert.equal(cam.pass, ref.pass);
    for (const [i, x] of ref.R.entries())
      close(cam.R[i] ?? Number.NaN, x, 1e-10, `frame ${ref.frame} R[${i}]`);
    for (const [i, x] of ref.eye.entries())
      close(cam.eye[i] ?? Number.NaN, x, 1e-7, `frame ${ref.frame} eye[${i}]`);
    close(cam.f, ref.f, 1e-9 * ref.f, `frame ${ref.frame} f`);
    close(cam.fx, ref.fx, 1e-9 * ref.fx, `frame ${ref.frame} fx`);
    close(cam.cx, ref.cx, 1e-12, `frame ${ref.frame} cx`);
    close(cam.cy, ref.cy, 1e-12, `frame ${ref.frame} cy`);
  }
});

test('passes and interpolated time follow the loop', () => {
  assert.equal(passOf(588), 'B');
  assert.equal(passOf(589), 'A');
  assert.equal(passOf(1602), 'A');
  assert.equal(passOf(1603), 'B');
  const a = data.timeBase['100'] ?? Number.NaN;
  const b = data.timeBase['101'] ?? Number.NaN;
  close(cgTimeAt(data, 100.25), a + 0.25 * (b - a), 1e-12, 'interpolated time');
  close(cgTimeAt(data, 2012), data.timeBase['0'] ?? Number.NaN, 0, 'wrap');
});

test('the page plays the loop from the top pivot, with the bottom one near the middle', () => {
  assert.deepEqual(
    [0, 998, 2011, 2012, -1, 0.5].map(sourceFrame),
    [1603, 589, 1602, 1603, 1602, 1603.5],
  );
  const times = Array.from({ length: LOOP_FRAMES }, (_, n) => cgTimeAt(data, sourceFrame(n)));
  assert.equal(times.indexOf(Math.max(...times)), 0);
  assert.equal(times.indexOf(Math.min(...times)), 998);
});

test('the clock shows a frame as its time in the loop at 25 fps', () => {
  assert.deepEqual([0, 1, 1234, 1500, 2011].map(frameClock), [
    '0:00.00',
    '0:00.04',
    '0:49.36',
    '1:00.00',
    '1:20.44',
  ]);
});

test('the lens warp matches the reference warp', () => {
  const warp = createWarp(distortionJson);
  for (const p of reference.warp) {
    const [u, v] = undistort(warp, p.source[0] ?? 0, p.source[1] ?? 0);
    close(u, p.ideal[0] ?? Number.NaN, 1e-7, 'u');
    close(v, p.ideal[1] ?? Number.NaN, 1e-7, 'v');
  }
});
