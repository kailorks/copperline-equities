// Replays the plan day by day. Usage: node research/backtest.mjs <dir> [plan overrides as JSON]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PLAN, side, verdict } from '../bot/strategy.mjs';

const [dir, overrides = '{}'] = process.argv.slice(2);
const plan = { ...PLAN, ...JSON.parse(overrides) };
const COST = 0.0003; // paid on every dollar bought and again on every dollar sold

// Bars of each regular session, keyed by day. The first bar of a day is the 9:30 one, so minutes count from there.
function sessions(name, symbol, perDay) {
  const days = new Map();
  for (const bar of JSON.parse(readFileSync(join(dir, `${name}-${symbol}.json`), 'utf8'))) {
    const day = Math.floor(bar[0] / 86400);
    days.set(day, [...(days.get(day) ?? []), bar]);
  }
  return new Map([...days].filter(([, bars]) => bars.length >= perDay));
}

function replay(up, down, step) {
  const start = plan.listen / step;
  const pick = side(up[0][1], up[start - 1][4], plan);
  if (!pick) return 0;
  const bars = pick === plan.long ? up : down;
  const cost = bars[start][1];
  let best = 0;
  for (let i = start; i < bars.length; i++) {
    const [, open, , low, close] = bars[i];
    const floor = cost * (1 - plan.stop);
    if (low <= floor) return plan.gross * (Math.min(open, floor) / cost - 1 - 2 * COST); // the stop resting at the venue
    const gain = plan.gross * (close / cost - 1);
    best = Math.max(best, gain);
    if (verdict({ minute: (i + 1) * step, price: close, cost, gain, best }, plan)) return gain - plan.gross * 2 * COST;
  }
  return plan.gross * (bars.at(-1)[4] / cost - 1 - 2 * COST);
}

for (const [name, step, perDay] of [['hour', 60, 7], ['five', 5, 77]]) {
  const up = sessions(name, plan.long, perDay), down = sessions(name, plan.short, perDay);
  const r = [...up.keys()].filter((d) => down.has(d)).map((d) => replay(up.get(d), down.get(d), step));
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / r.length);
  const above = (x) => `${Math.round((100 * r.filter((v) => v > x).length) / r.length)}%`;
  console.log(`${name.padEnd(5)}${r.length} days  mean ${(100 * mean).toFixed(2)}%  t ${((mean / sd) * Math.sqrt(r.length)).toFixed(1)}  above 0: ${above(0)}  1.5%: ${above(0.015)}  3%: ${above(0.03)}  8%: ${above(0.08)}  worst ${(100 * Math.min(...r)).toFixed(1)}%`);
}
