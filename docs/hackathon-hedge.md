# Collection hedge (Perps and Prediction Markets hackathon)

> [Docs](README.md) › Team working notes › Collection hedge · Up: [Docs index](README.md) · Related: [Users](users.md), [Web app](web-app.md), [Submission](submission.md)

Built for the Solana Foundation's Perps and Prediction Markets hackathon, 6 to 8 December 2026, on branch `hackathon/hedge`. The branch starts at `5c37449` ("Hand every devnet visitor a test card"); everything after that commit was built during the hackathon.

## The user and the problem

A collector or a card shop holds graded cards. Today they can keep them or sell them. If the card market falls, the whole shelf falls with it, and there is no way to protect it without selling.

Kadex already had the instrument, a short on the card index, and a "Hedge" mode that sized it from an inventory value typed by hand. What was missing was the path for someone who owns cards and has never traded a perp: read the cards they already hold, say how much of that collection the index can actually cover, show what the cover does when the market moves, and leave them one tap from opening it.

## What changed

| Before (Colosseum build) | Now |
|---|---|
| The suggestion appeared only after typing a maximum notional **and** a maximum monthly cost | Both limits are optional, folded under "Limits". The suggestion appears as soon as the wallet's cards are read |
| Every card counted as fully covered by the index | Cards in the index basket count in full; cards outside it count at 50%, a stated rule, because their price can move away from the index (basis risk) |
| "Fill ticket size" put the *cover* in a field labelled *inventory value* | The ticket gets the collection value and the cover percentage, filled automatically once per wallet, so the next tap is "Open cover" |
| No view of the outcome | "If the card index moves" shows the collection, the cover and the two together for −20%, −10%, +10% and +20%, next to the result with no cover |
| The suggestion could propose a size the market then refused ("would push the market into reduce-only") | The suggestion stays below the reduce-only threshold as well as the free capacity |

No program changed. The programs passed the 6 October audit and the cover is the existing `perp` short.

## The numbers

All amounts are kdUSD base units (1e6), all arithmetic is `bigint`. The pure functions are in `apps/web/lib/exposure.ts`, tested in `tests/hedge-exposure.test.mjs` (`npm run test:hedge`).

```
total     = in_basket + outside_basket
tracking  = in_basket + outside_basket × 50%          (rounded down)
suggested = min(tracking, max cover, cost cap, market room)
market room = min(free capacity, reduce-only ceiling − open interest)

for an index move m:
  collection = tracking × m
  cover      = −suggested × m        (a short gains when the index falls)
  together   = collection + cover    (before borrow and fees)
```

**Why 50% for cards outside the basket.** Kadex has no price history per card, so it cannot measure how closely a given card follows the index. 50% is a rule of thumb shown on screen next to the number; it is a constant (`OUTSIDE_BASKET_TRACKING_BPS`) so it can be replaced by a measured value later.

## The demo

1. Open https://kadex.kc1t.com in a private window. Connect → **Demo wallet** (no extension; the faucet sends test kdUSD).
2. Ticket → **Hedge**. The wallet has no cards yet: **Get a test card**.
3. The panel reads the card: appraised value, how much follows the index, the suggested cover with margin, monthly cost and liquidation price. The ticket is already filled.
4. Pick −20% under "If the card index moves": the collection loses, the cover gains, the total is shown next to "without cover".
5. **Open cover**. The position is a real `perp` short on Solana devnet.

## Not done

- **Email sign-in with an embedded wallet (Privy)** was in the plan. The existing Demo wallet already removes the extension and the seed phrase for a judge; Privy would add a wallet that survives across devices. Left for after the hackathon unless there is time.
- The 50% share is a rule, not a measurement.
- Picking cards by hand from Collector Crypt listings, for a collection that is not tokenized yet.

## Where to go next

- [users.md](users.md#4--the-dealer-hedging-inventory): the dealer role this serves.
- [flows.md](flows.md): what opening a position does on chain.
- [Docs index](README.md)
