# Strategy

## The market

cbBTC/USDC on 1-minute bars, dev window 1,440 bars (24h). Measured on the
kit's dev data:

- 1-minute log-return SD ~5.7 bps; median |return| 0.7 bps; 30% of bars flat.
- Net drift over the dev window +104 bps, but hourly returns range
  −104 to +121 bps, and one 4-hour block falls −157 bps while another
  rises +222 bps. The race window (4h) is a fresh draw from that regime mix.
- Round-trip cost at the 100 USDC minimum size is ~15 bps: 4 bps fee +
  2 bps slippage each way, ~1.5 bps price impact a leg (pool depth
  ~640k USDC). At full 1,000 USDC size the round trip is ~43 bps.

## What does not work

- **Trend systems (EMA cross, momentum, RSI/Bollinger, ADX):** graded
  −41 to −91 USDC on dev. The lagging entries buy tops and sell bottoms,
  and the whipsaw plus fees dominate. Buy-and-hold makes +6.39 USDC with
  1 trade, but 1 trade fails the race guardrail (≥20 trades).
- **A fixed wide grid (15–30 bps steps):** profitable on dev (+13.8 USDC
  at 20 bps) but only 2–8 trades per 4-hour block — it goes silent in
  quiet windows and fails the guardrail there.
- **Stop-losses and trailing stops:** each was tried; they cut the
  waterfall block's loss but also dump the position into the pullback
  after the +137 bps spike block, so net dev PnL falls.

## What this bot does

A small asymmetric grid around the **last fill price** (the reference
walks with the market):

- buy 100 USDC when the close is ≥5 bps below the last fill;
- sell 100 USDC worth when the close is ≥8 bps above the last fill;
- position capped at 950 USDC of value; long only; at most one order
  per bar; max slippage 100 bps.

A 13 bps gross move per round trip against ~15 bps cost is near
breakeven on the spread alone; the profit comes from the drift the grid
stays invested in plus the overshoot of fills past the triggers.

## The pace keeper (trade-count guardrail)

The race needs ≥20 filled trades in 240 bars. Quiet 4-hour blocks only
move ~50 bps, so a fixed grid makes 9–16 trades there. The bot tracks
its filled trades (from the harness's fill reports) against a pace of
22 fills per 240 bars; while more than 2 fills behind that pace it
tightens the grid to 2 bps steps, trading the small wiggles at a small
expected loss just to keep the count up. The pace is capped at 22, so
on the 1,440-bar dev window the keeper stays quiet once the bot is
ahead of it.

## Local backtest (exact fill model, calibrated to the official grader)

The backtester replicates the harness's fill model (fee, slippage,
constant-product impact against each bar's open depth, 1-bar latency)
and reproduces the official `ema-cross` baseline grade to within $0.01.

| config | dev PnL | dev trades | median 4h block | worst 4h block |
|---|---|---|---|---|
| chosen: grid 5/8 + pace keeper (2 bps, target 22) | **+6.21 USDC** | 63 | −0.85 USDC / 27 trades | −14.93 USDC / 27 trades |
| neighbours (buy 4–6, sell 6–12, micro 2–3 bps) | +4.63 to +6.21 | 37–112 | −0.7 to −1.3 | −12.5 to −15.1 |

Every 4-hour block of the dev window makes ≥21 trades (median 27),
so the guardrail holds across regimes; max drawdown on dev is ~2%,
far under the 25% limit. The parameters are not a knife-edge: all
neighbouring values pass the dev gate with a positive margin.

## Risks

- A waterfall block like dev block 4 (−157 bps in 4h) costs ~−15 USDC:
  the grid accumulates a long position into the fall. Accepted: the
  drawdown stays ~2% and the dev gate still passes with margin.
- The race window is unseen; if it is quieter than any dev block the
  pace keeper pays a little spread to hold the trade count, and if it
  is a waterfall the bot loses with the market. Both are priced into
  the design.
