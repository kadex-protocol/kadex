// Collection exposure and hedge scenarios (apps/web/lib/exposure.ts).
// Runs with Node's built-in type stripping: node --test tests/hedge-exposure.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BPS,
  OUTSIDE_BASKET_TRACKING_BPS,
  collectionExposure,
  coverPercent,
  hedgeScenario,
} from "../apps/web/lib/exposure.ts";

const usd = (n) => BigInt(n) * 1_000_000n;

test("cards in the basket count in full", () => {
  const e = collectionExposure(usd(3650), 0n);
  assert.equal(e.total, usd(3650));
  assert.equal(e.tracking, usd(3650));
  assert.equal(e.trackingBps, BPS);
});

test("cards outside the basket count at the stated share", () => {
  const e = collectionExposure(usd(1000), usd(2000));
  assert.equal(OUTSIDE_BASKET_TRACKING_BPS, 5_000n);
  assert.equal(e.tracking, usd(2000));
  assert.equal(e.trackingBps, 6_666n);
});

test("the outside share rounds down, never over-covering", () => {
  const e = collectionExposure(0n, 3n, 5_000n);
  assert.equal(e.tracking, 1n);
});

test("an empty collection has no exposure and no ratio", () => {
  const e = collectionExposure(0n, 0n);
  assert.equal(e.tracking, 0n);
  assert.equal(e.trackingBps, 0n);
});

test("negative values and shares out of range are refused", () => {
  assert.throws(() => collectionExposure(-1n, 0n), RangeError);
  assert.throws(() => collectionExposure(0n, -1n), RangeError);
  assert.throws(() => collectionExposure(0n, 0n, BPS + 1n), RangeError);
  assert.throws(() => collectionExposure(0n, 0n, -1n), RangeError);
  assert.throws(() => hedgeScenario(-1n, 0n, 0n), RangeError);
});

test("a full cover offsets an index fall", () => {
  const s = hedgeScenario(usd(3650), usd(3650), -1_000n);
  assert.equal(s.collection, -usd(365));
  assert.equal(s.hedge, usd(365));
  assert.equal(s.net, 0n);
});

test("a full cover gives up the gain when the index rises", () => {
  const s = hedgeScenario(usd(3650), usd(3650), 2_000n);
  assert.equal(s.collection, usd(730));
  assert.equal(s.hedge, -usd(730));
  assert.equal(s.net, 0n);
});

test("a partial cover leaves the rest of the move", () => {
  const s = hedgeScenario(usd(1000), usd(600), -2_000n);
  assert.equal(s.collection, -usd(200));
  assert.equal(s.hedge, usd(120));
  assert.equal(s.net, -usd(80));
});

test("no cover is the bare collection", () => {
  const s = hedgeScenario(usd(1000), 0n, -1_000n);
  assert.equal(s.hedge, 0n);
  assert.equal(s.net, s.collection);
});

test("cover percent rounds to the nearest whole and stays in 1..100", () => {
  assert.equal(coverPercent(usd(2000), usd(3000)), 67);
  assert.equal(coverPercent(usd(3650), usd(3650)), 100);
  assert.equal(coverPercent(usd(5000), usd(3650)), 100);
  assert.equal(coverPercent(1n, usd(3650)), 1);
  assert.equal(coverPercent(0n, usd(3650)), 0);
  assert.equal(coverPercent(usd(1), 0n), 0);
});
