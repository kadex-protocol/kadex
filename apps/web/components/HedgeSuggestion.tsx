"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { coreAssetOwner } from "@kadex/sdk";
import { parseAmount } from "@/lib/amount";
import { CLUSTER, USD_LABEL, type Cluster } from "@/lib/cluster";
import { loadVaultCards, type VaultCard } from "@/lib/collectorCrypt";
import { suggestHedge } from "@/lib/hedge";
import { collectionExposure, coverPercent, hedgeScenario, OUTSIDE_BASKET_TRACKING_BPS } from "@/lib/exposure";
import { CONSTITUENTS, fmtPrice, fmtUsd, IS_SAMPLE, loadVaultedCards, type MarketSnapshot } from "@/lib/market";
import { readLedger, walletOf } from "@/lib/sim";
import { loadTestCardRecord } from "@/lib/testCards";
import { ClaimTestCard } from "@/components/ClaimTestCard";

const basketAssets = new Set(CONSTITUENTS.map((card) => card.asset));

type Holding = Pick<VaultCard, "nftAddress" | "insuredValueUsdc">;

// A monthly cost cap nobody reaches: the cost limit is optional.
const NO_LIMIT = 10n ** 18n;

// Index moves the scenario panel shows, in bps.
const MOVES = [-2_000n, -1_000n, 1_000n, 2_000n];

const signedUsd = (x: bigint) => `${x < 0n ? "\u2212" : x > 0n ? "+" : ""}$${fmtUsd(x < 0n ? -x : x, 2)}`;

async function testCardHoldings({ connection }: Cluster, owner: PublicKey): Promise<Holding[]> {
  const record = await loadTestCardRecord(owner.toBase58());
  const twins = record.cards.filter((twin) => record.owned.includes(twin.asset));
  const [accounts, vaulted] = await Promise.all([
    twins.length === 0 ? [] : connection.getMultipleAccountsInfo(twins.map((twin) => new PublicKey(twin.asset))),
    loadVaultedCards(owner),
  ]);
  const held = twins.filter((_, i) => {
    const account = accounts[i];
    try {
      return !!account && coreAssetOwner(account.owner, account.data).equals(owner);
    } catch {
      return false;
    }
  });
  return [
    ...held.map((twin) => ({ nftAddress: twin.mainnet, insuredValueUsdc: BigInt(Math.round(twin.valueUsd * 1_000_000)) })),
    ...vaulted.filter((card) => card.deposited).map((card) => ({ nftAddress: card.nftAddress, insuredValueUsdc: card.minted })),
  ];
}


