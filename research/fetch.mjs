// Yahoo bars for the backtest. Usage: node research/fetch.mjs <dir>    writes <dir>/{hour,five}-{SOXL,SOXS}.json
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
mkdirSync(dir, { recursive: true });
const jobs = ['SOXL', 'SOXS'].flatMap((s) => [['hour', s, 'interval=1h&range=730d'], ['five', s, 'interval=5m&range=60d']]);
await Promise.all(jobs.map(async ([name, symbol, query]) => {
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?${query}`, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) });
  const { timestamp, indicators } = (await res.json()).chart.result[0];
  const { open, high, low, close } = indicators.quote[0];
  const bars = timestamp.map((t, i) => [t, open[i], high[i], low[i], close[i]]).filter((b) => b[4]);
  writeFileSync(join(dir, `${name}-${symbol}.json`), JSON.stringify(bars));
  console.log(name, symbol, bars.length);
}));
