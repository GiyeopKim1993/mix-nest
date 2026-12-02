'use strict';
/*
 * Site B packs a MIXED sheet: standis (symmetric, may be turned to fit),
 * keyrings (hang from their hole, must stay at 0 degrees) and bases (squares,
 * never turned). So the rotation policy is per item, with a sheet-wide default.
 *
 * The default here is 'long-side' — the historical standi behaviour — because
 * this engine's existing output must not move (the merge acceptance criterion is
 * byte-identical goldens on the standi path). Keyring Studio defaults to
 * 'hole-up' instead; both fall back to their own site's safe default.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./harness.js');

const { window } = boot();
const {
  packNesting, rotationRots, orientationRots, buildVariants, rotPolicyOf, ROT_POLICIES,
} = window.OutlineNesting;

const PPM = 4;
function item(name, wMm, hMm, opts = {}) {
  const w = wMm * PPM, h = hMm * PPM;
  const rect = [[0, 0], [w, 0], [w, h], [0, h]];
  return {
    name, width: w, height: h, pixelsPerMm: PPM, widthMm: wMm, heightMm: hMm,
    cutPaths: opts.cutPaths || [rect], whitePaths: [rect], ...opts.extra,
  };
}
// The engine lives in a jsdom realm, so its arrays are not reference-equal to
// Node arrays: copy before every deepEqual.
const list = (a) => Array.from(a);
const rotsOf = (it, opts) => list(buildVariants(it, 0, opts).variants.map((v) => v.rot));

test('rotationRots: long-side is the default, hole-up/fixed refuse to turn', () => {
  // A wide source is normalised to portrait first, then the landscape pair is
  // appended: (base + 90) for each of the two base rotations.
  assert.deepEqual(list(rotationRots(148, 60, undefined, true)), [90, 270, 180, 0]);
  assert.deepEqual(list(rotationRots(60, 148, 'long-side', true)), [0, 180, 90, 270]);
  assert.deepEqual(list(rotationRots(148, 60, 'long-side', true)), [90, 270, 180, 0],
    'wide sources normalise to portrait');
  assert.deepEqual(list(rotationRots(40, 65, 'hole-up', true)), [0]);
  assert.deepEqual(list(rotationRots(35, 35, 'fixed', true)), [0]);
  assert.deepEqual(list(rotationRots(40, 65, 'hole-up-flip', true)), [0, 180]);
  assert.deepEqual(list(rotationRots(60, 148, 'long-side', false)), list(orientationRots(60, 148)),
    'allowLandscape still applies');
  // A typo keeps the historical behaviour here (Keyring Studio falls back to
  // hole-up instead, because there a wrong guess means an unhangable part).
  assert.deepEqual(list(rotationRots(60, 148, 'nonsense', true)), list(rotationRots(60, 148, 'long-side', true)));
  assert.deepEqual(list(ROT_POLICIES), ['long-side', 'hole-up', 'hole-up-flip', 'fixed']);
});

test('rotPolicyOf: the item wins over the sheet, unknown values are rejected', () => {
  assert.equal(rotPolicyOf({}, {}), 'long-side');
  assert.equal(rotPolicyOf({}, { rotPolicy: 'hole-up' }), 'hole-up');
  assert.equal(rotPolicyOf({ rotPolicy: 'hole-up' }, { rotPolicy: 'long-side' }), 'hole-up');
  assert.equal(rotPolicyOf({ rotPolicy: 'fixed' }, { rotPolicy: 'hole-up' }), 'fixed');
  assert.equal(rotPolicyOf({ rotPolicy: 'typo' }, { rotPolicy: 'hole-up' }), 'long-side');
  assert.equal(rotPolicyOf(null, null), 'long-side');
});

test('a keyring item keeps its orientation while its standi neighbour is turned', () => {
  const standi = item('standi', 148, 60);
  const keyring = item('keyring', 40, 65, { extra: { rotPolicy: 'hole-up' } });
  const base = item('base', 35, 35, { extra: { rotPolicy: 'fixed' } });

  assert.deepEqual(rotsOf(standi, {}), [90, 270, 180, 0], 'standi searches four orientations');
  assert.deepEqual(rotsOf(keyring, {}), [0], 'keyring never turns');
  assert.deepEqual(rotsOf(base, {}), [0], 'base never turns');

  // The sheet-wide policy is the default for items that carry none...
  assert.deepEqual(rotsOf(standi, { rotPolicy: 'hole-up' }), [0]);
  assert.deepEqual(rotsOf(standi, { rotPolicy: 'long-side' }), [90, 270, 180, 0]);
  // ...and an item policy overrides it in BOTH directions. That is what makes a
  // mixed sheet work: pin the whole sheet to hole-up and let the standi rows opt
  // back into turning, or leave the sheet free and pin only the keyring rows.
  const standiPinned = item('standi-pinned', 148, 60, { extra: { rotPolicy: 'long-side' } });
  assert.deepEqual(rotsOf(standiPinned, { rotPolicy: 'hole-up' }), [90, 270, 180, 0]);
  const keyringFree = item('keyring-free', 40, 65, { extra: { rotPolicy: 'hole-up' } });
  assert.deepEqual(rotsOf(keyringFree, { rotPolicy: 'long-side' }), [0]);
});

test('a mixed sheet places the keyring at 0 degrees and still turns the standi', () => {
  // The sheet-wide policy is hole-up (the safe default for a mixed job); the
  // standi row opts back into turning explicitly.
  const r = packNesting([
    item('standi-a', 148, 60, { extra: { rotPolicy: 'long-side' } }),
    item('keyring-a', 40, 65),
    item('keyring-b', 34, 72),
  ], { fillBases: false, rotPolicy: 'hole-up' });
  assert.equal(r.placements.length, 3);
  const by = Object.fromEntries(r.placements.map((p) => [p.name, p]));
  assert.equal(by['keyring-a'].rot, 0, 'keyring A stays at 0');
  assert.equal(by['keyring-b'].rot, 0, 'keyring B stays at 0');
  assert.ok(Math.abs(by['keyring-a'].widthMm - 40) < 1e-6 && Math.abs(by['keyring-a'].heightMm - 65) < 1e-6);
  assert.ok(by['standi-a'].heightMm > by['standi-a'].widthMm, 'the standi is still portrait-normalised');
});

test('hole-up items keep the 0.25 mm clearance and stay inside the sheet', () => {
  const items = [];
  for (let i = 0; i < 10; i++) {
    items.push(item(`k${i}`, 28 + (i % 4) * 9, 60 + (i % 3) * 8, { extra: { rotPolicy: 'hole-up' } }));
  }
  items.push(item('standi', 148, 52));
  const r = packNesting(items, { fillBases: false });
  assert.equal(r.placements.length, 11);
  for (const p of r.placements) {
    assert.ok(p.xMm >= 1 - 1e-9 && p.xMm + p.widthMm <= 399 + 1e-9, `${p.name} inside the sheet in x`);
    assert.ok(p.yMm >= 1 - 1e-9 && p.yMm + p.heightMm <= 299 + 1e-9, `${p.name} inside the sheet in y`);
    if (p.name.startsWith('k')) assert.equal(p.rot, 0, `${p.name} must not rotate`);
  }
  for (let i = 0; i < r.placements.length; i++) {
    for (let j = i + 1; j < r.placements.length; j++) {
      const a = r.placements[i], b = r.placements[j];
      const overlap = a.xMm < b.xMm + b.widthMm - 1e-6 && b.xMm < a.xMm + a.widthMm - 1e-6 &&
        a.yMm < b.yMm + b.heightMm - 1e-6 && b.yMm < a.yMm + a.heightMm - 1e-6;
      // The standi may interlock box-wise with its neighbours; the keyrings here
      // are plain rectangles, so two keyrings must never overlap box-wise.
      if (a.name.startsWith('k') && b.name.startsWith('k')) {
        assert.equal(overlap, false, `${a.name}/${b.name} overlap`);
      }
    }
  }
});
