import assert from 'node:assert/strict';
import test from 'node:test';
import { LOOP_FRAMES } from '../src/frames.js';
import {
  clampFrame,
  clockTime,
  DEFAULT_MOVIE,
  loopSpan,
  MOVIE_WIDTHS,
  movieFileName,
  movieFrame,
  movieFrameCount,
  movieHeight,
} from '../src/movie.js';

test('movie sizes keep 4:3 with even sides, as 4:2:0 encoders need', () => {
  assert.deepEqual(
    MOVIE_WIDTHS.map(w => [w, movieHeight(w)]),
    [
      [640, 480],
      [960, 720],
      [1440, 1080],
      [1920, 1440],
    ],
  );
  for (const w of MOVIE_WIDTHS) assert.ok(w % 2 === 0 && movieHeight(w) % 2 === 0, String(w));
});

test('a frame range runs first to last inclusive and wraps past the end of the loop', () => {
  assert.equal(loopSpan(0, LOOP_FRAMES - 1), LOOP_FRAMES);
  assert.equal(loopSpan(5, 5), 1);
  assert.equal(loopSpan(2000, 10), 23);
  assert.equal(loopSpan(100, 99), LOOP_FRAMES);
  assert.deepEqual(
    [clampFrame(-5), clampFrame(3.6), clampFrame(5000), clampFrame(Number.NaN)],
    [0, 4, LOOP_FRAMES - 1, 0],
  );
});

test('25 fps shows each loop frame once; 50 fps shows each field at its own time', () => {
  assert.equal(movieFrameCount(DEFAULT_MOVIE), LOOP_FRAMES);
  assert.equal(movieFrameCount({ ...DEFAULT_MOVIE, rate: 50 }), 2 * LOOP_FRAMES);
  assert.deepEqual(movieFrame({ first: 10, rate: 25 }, 3), {
    frame: 13,
    field: 1,
    time: 0.12,
    duration: 0.04,
  });
  const fields = [0, 1, 2].map(i => movieFrame({ first: LOOP_FRAMES - 1, rate: 50 }, i));
  assert.deepEqual(
    fields.map(m => [m.frame, m.field]),
    [
      [LOOP_FRAMES - 1, 0],
      [LOOP_FRAMES - 0.5, 1],
      [0, 0],
    ],
  );
  assert.equal(fields[2]?.time, 0.04);
});

test('movie files are named for the look, size, rate and range', () => {
  assert.equal(movieFileName(DEFAULT_MOVIE, 'matched'), 'headroom-matched-1440x1080-25fps.mp4');
  assert.equal(
    movieFileName(
      { ...DEFAULT_MOVIE, format: 'webm', width: 960, rate: 50, first: 100, last: 399 },
      'clean',
    ),
    'headroom-clean-960x720-50fps-100-399.webm',
  );
  assert.deepEqual(
    [clockTime(80.48), clockTime(0.96), clockTime(5), clockTime(-1)],
    ['1:20', '0:01', '0:05', '0:00'],
  );
});
