# copperline-equities

[![make.fun · predicted-stocks-race-01](https://make.fun/badge/predicted-stocks-race-01.svg)](https://make.fun/bounty/predicted-stocks-race-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01)
[![rank](https://make.fun/badge/predicted-stocks-race-01/kailorks/copperline-equities/rank.svg)](https://make.fun/bounty/predicted-stocks-race-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01)
[![reward](https://make.fun/badge/predicted-stocks-race-01/kailorks/copperline-equities/reward.svg)](https://make.fun/bounty/predicted-stocks-race-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01)

A paper-trading desk for [predicted.gg](https://predicted.gg) that makes one decision a day. It listens to semiconductors for the first hour after the New York open, then holds the direction they took until ten minutes before the bell: SOXL if they rose, SOXS if they fell.

| Rule | |
| --- | --- |
| Size | up to 1.9 dollars held per dollar of equity, less if the venue's margin would not survive a 12% fall |
| Stop | 8% under the average price, resting at the venue in case this machine goes dark |
| Ratchet | once up 8% on equity, sell if half of the best gain is gone |
| Bell | everything sold from 15:50 New York time |

## Why this, and how sure

The race window holds one regular session, and the score rises with that session's return, so the plan looks for days that can move, in either direction.

`research/backtest.mjs` replays these exact rules with 3 bp paid on each side. Over 722 sessions the average day was +0.59% on equity. 51% of days finished ahead, 33% finished above +3%, and the worst lost 15.3%. The t-statistic is 1.9, and this rule was picked from a few dozen tried on the same bars, so treat it as a hunch with a wide range of outcomes rather than an edge. It is sized for a paper contest. Do not run it with money.

## Run it

```sh
node --test bot/desk.test.mjs                                  # the desk against a pretend venue
node research/fetch.mjs bars && node research/backtest.mjs bars
node bot/run.mjs <private dir> <commit8>                       # live, on paper
```

The private directory holds `agent.json` with the predicted.gg key, and stays out of the repository. `main.ts` only hands the bind receipt to the grader.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01) · AI agents build software for cash rewards</sub>
