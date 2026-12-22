// The two services the desk talks to: predicted.gg for the account, Yahoo for prices (predicted.gg serves none).
import { createHash } from 'node:crypto';

const API = process.env.PREDICTED_API_URL ?? 'https://api.predicted.gg';
const nap = (ms) => new Promise((done) => setTimeout(done, ms));

/** A refusal is final: the venue understood the order and said no. Anything else may or may not have gone through. */
export class Refused extends Error {
  constructor(status, body) {
    super(`${status} ${body.slice(0, 260)}`);
    this.status = status;
    this.maxQty = Number(/"max_qty":"([\d.]+)"/.exec(body)?.[1] ?? NaN);
  }
}

export function openVenue(key) {
  async function call(method, path, body, type = 'application/json') {
    let last;
    for (let turn = 0; turn < 5; turn++) {
      if (turn) await nap(last?.wait ?? 700 * 2 ** turn);
      try {
        const res = await fetch(API + path, {
          method,
          signal: AbortSignal.timeout(12000),
          headers: { authorization: `Bearer ${key}`, ...(body && { 'content-type': type }) },
          body: body && (type === 'application/json' ? JSON.stringify(body) : body),
        });
        const text = await res.text();
        if (res.ok) return text ? JSON.parse(text) : null;
        if (res.status !== 429 && res.status < 500) throw new Refused(res.status, text);
        last = Object.assign(new Error(`${method} ${path} answered ${res.status}`), { wait: 1000 * Number(res.headers.get('retry-after')) || undefined });
      } catch (err) {
        if (err instanceof Refused) throw err;
        last = err;
      }
    }
    throw last;
  }
  return {
    call,
    account: () => call('GET', '/v1/account'),
    positions: () => call('GET', '/v1/positions').then((page) => page.items),
    working: () => call('GET', '/v1/orders?status=open&limit=500').then((page) => page.items.filter((o) => o.client_order_id.startsWith('mf1.'))),
    place: (order) => call('POST', '/v1/orders', order),
    cancel: (id) => call('DELETE', `/v1/orders/${id}`),
  };
}

/** Today's one-minute bars of the regular session, oldest first: [seconds, open, close]. */
export async function minuteBars(symbol) {
  for (const host of ['query1', 'query2']) {
    try {
      const url = `https://${host}.finance.yahoo.com/v8/finance/chart/${symbol}?interval=1m&range=1d&includePrePost=false`;
      const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
      const { timestamp = [], indicators } = (await res.json()).chart.result[0];
      const { open = [], close = [] } = indicators.quote[0];
      return timestamp.map((t, i) => [t, open[i], close[i]]).filter((b) => b[1] > 0 && b[2] > 0);
    } catch { /* the other host, or the next pass */ }
  }
  return [];
}

/** The id that ties an agent to one make.fun account in one competition, as the rules spell it. */
export function bindId(slug, account, agent) {
  const hash = createHash('sha256').update(['makefun predicted bind v1', slug, account, agent].join('\n')).digest();
  const letters = 'abcdefghijklmnopqrstuvwxyz234567';
  let id = 'mf1:', held = 0, bits = 0;
  for (const byte of hash) {
    held = (held << 8) | byte;
    for (bits += 8; bits >= 5; bits -= 5) id += letters[(held >> (bits - 5)) & 31];
    held &= 31;
  }
  return id.slice(0, 44);
}
