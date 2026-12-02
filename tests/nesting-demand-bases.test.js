'use strict';
/*
 * Demand bases: a standi needs its 35 mm slit base, so a base is packed as a
 * FIRST-CLASS UNIT (a demand) ahead of the artwork, not as leftover lattice
 * fill that can be squeezed out. What is left over afterwards is still filled
 * by the existing lattice/dense pass.
 *
 * Invariants pinned here:
 *   1. base items never appear in result.placements (they are drawn as base
 *      geometry, not artwork) but they keep their _idx so packSheets accounts
 *      for them
 *   2. demand bases are packed before artwork, keep the 0.25 mm clearance, and
 *      are never rotated
 *   3. the residual fill treats demand bases as obstacles
 *   4. a demand bigger than one sheet rolls over: nothing is lost, duplicated
 *      or re-queued forever
 *   5. 'auto' order and the absorb pass still work with bases in the subset
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./harness.js');

const { window } = boot();
const { packNesting, packSheets, absorbLastSheet, BASE_SIZE_MM } = window.OutlineNesting;

const PPM = 4;
const SHEET = { sheetWidthMm: 400, sheetHeightMm: 300, marginMm: 1, clearanceMm: 0.25 };

function standi(name, wMm = 148, hMm = 52) {
  const w = wMm * PPM, h = hMm * PPM;
  const rect = [[0, 0], [w, 0], [w, h], [0, h]];
  return { name, width: w, height: h, pixelsPerMm: PPM, widthMm: wMm, heightMm: hMm, cutPaths: [rect], whitePaths: [rect] };
}
function keyring(name, wMm = 40, hMm = 65) {
  const it = standi(name, wMm, hMm);
  it.rotPolicy = 'hole-up';
  return it;
}
function base(name, size = BASE_SIZE_MM) {
  const px = size * PPM;
  const sq = [[0, 0], [px, 0], [px, px], [0, px]];
  return {
    name, isBase: true, rotPolicy: 'fixed', width: px, height: px, pixelsPerMm: PPM,
    widthMm: size, heightMm: size, cutPaths: [sq], whitePaths: [],
  };
}
const basesOf = (r) => r.bases || [];
const demandOf = (r) => basesOf(r).filter((b) => b.demand);
const fillOf = (r) => basesOf(r).filter((b) => !b.demand);
const boxesOverlap = (a, b, gap = 0) =>
  a.xMm < b.xMm + b.widthMm - gap && b.xMm < a.xMm + a.widthMm - gap &&
  a.yMm < b.yMm + b.heightMm - gap && b.yMm < a.yMm + a.heightMm - gap;

test('base items become demand base geometry, not artwork placements', () => {
  const items = [standi('s1'), standi('s2'), base('b1'), base('b2'), base('b3')];
  const r = packNesting(items, { ...SHEET, fillBases: false });
  assert.equal(r.placements.length, 2, 'only artwork is a placement');
  assert.deepEqual([...r.placements.map((p) => p.name)].sort(), ['s1', 's2']);
  assert.equal(r.basePlacements.length, 3, 'the three bases were packed');
  assert.equal(demandOf(r).length, 3);
  assert.equal(r.demandBasesRequested, 3);
  assert.equal(r.demandBasesPlaced, 3);
  assert.equal(r.demandBasesUnplaced, 0);
  assert.equal(r.unplaced.length, 0);
  for (const b of demandOf(r)) {
    assert.equal(b.widthMm, BASE_SIZE_MM);
    assert.equal(b.heightMm, BASE_SIZE_MM);
  }
  // Every base keeps its _idx, which is how packSheets knows it landed.
  assert.deepEqual([...r.basePlacements.map((p) => p._idx)].sort((a, b) => a - b), [2, 3, 4]);
  for (const p of r.basePlacements) assert.equal(p.rot, 0, 'a square base is never turned');
});

test('demand bases are packed ahead of the artwork and keep the 0.25 mm clearance', () => {
  const items = [];
  for (let i = 0; i < 6; i++) items.push(standi(`s${i}`, 120, 60));
  for (let i = 0; i < 6; i++) items.push(base(`b${i}`));
  const r = packNesting(items, { ...SHEET, fillBases: false });
  assert.equal(r.placements.length + r.basePlacements.length, 12);
  const firstBase = Math.min(...r.basePlacements.map((p) => p.yMm));
  const firstArt = Math.min(...r.placements.map((p) => p.yMm));
  assert.ok(firstBase <= firstArt, `bases start at ${firstBase}, artwork at ${firstArt}`);

  const all = r.placements.concat(r.basePlacements);
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j];
      const gapX = Math.max(b.xMm - (a.xMm + a.widthMm), a.xMm - (b.xMm + b.widthMm));
      const gapY = Math.max(b.yMm - (a.yMm + a.heightMm), a.yMm - (b.yMm + b.heightMm));
      assert.ok(Math.max(gapX, gapY) >= 0.25 - 1e-6,
        `${a.name}/${b.name} keep 0.25 mm, got gapX ${gapX.toFixed(3)} gapY ${gapY.toFixed(3)}`);
      assert.equal(boxesOverlap(a, b, 1e-6), false, `${a.name}/${b.name} overlap`);
    }
  }
  for (const p of all) {
    assert.ok(p.xMm >= 1 - 1e-9 && p.xMm + p.widthMm <= 399 + 1e-9, `${p.name} inside the sheet in x`);
    assert.ok(p.yMm >= 1 - 1e-9 && p.yMm + p.heightMm <= 299 + 1e-9, `${p.name} inside the sheet in y`);
  }
});

test('the leftover fill treats demand bases as obstacles', () => {
  const items = [standi('s1', 200, 80), base('b1'), base('b2')];
  const r = packNesting(items, { ...SHEET, fillBases: true });
  assert.equal(demandOf(r).length, 2, 'both demands landed');
  assert.ok(fillOf(r).length > 0, 'the rest of the sheet is still filled');
  const all = basesOf(r);
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      assert.equal(boxesOverlap(all[i], all[j], 0.25 - 1e-6), false,
        `base ${i}/${j} overlap or sit closer than the clearance`);
    }
  }
  for (const b of all) {
    for (const p of r.placements) {
      assert.equal(boxesOverlap(b, p, 0.25 - 1e-6), false, 'a filled base never overlaps artwork');
    }
  }
  // The demand is part of the same bases array the preview and the PDF already draw.
  assert.equal(basesOf(r).length, demandOf(r).length + fillOf(r).length);
});

test('a demand bigger than one sheet rolls over without losing or duplicating a base', () => {
  const items = [];
  for (let i = 0; i < 20; i++) items.push(standi(`s${i}`, 148, 52));
  for (let i = 0; i < 60; i++) items.push(base(`b${i}`));
  const out = packSheets(items, { ...SHEET, fillBases: false, order: 'input' });
  const placedBases = out.sheets.reduce((a, s) => a + s.result.basePlacements.length, 0);
  const placedArt = out.sheets.reduce((a, s) => a + s.result.placements.length, 0);
  const names = out.sheets.flatMap((s) => s.result.placements.concat(s.result.basePlacements).map((p) => p.name));
  assert.equal(placedArt, 20, 'every standi is placed');
  assert.equal(placedBases, 60, 'every demanded base is placed');
  assert.equal(out.unplaced.length, 0, 'nothing is stranded');
  assert.equal(new Set(names).size, names.length, 'no piece is placed twice');
  assert.equal(names.length, 80);
  const demandTotal = out.sheets.reduce((a, s) => a + s.result.demandBasesPlaced, 0);
  const requestedTotal = out.sheets.reduce((a, s) => a + s.result.demandBasesRequested, 0);
  assert.equal(demandTotal, 60);
  assert.ok(requestedTotal >= 60, 'a sheet may be asked for more bases than it can hold');
  for (const s of out.sheets) {
    for (const p of s.result.placements.concat(s.result.basePlacements)) {
      assert.ok(p.xMm >= 1 - 1e-9 && p.xMm + p.widthMm <= 399 + 1e-9, `${p.name} inside the sheet`);
      assert.ok(p.yMm >= 1 - 1e-9 && p.yMm + p.heightMm <= 299 + 1e-9, `${p.name} inside the sheet in y`);
    }
  }
});

test('auto order never strands a demanded base', () => {
  const items = [];
  for (let i = 0; i < 12; i++) items.push(standi(`s${i}`, 100 + (i % 5) * 20, 40 + (i % 3) * 15));
  for (let i = 0; i < 12; i++) items.push(base(`b${i}`));
  for (let i = 0; i < 6; i++) items.push(keyring(`k${i}`, 34 + (i % 3) * 6, 70));
  const out = packSheets(items, { ...SHEET, fillBases: false, order: 'auto' });
  assert.equal(out.unplaced.length, 0, 'auto must place everything, bases included');
  const bases = out.sheets.reduce((a, s) => a + s.result.basePlacements.length, 0);
  const keys = out.sheets.flatMap((s) => s.result.placements.filter((p) => p.name.startsWith('k')));
  assert.equal(bases, 12);
  assert.equal(keys.length, 6);
  for (const k of keys) assert.equal(k.rot, 0, 'a keyring keeps its hole up on a mixed sheet');
});

test('absorbLastSheet still merges when the subset contains bases', () => {
  const items = [];
  for (let i = 0; i < 24; i++) items.push(standi(`s${i}`, 90, 45));
  for (let i = 0; i < 8; i++) items.push(base(`b${i}`));
  const opts = { ...SHEET, fillBases: false, order: 'input' };
  const before = packSheets(items, opts);
  const sheets = before.sheets.map((s) => ({ ...s, edited: false }));
  absorbLastSheet(sheets, opts);
  assert.ok(sheets.length <= before.sheets.length, 'absorb may only drop sheets');
  const names = sheets.flatMap((s) => s.result.placements.concat(s.result.basePlacements).map((p) => p.name));
  assert.equal(new Set(names).size, names.length, 'a merge never duplicates a piece');
  const total = items.map((it) => it.name).sort().join(',');
  assert.equal(names.slice().sort().join(','), total, 'a merge never loses a piece');
});

test('a base carries no artwork into the placement list', () => {
  // The PDF and the preview iterate result.placements and emit artwork layers
  // for each; a base must never reach them as an item.
  const r = packNesting([standi('s1'), base('b1')], { ...SHEET, fillBases: false });
  assert.equal(r.placements.some((p) => p._isBase), false);
  assert.equal(r.placements.every((p) => Array.isArray(p.cutPaths) && p.cutPaths.length > 0), true);
  assert.equal(r.basePlacements.every((p) => p._isBase), true);
  assert.equal(demandOf(r)[0].name, 'b1', 'the base keeps its row name for the report');
});
