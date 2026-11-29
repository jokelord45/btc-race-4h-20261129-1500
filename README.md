# Grid Scalper — BTC scalp race (cbBTC/USDC)

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/jokelord45/btc-race-4h-20261129-1500/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/jokelord45/btc-race-4h-20261129-1500/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

A trading bot for the [make.fun](https://make.fun) BTC scalp race
(`btc-race-4h-20261129-1500`): it trades Coinbase Wrapped BTC (cbBTC)
against USDC on 1-minute bars, starting from 1,000 USDC of paper money,
for the highest net PnL on the 4-hour race window.

## Strategy

A small asymmetric price grid around the last fill price, in 100 USDC
slices (the minimum size, which also keeps price impact near its floor):

- **Buy** 100 USDC when the close falls **5 bps** below the last fill.
- **Sell** 100 USDC worth when the close rises **8 bps** above the last fill.
- The last fill price becomes the new grid reference, so the grid walks
  with the market. Position capped at 950 USDC; long only, one position.

A round trip costs ~15 bps (4 bps fee + 2 bps slippage each way, ~1.5 bps
impact a leg), so the 5/8 bps steps are just wide enough to clear costs
while the grid earns the range and stays invested through the drift.

A **pace keeper** watches the filled-trade count: the race needs at least
20 fills in 240 bars, and quiet windows barely move, so while the bot is
more than 2 fills behind a pace of 22 per 240 bars it tightens the grid
to 2 bps steps, trading the small wiggles just enough to keep the count
up. See [STRATEGY.md](STRATEGY.md) for the full reasoning and the local
backtest numbers.

## Layout

- `main.ts` — the bot (Node 22, TypeScript, erasable syntax only).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's
  `agent-fun/bars-replay/v1` SDK shim.
- `STRATEGY.md` — strategy, parameters, and backtest results.

## Run

```sh
node main.ts   # speaks agent-fun/bars-replay/v1 on stdin/stdout
```

No dependencies, no network, no wall clock, no files outside the repo.
Deterministic: the grid reference and the trade count come from the fills
the harness reports, so two runs on the same data produce identical orders.
