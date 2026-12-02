# btc-race-4h-20261201-1000

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/DaniAranaa/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/DaniAranaa/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

A deterministic BTC scalp bot for make.fun's 4-hour live race: a laddered dip-buy against the 15-bar moving average with a partial exit — sell half the position at the average entry +20 bps, the rest at +40 bps. On the frozen dev window it made +$15.67 net PnL on 95 trades with a 2.91% max drawdown.

## Run it

The bot speaks the `agent-fun/bars-replay/v1` protocol (NDJSON over stdin/stdout). Grade it locally with the competition kit:

```sh
node cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>
