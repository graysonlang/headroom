import assert from 'node:assert/strict';
import test from 'node:test';
import lookJson from '../data/look.json';
import {
  cleanOptions,
  crtOptions,
  fieldColor,
  gaussian,
  type LookData,
  lookFromJson,
  lookToJson,
  matchedOptions,
  PRESETS,
  presetOptions,
  sameOptions,
  transferKernels,
} from '../src/look.js';
import { GROUPS } from '../src/options.js';
import { bloomDivisor, bloomSigma, signalScale } from '../src/render/renderer.js';

const look = (lookJson as unknown as { look: LookData }).look;

const EFFECTS = ['pal', 'noise', 'scanlines', 'interlace', 'crt'] as const;

test('the matched preset is the matched look with every extra effect off', () => {
  const o = matchedOptions(look);
  assert.equal(o.width, look.width);
  assert.equal(o.lumaCoreX, look.luma_core[0]);
  assert.equal(o.roundness, 0);
  assert.equal(o.hotCore, 0);
  for (const k of EFFECTS) assert.equal(o[k], false, k);
});

test('clean drops the analog parts and CRT adds the effects to the matched look', () => {
  const clean = cleanOptions(look);
  assert.equal(clean.softness, false);
  assert.equal(clean.chromaSmear, false);
  // On black with additive lines, shaded as beams.
  assert.equal(clean.background, 0);
  assert.equal(clean.floorOver, false);
  assert.deepEqual([clean.roundness, clean.hotCore, clean.coreWidth], [1, 1, 1]);
  const crt = crtOptions(look);
  assert.equal(crt.softness, true);
  assert.equal(crt.lumaCoreX, look.luma_core[0]);
  assert.ok(crt.roundness > 0 && crt.hotCore > 0);
  for (const k of ['pal', 'noise', 'scanlines', 'crt'] as const) assert.equal(crt[k], true, k);
  assert.deepEqual(presetOptions(look, 'crt'), crt);
  assert.deepEqual(presetOptions(look, 'nonsense'), matchedOptions(look));
  assert.deepEqual(
    PRESETS.map(p => p.id),
    ['matched', 'clean', 'crt'],
  );
});

test('options compare setting for setting, so a changed setting leaves every preset', () => {
  const o = matchedOptions(look);
  assert.ok(sameOptions(o, matchedOptions(look)));
  assert.ok(!sameOptions(o, { ...o, width: o.width + 0.05 }));
  assert.ok(!sameOptions(o, { ...o, field: [o.field[0] + 1, o.field[1], o.field[2]] }));
  for (const p of PRESETS) {
    const matches = PRESETS.filter(q => sameOptions(p.options(look), q.options(look)));
    assert.deepEqual(
      matches.map(q => q.id),
      [p.id],
    );
  }
});

test('saved parameters load back as they were, and partial files fill in from the base', () => {
  const crt = crtOptions(look);
  const matched = matchedOptions(look);
  assert.deepEqual(lookFromJson(lookToJson(crt), matched), crt);
  // A bare object of options works too; what it leaves out comes from the base.
  const partial = lookFromJson(
    '{"width": 2, "pal": true, "field": [20, 120, 130], "x": 1}',
    matched,
  );
  assert.deepEqual(partial, { ...matched, width: 2, pal: true, field: [20, 120, 130] });
  assert.throws(() => lookFromJson('{"width": "wide"}', matched), /"width" has the wrong type/);
  assert.throws(() => lookFromJson('{"field": [1, 2]}', matched), /"field" has the wrong type/);
  assert.throws(() => lookFromJson('{"options": {"nothing": 1}}', matched), /no parameters/);
  assert.throws(() => lookFromJson('not json', matched), /not JSON/);
});

test('every panel control names an option of the right type', () => {
  const o = matchedOptions(look);
  for (const g of GROUPS) {
    if (g.toggle) assert.equal(typeof o[g.toggle], 'boolean', g.toggle);
    for (const r of g.ranges) {
      assert.equal(typeof o[r.key], 'number', r.key);
      assert.ok(r.min < r.max, r.key);
      assert.ok(o[r.key] >= r.min && o[r.key] <= r.max, `${r.key} default in range`);
    }
    for (const c of g.checks ?? []) assert.equal(typeof o[c.key], 'boolean', c.key);
  }
});

test('a soft look renders its signal at the source resolution, sharp lines at the output', () => {
  const matched = matchedOptions(look);
  assert.equal(signalScale(1.5, matched), 1);
  assert.equal(signalScale(4, matched), 1);
  assert.equal(signalScale(0.5, matched), 0.5);
  assert.equal(signalScale(1.5, cleanOptions(look)), 1.5);
  assert.equal(signalScale(4, cleanOptions(look)), 2);
});

test('transfer kernels keep their weight at any scale', () => {
  const sum = (w: number[]) => w.reduce((a, b) => a + b, 0);
  for (const scale of [0.5, 1, 1.5, 2]) {
    const k = transferKernels(matchedOptions(look), scale);
    assert.ok(Math.abs(sum(k.lumaCoreX.weights) - 1) < 1e-12);
    assert.ok(Math.abs(sum(k.chromaX.weights) - 1) < 1e-9);
    assert.ok(Math.abs(sum(k.lumaCoreY.weights) + sum(k.lumaSkirtY.weights) - 1) < 1e-12);
  }
  assert.deepEqual(gaussian(0.01).weights, [1]);
});

test('the background runs from black through the matched field', () => {
  const o = matchedOptions(look);
  assert.deepEqual(fieldColor(o), o.field);
  assert.deepEqual(fieldColor({ ...o, background: 0 }), [16, 128, 128]);
  const twice = fieldColor({ ...o, background: 2 });
  for (const i of [0, 1, 2] as const) {
    const black = i === 0 ? 16 : 128;
    assert.ok(Math.abs((twice[i] ?? 0) - (black + 2 * ((o.field[i] ?? 0) - black))) < 1e-12);
  }
});

test('bloom runs as coarse as its blur allows', () => {
  assert.equal(bloomDivisor(0.25), 1);
  assert.equal(bloomDivisor(3.9), 1);
  assert.equal(bloomDivisor(5), 2);
  assert.equal(bloomDivisor(10), 4);
});

test('bloom is never sharper than the softened lines', () => {
  const o = { ...matchedOptions(look), bloom: true, bloomRadius: 1 };
  const [x, y] = bloomSigma(o);
  assert.ok(x >= o.lumaCoreX && y >= o.lumaCoreY && x > 1 && y > 1);
  assert.deepEqual(bloomSigma({ ...o, softness: false }), [1, 1]);
});
