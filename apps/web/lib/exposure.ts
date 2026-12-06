// Collection exposure and hedge scenarios. Pure bigint arithmetic, no
// imports, so it runs under `node --test` with type stripping and stays easy
// to check by hand. Amounts are in kdUSD base units (1e6); ratios in bps.

export const BPS = 10_000n;

/**
 * Share of a card outside the index basket that is counted as following the
 * index. A stated rule of thumb, shown to the user next to the number, not a
 * measured beta: Kadex has no price history per card to measure one from.
 * Cards inside the basket count in full.
 */
export const OUTSIDE_BASKET_TRACKING_BPS = 5_000n;

export interface CollectionExposure {
  /** Appraised value of every card read from the wallet. */
  total: bigint;
  inBasket: bigint;
  outsideBasket: bigint;
  /** The part of the collection the index hedge can cover. */
  tracking: bigint;
  /** tracking / total, in bps. 0 for an empty collection. */
  trackingBps: bigint;
}

export function collectionExposure(
  inBasket: bigint,
  outsideBasket: bigint,
  outsideTrackingBps: bigint = OUTSIDE_BASKET_TRACKING_BPS,
): CollectionExposure {
  if (inBasket < 0n || outsideBasket < 0n) throw new RangeError("Card values cannot be negative.");
  if (outsideTrackingBps < 0n || outsideTrackingBps > BPS) throw new RangeError("Tracking share must be between 0 and 100%.");
  const total = inBasket + outsideBasket;
  // Round the outside share down: the suggestion never covers more than the rule says.
  const tracking = inBasket + (outsideBasket * outsideTrackingBps) / BPS;
  return {
    total,
    inBasket,
    outsideBasket,
    tracking,
    trackingBps: total > 0n ? (tracking * BPS) / total : 0n,
  };
}

export interface HedgeScenario {
  /** Index move in bps: -1000 is the index falling 10%. */
  moveBps: bigint;
  /** Change in the collection's value, assuming it follows the index. */
  collection: bigint;
  /** Profit or loss of the short cover, before borrow and fees. */
  hedge: bigint;
  /** collection + hedge. */
  net: bigint;
}

/**
 * What happens to collection and cover when the index moves by `moveBps`.
 * The collection side uses the tracking value, the same assumption the
 * suggestion was sized on; the cover is a short, so it gains when the index
 * falls. Borrow and fees are left out and shown beside it.
 */
export function hedgeScenario(trackingValue: bigint, coverNotional: bigint, moveBps: bigint): HedgeScenario {
  if (trackingValue < 0n || coverNotional < 0n) throw new RangeError("Values cannot be negative.");
  const collection = (trackingValue * moveBps) / BPS;
  const hedge = -(coverNotional * moveBps) / BPS;
  return { moveBps, collection, hedge, net: collection + hedge };
}

/** Cover as a whole percentage of the collection, for the ticket's slider. */
export function coverPercent(coverNotional: bigint, total: bigint): number {
  if (total <= 0n || coverNotional <= 0n) return 0;
  const pct = Number((coverNotional * 100n + total / 2n) / total);
  return Math.max(1, Math.min(100, pct));
}
