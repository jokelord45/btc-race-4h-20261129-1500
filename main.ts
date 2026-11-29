// Grid scalper for the BTC scalp race (cbBTC/USDC, 1-minute bars).
//
// Idea: the pool price on 1-minute bars is a slow, noisy walk (1-min return
// SD ~6 bps) with a round-trip cost of ~15 bps at the minimum 100 USDC size
// (4 bps fee + 2 bps slippage each way, ~1.5 bps of price impact a leg).
// A plain trend system churns itself to death at that cost, and a bot that
// never trades scores exactly 0 and fails the dev gate. So this bot runs a
// small asymmetric price grid around its last fill:
//
//   - buy 100 USDC whenever the close falls 5 bps below the last fill price,
//     while the position is worth under 950 USDC and cash covers the buy;
//   - sell 100 USDC worth whenever the close rises 8 bps above the last fill;
//   - the last fill price becomes the new grid reference, so the grid walks
//     with the market instead of anchoring to a stale level.
//
// The 5/8 bps steps are just wide enough to clear the ~15 bps round-trip
// cost (a 13 bps gross move per round trip), and the 100 USDC size keeps
// price impact near its floor. The grid buys dips and sells rips, so it
// earns the range and stays invested through the drift, and it never
// shorts, never uses leverage and never holds more than one position.
//
// The race also needs at least 20 filled trades in 240 bars, and quiet
// 4-hour windows barely move 50 bps, so a fixed grid can go silent there.
// A pace keeper watches the filled-trade count: it wants 22 fills per
// 240 bars, and while the bot is more than 2 fills behind that pace it
// tightens the grid to 2 bps steps, which trades the small wiggles at a
// small expected loss, just enough to keep the count up. The pace is
// capped at 22, so on a long window (the 1,440-bar dev window) the keeper
// stays quiet once the bot is ahead of it.
//
// Everything is deterministic: no randomness, no wall clock, no environment
// reads. The grid reference is the fill price the harness reports, and the
// trade count is the fills the harness reports, so two runs on the same
// data produce the same orders byte for byte.

import { runBars, type BarsState, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** 100 USDC, the minimum buy notional, in micro-USDC (quote units). */
const TRADE_USDC = 100_000_000n;
/** Never let the position grow past this value (micro-USDC) at the close. */
const POSITION_CAP = 950_000_000n;
/** Grid steps in basis points: buy dips / sell rips. */
const BUY_BPS = 5;
const SELL_BPS = 8;
/** Tightened steps while the bot is behind its trade pace. */
const MICRO_BUY_BPS = 2;
const MICRO_SELL_BPS = 2;
/** The race wants 20 fills per 240 bars; aim a little above it. */
const PACE_TRADES = 22;
const PACE_BARS = 240;
/** How many fills behind the pace the bot tolerates before tightening. */
const PACE_SLACK = 2;
/** 1% past the close: a fill past it is refused rather than chased. */
const MAX_SLIPPAGE_BPS = 100;

const BPS_DEN = 10_000n;

/** The quantity of the symbol worth `target` quote units at `price`.
 * Rounded UP: a sell sized from this must clear the minimum notional at
 * the decision close, and truncating down can leave it a micro-unit short
 * of that floor and rejected. */
function qtyFor(state: BarsState, price: bigint, target: bigint): bigint {
  const s = state.symbols.get(SYMBOL)!;
  const quoteScale = BigInt(state.hello.capital.quote_scale);
  const num = target * 10n ** BigInt(s.qty_scale + s.price_scale);
  const den = price * 10n ** quoteScale;
  return (num + den - 1n) / den;
}

/** True when `close` is at least `bps` below `ref` (integer math, exact). */
function belowBy(close: bigint, ref: bigint, bps: number): boolean {
  return close * BPS_DEN <= ref * (BPS_DEN - BigInt(bps));
}

/** True when `close` is at least `bps` above `ref` (integer math, exact). */
function aboveBy(close: bigint, ref: bigint, bps: number): boolean {
  return close * BPS_DEN >= ref * (BPS_DEN + BigInt(bps));
}

let ref: bigint | null = null;
let filledTrades = 0;
let barsSeen = 0;

await runBars({
  onBatch(state, batch: Batch) {
    barsSeen++;
    // Fold in the fills of the previous batch's orders: the grid reference
    // is the last fill price, and the trade count is the fills, both as
    // the harness reports them.
    for (const fill of batch.fills) {
      if (fill.symbol !== SYMBOL || fill.status !== 'filled') continue;
      filledTrades++;
      if (fill.price !== undefined && fill.price !== null) ref = BigInt(fill.price);
    }
    if (state.warmingUp) return [];

    const close = state.close(SYMBOL);
    if (close === null) return [];
    const held = state.positions.get(SYMBOL);
    const heldQty = held?.qty ?? 0n;
    const heldValue = state.value(SYMBOL, heldQty, close);

    // Pace keeper: 22 fills per 240 bars, capped, with a 2-fill slack.
    const pace = (Math.min(barsSeen, PACE_BARS) * PACE_TRADES) / PACE_BARS;
    const behind = pace - filledTrades > PACE_SLACK;
    const buyBps = behind ? MICRO_BUY_BPS : BUY_BPS;
    const sellBps = behind ? MICRO_SELL_BPS : SELL_BPS;

    const orders: (BuyInput | SellInput)[] = [];

    // First bar with history behind it: open the position with the minimum size.
    if (ref === null) {
      if (barsSeen >= 2 && state.cash >= TRADE_USDC) {
        orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: TRADE_USDC, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
      return orders;
    }

    if (belowBy(close, ref, buyBps) && heldValue < POSITION_CAP && state.cash >= TRADE_USDC) {
      orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: TRADE_USDC, max_slippage_bps: MAX_SLIPPAGE_BPS });
    } else if (aboveBy(close, ref, sellBps) && heldQty > 0n) {
      const slice = qtyFor(state, close, TRADE_USDC);
      // Sell one 100 USDC slice; when the whole position is about one
      // slice, empty it instead (an emptying sell may be below the minimum).
      const sellQty = heldQty <= slice ? heldQty : slice;
      if (sellQty > 0n) {
        orders.push({ side: 'sell', symbol: SYMBOL, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }
    return orders;
  },
});
