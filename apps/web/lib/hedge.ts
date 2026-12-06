import { WAD } from "@kadex/types";
import { borrowSpread, quote, type MarketSnapshot } from "@/lib/market";

export interface HedgeLimits {
  maxNotional: bigint;
  maxMonthlyCost: bigint;
}

export type HedgeBound =
  | "inventory"
  | "maximum notional"
  | "maximum monthly cost"
  | "market capacity";

export interface HedgeSuggestionResult {
  notional: bigint;
  hedgeRatio: bigint;
  margin: bigint;
  monthlyBorrowCost: bigint;
  liquidationPrice: bigint;
  bound: HedgeBound;
  problem: string | null;
}

export function suggestHedge(
  inBasketValue: bigint,
  outsideBasketValue: bigint,
  snapshot: MarketSnapshot,
  limits: HedgeLimits,
): HedgeSuggestionResult {
  const inventory = inBasketValue + outsideBasketValue;
  const spread = borrowSpread(snapshot);
  const monthlyRate = snapshot.borrow.short * 720n;
  const monthlyCostCap =
    spread.shortMonthly > 0 && monthlyRate > 0n
      ? (limits.maxMonthlyCost * WAD) / monthlyRate
      : inventory;
  // The market turns reduce-only once open interest reaches this share of the
  // cap, which can bind before the free capacity does. Stay strictly below it,
  // as quote() requires, or the suggestion is a size the market refuses.
  const { cap } = snapshot.capacity;
  const openInterest = snapshot.market.oiLong + snapshot.market.oiShort;
  const reduceOnlyCeiling = cap > 0n ? (cap * snapshot.pool.params.reduceOnlyUtilization - 1n) / WAD : 0n;
  const reduceOnlyRoom = cap > 0n ? (reduceOnlyCeiling > openInterest ? reduceOnlyCeiling - openInterest : 0n) : snapshot.capacity.free;
  const marketRoom = reduceOnlyRoom < snapshot.capacity.free ? reduceOnlyRoom : snapshot.capacity.free;
  const candidates: { value: bigint; bound: HedgeBound }[] = [
    { value: inventory, bound: "inventory" },
    { value: limits.maxNotional, bound: "maximum notional" },
    { value: monthlyCostCap, bound: "maximum monthly cost" },
    { value: marketRoom, bound: "market capacity" },
  ];
  const binding = candidates.reduce((smallest, candidate) =>
    candidate.value < smallest.value ? candidate : smallest,
  );
  const notional = binding.value > 0n ? binding.value : 0n;
  const order = quote(snapshot, "short", notional);

  return {
    notional,
    hedgeRatio: inventory > 0n ? (notional * WAD) / inventory : 0n,
    margin: order.margin,
    monthlyBorrowCost:
      notional > 0n ? (notional * monthlyRate + WAD - 1n) / WAD : 0n,
    liquidationPrice: order.liquidationPrice,
    bound: binding.bound,
    problem: order.problem,
  };
}
