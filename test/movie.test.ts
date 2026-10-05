import assert from 'node:assert/strict';
import test from 'node:test';
import { LOOP_FRAMES } from '../src/frames.js';
import {
  clampFrame,
  clockTime,
  DEFAULT_MOVIE,
  exportFrame,
  loopSpan,
  MOVIE_SCALES,
  movieFileName,
  movieFrame,
  movieFrameCount,
  movieHeight,
  movieWidth,
  stillFileName,
  targetSettings,
} from '../src/movie.js';

test('movie sizes are multiples of the source that keep 4:3 with even sides, for 4:2:0', () => {
  const sizes = MOVIE_SCALES.map(s => [movieWidth(s), movieHeight(movieWidth(s))]);
  assert.deepEqual(sizes, [
    [480, 360],
    [960, 720],
    [1440, 1080],
    [1920, 1440],
  ]);
  for (const [w = 1, h = 1] of sizes) assert.ok(w % 2 === 0 && h % 2 === 0, `${w}x${h}`);
});

test('meeting backgrounds are 16:9 from the middle of the 4:3 picture', () => {
  assert.deepEqual(exportFrame(DEFAULT_MOVIE), { render: 1440, width: 1440, height: 1080, top: 0 });
  const zoom = { ...DEFAULT_MOVIE, target: 'zoom' as const };
  assert.deepEqual(exportFrame(zoom), { render: 1920, width: 1920, height: 1080, top: 180 });
  assert.deepEqual(exportFrame({ ...zoom, backgroundWidth: 1280 }), {
    render: 1280,
    width: 1280,
    height: 720,
    top: 120,
  });
  // Zoom takes MP4 (H.264); the movie's own format and rate stay as they were for movies.
  const picked = targetSettings({ ...zoom, format: 'webm', rate: 50 });
  assert.deepEqual([picked.format, picked.rate], ['mp4', 25]);
  assert.equal(movieFileName(picked, 'matched'), 'headroom-matched-zoom-1920x1080.mp4');
  const teams = { ...DEFAULT_MOVIE, target: 'teams' as const };
  assert.equal(stillFileName(teams, 'crt', 998), 'headroom-crt-teams-1920x1080-frame998.jpg');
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