export function HedgeSuggestion({
  snapshot,
  owner,
  coverNotional,
  onFill,
}: {
  snapshot: MarketSnapshot;
  owner: PublicKey | null;
  /** The cover the ticket would open now, so the scenario matches the button. */
  coverNotional: bigint;
  /** Puts the collection value in the ticket and sets the cover to `percent` of it. */
  onFill(collectionValue: bigint, percent: number): void;
}) {
  const ownerAddress = owner?.toBase58() ?? null;
  const [cards, setCards] = useState<Holding[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [maxNotional, setMaxNotional] = useState("");
  const [maxMonthlyCost, setMaxMonthlyCost] = useState("");
  const [move, setMove] = useState(-1_000n);
  const autoFilled = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    setCards(null);
    setFailure(null);
    if (!ownerAddress) return;

    const load = async () => {
      const all: VaultCard[] = [];
      const seen = new Set<string>();
      let cursor: string | null = null;

      do {
        const page = await loadVaultCards(cursor, {
          search: "",
          owner: ownerAddress,
          group: null,
        });
        all.push(...page.cards);
        cursor = page.nextCursor;
        if (cursor && seen.has(cursor)) throw new Error("Inventory pagination repeated.");
        if (cursor) seen.add(cursor);
      } while (cursor);

      const simulated = IS_SAMPLE
        ? walletOf(readLedger(), ownerAddress).cards.map((card) => ({ nftAddress: card.nftAddress, insuredValueUsdc: card.minted }))
        : [];
      const copies = CLUSTER && CLUSTER.network !== "mainnet" ? await testCardHoldings(CLUSTER, new PublicKey(ownerAddress)) : [];
      if (live) setCards([...all, ...simulated, ...copies]);
    };

    void load().catch((error: unknown) => {
      if (live) setFailure(error instanceof Error ? error.message : "Could not load inventory.");
    });

    return () => {
      live = false;
    };
  }, [ownerAddress, version]);

  const { inBasketValue, outsideBasketValue } = useMemo(
    () =>
      (cards ?? []).reduce(
        (values, card) => {
          if (basketAssets.has(card.nftAddress)) values.inBasketValue += card.insuredValueUsdc;
          else values.outsideBasketValue += card.insuredValueUsdc;
          return values;
        },
        { inBasketValue: 0n, outsideBasketValue: 0n },
      ),
    [cards],
  );

  const exposure = useMemo(() => collectionExposure(inBasketValue, outsideBasketValue), [inBasketValue, outsideBasketValue]);

  // Both limits are optional: blank means "no limit", so the suggestion shows
  // as soon as the wallet is read. The target is the tracking value, not the
  // whole collection, so cards outside the basket are only partly covered.
  const notionalLimit = maxNotional.trim() === "" ? exposure.tracking : parseAmount(maxNotional);
  const costLimit = maxMonthlyCost.trim() === "" ? NO_LIMIT : parseAmount(maxMonthlyCost);
  const validLimits = notionalLimit !== null && notionalLimit >= 0n && costLimit !== null && costLimit >= 0n;
  const suggestion =
    cards && cards.length > 0 && validLimits
      ? suggestHedge(exposure.inBasket, exposure.tracking - exposure.inBasket, snapshot, {
          maxNotional: notionalLimit,
          maxMonthlyCost: costLimit,
        })
      : null;
  const suggestedPct = suggestion ? coverPercent(suggestion.notional, exposure.total) : 0;
  const usable = suggestion !== null && suggestion.notional > 0n && suggestion.problem === null;

  // Fill the ticket once per wallet, so opening the cover is one tap away.
  useEffect(() => {
    if (!ownerAddress || !usable || autoFilled.current === ownerAddress) return;
    autoFilled.current = ownerAddress;
    onFill(exposure.total, suggestedPct);
  }, [ownerAddress, usable, exposure.total, suggestedPct, onFill]);

  const scenario = hedgeScenario(exposure.tracking, coverNotional, move);
  const bare = hedgeScenario(exposure.tracking, 0n, move);
  const pctOf = (bps: bigint) => `${(Number(bps) / 100).toFixed(0)}%`;

  if (!ownerAddress) return <p className="hint">Connect a wallet to read your card inventory.</p>;
  if (failure) return <p className="hint bad" role="alert">{failure}</p>;
  if (cards === null) return <p className="hint">Reading your card inventory…</p>;
  if (cards.length === 0) {
    return (
      <>
        <p className="hint">{IS_SAMPLE || CLUSTER?.network !== "mainnet" ? "No cards in this wallet yet. Vault one to size a hedge against it." : "No Collector Crypt cards found for this wallet."}</p>
        <ClaimTestCard onClaimed={() => setVersion((v) => v + 1)} />
      </>
    );
  }

  return (
    <section className="panel" aria-label="Collection hedge">
      <p className="kicker">Your collection</p>
      <div className="rows" style={{ marginBottom: 12 }}>
        <div><span>Cards read from this wallet</span><b>{cards.length}</b></div>
        <div><span>Appraised value</span><b>${fmtUsd(exposure.total, 2)}</b></div>
        <div><span>In the index basket · counted in full</span><b>${fmtUsd(exposure.inBasket, 2)}</b></div>
        <div><span>Outside the basket · counted at {pctOf(OUTSIDE_BASKET_TRACKING_BPS)}</span><b>${fmtUsd(exposure.outsideBasket, 2)}</b></div>
        <div className="hi"><span>Follows the index</span><b>${fmtUsd(exposure.tracking, 2)} · {pctOf(exposure.trackingBps)}</b></div>
      </div>

      {!validLimits ? (
        <p className="hint bad">Enter the limits as plain numbers, or leave them blank.</p>
      ) : suggestion ? (
        <>
          <p className="kicker" style={{ marginTop: 8 }}>Suggested cover</p>
          <div className="rows">
            <div><span>Short on the index</span><b>{fmtUsd(suggestion.notional, 2)} {USD_LABEL} · {suggestedPct}% of the collection</b></div>
            <div><span>Margin</span><b>{fmtUsd(suggestion.margin, 2)} {USD_LABEL}</b></div>
            <div><span>Cost per month</span><b>{fmtUsd(suggestion.monthlyBorrowCost, 2)} {USD_LABEL}</b></div>
            <div><span>Liquidation price</span><b>{suggestion.notional > 0n ? fmtPrice(suggestion.liquidationPrice) : "\u2014"}</b></div>
            <div><span>Sized by</span><b>{suggestion.bound === "inventory" ? "what follows the index" : suggestion.bound}</b></div>
          </div>
          {suggestion.problem && <p className="hint bad">{suggestion.problem}</p>}
          <button className="btn" type="button" disabled={!usable} onClick={() => onFill(exposure.total, suggestedPct)} style={{ marginTop: 12 }}>
            Use this cover
          </button>
        </>
      ) : null}

      <div aria-label="If the index moves" style={{ marginTop: 16 }}>
        <p className="kicker">If the card index moves</p>
        <div className="pct" role="group" aria-label="Index move">
          {MOVES.map((m) => (
            <button key={String(m)} type="button" aria-pressed={m === move} onClick={() => setMove(m)}>
              {m > 0n ? "+" : "\u2212"}{(Number(m < 0n ? -m : m) / 100).toFixed(0)}%
            </button>
          ))}
        </div>
        <div className="rows" style={{ marginTop: 8 }}>
          <div><span>Collection</span><b className={scenario.collection < 0n ? "down" : "up"}>{signedUsd(scenario.collection)}</b></div>
          <div><span>Cover ({fmtUsd(coverNotional, 2)} short)</span><b className={scenario.hedge < 0n ? "down" : "up"}>{signedUsd(scenario.hedge)}</b></div>
          <div className="hi"><span>Together</span><b className={scenario.net < 0n ? "down" : "up"}>{signedUsd(scenario.net)}</b></div>
          <div><span>Without cover</span><b>{signedUsd(bare.net)}</b></div>
        </div>
        <p className="hint">Before borrow and fees. Assumes the part that follows the index moves with it.</p>
      </div>

      <details className="acc">
        <summary>Limits (optional)</summary>
        <div className="field">
          <span>Maximum cover · {USD_LABEL}</span>
          <input inputMode="decimal" placeholder="No limit" value={maxNotional} onChange={(event) => setMaxNotional(event.target.value)} />
        </div>
        <div className="field">
          <span>Maximum cost per month · {USD_LABEL}</span>
          <input inputMode="decimal" placeholder="No limit" value={maxMonthlyCost} onChange={(event) => setMaxMonthlyCost(event.target.value)} />
        </div>
      </details>

      <p className="hint">
        The cover is a short on the Kadex index, a proxy for your cards. Cards outside the basket can move differently from the index (basis risk), so only {pctOf(OUTSIDE_BASKET_TRACKING_BPS)} of their value is counted. If the market rises, the cover loses and your cards gain.
      </p>
      {IS_SAMPLE && <p className="hint">The hedge quote uses sample market data.</p>}
    </section>
  );
}
