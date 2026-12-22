// The desk as a state machine: wait, enter, hold, exit, done. One call of `pass` does one small thing and saves.
// Holdings and margin are read back from the venue every time, so a restart carries on from what is really owned.
import { PLAN, safeGross, side, verdict } from './strategy.mjs';
import { Refused } from './venue.mjs';

export const SLICES = 14; // orders in the entry: the race wants ten fills, and this machine may be off by the time of the exit
const GUESS = 0.75; // maintenance margin assumed until the venue shows the real one

export const fresh = () => ({ phase: 'wait', n: 0, best: 0, refusals: 0 });

export async function pass({ venue, bars, state, save, log, commit8, open, now, plan = PLAN }) {
  const minute = (now - open) / 60e3;
  const go = (phase, note) => { Object.assign(state, { phase }); save(); log(`${phase}: ${note}`); };

  // Saved before it is sent. If the reply is lost, the next pass sends the same id and the venue answers the first order.
  async function send(order) {
    state.inFlight = { client_order_id: `mf1.${commit8}.${++state.n}`, asset_class: 'stock', time_in_force: 'day', ...order };
    save();
    try {
      await venue.place(state.inFlight);
      log(`${order.side} ${order.qty} ${order.symbol} ${order.type}`);
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      log(`refused ${order.side} ${order.qty} ${order.symbol}: ${err.message}`);
      const capped = err.maxQty >= 1; // too big for the last minute's volume: smaller, not hopeless
      if (!capped) state.refusals++;
      state.cap = capped ? Math.floor(err.maxQty * 0.9) : Math.floor(Number(order.qty) / 2);
    }
    state.inFlight = null;
    save();
  }
  // The venue limits an order to a share of recent volume. A refusal leaves a cap that the next pass uses once.
  const trimmed = (shares) => {
    const n = Math.floor(Math.min(shares, state.cap ?? Infinity));
    state.cap = undefined;
    return n;
  };

  if (state.inFlight) {
    await venue.place(state.inFlight).catch((err) => { if (!(err instanceof Refused)) throw err; });
    state.inFlight = null;
    return save();
  }

  if (state.phase === 'wait') {
    if (minute < plan.listen) return;
    if (minute > plan.latest) return go('done', 'too late to start');
    const heard = (await bars(plan.long)).filter(([t]) => t * 1000 >= open && t * 1000 < open + plan.listen * 60e3);
    if (heard.length < plan.listen / 2 || heard.at(-1)[0] * 1000 < open + (plan.listen - 5) * 60e3) return log(`only ${heard.length} bars of the first hour yet`);
    const pick = side(heard[0][1], heard.at(-1)[2], plan);
    if (!pick) return go('done', 'the first hour went nowhere');
    Object.assign(state, { symbol: pick, began: minute, opening: Number((await venue.account()).equity) });
    return go('enter', `${pick}, semis moved ${(100 * (heard.at(-1)[2] / heard[0][1] - 1)).toFixed(2)}% in the first hour`);
  }
  if (state.phase === 'done') return;

  const [account, positions, working] = await Promise.all([venue.account(), venue.positions(), venue.working()]);
  if (working.some((o) => o.type === 'market')) return; // let it fill before counting again
  const held = positions.find((p) => p.symbol === state.symbol);
  const shares = Number(held?.qty ?? 0);
  const gain = Number(account.equity) / state.opening - 1;
  state.best = Math.max(state.best, gain);

  if (state.phase === 'enter' || state.phase === 'hold') {
    if (state.phase === 'hold' && !shares) return go('done', `the resting stop sold everything, ${(100 * gain).toFixed(2)}%`);
    const cost = Number(held?.avg_cost ?? 0), price = Number(held?.mark_price ?? cost); // both 0 before the first fill
    const why = shares ? verdict({ minute, price, cost, gain, best: state.best }, plan) : null;
    if (why) {
      state.lot = Math.ceil(shares / 8);
      return go('exit', `${why}, ${(100 * gain).toFixed(2)}%, best ${(100 * state.best).toFixed(2)}%`);
    }

    if (state.phase === 'enter') {
      const margin = shares ? Number(account.maintenance_requirement) / Number(account.long_market_value) : GUESS;
      const goal = safeGross(margin, plan) * state.opening;
      const dollars = Math.min(goal - shares * cost, goal / SLICES, 0.95 * Number(account.buying_power));
      if (dollars < 0.02 * state.opening || state.refusals > 12 || minute > state.began + 45) {
        return shares ? go('hold', `${shares} ${state.symbol} at ${cost.toFixed(2)}, margin ${margin.toFixed(2)} a dollar`) : go('done', 'the venue took no order');
      }
      const quote = shares ? price : (await bars(state.symbol)).at(-1)?.[2];
      const want = quote > 0 ? trimmed(dollars / quote) : 0;
      if (want >= 1) await send({ symbol: state.symbol, side: 'buy', type: 'market', qty: String(want) });
      return;
    }

    // Holding: keep a stop resting at the venue under every share, for when this machine is off.
    const covered = working.filter((o) => o.type === 'stop').reduce((sum, o) => sum + Number(o.qty) - Number(o.filled_qty ?? 0), 0);
    const bare = shares - covered;
    if (bare >= 1 && working.length < 60) {
      const want = trimmed(bare);
      if (want >= 1) await send({ symbol: state.symbol, side: 'sell', type: 'stop', qty: String(want), stop_price: (Math.floor(cost * (1 - plan.stop) * 100) / 100).toFixed(2) });
    }
    if (now - (state.spoke ?? 0) > 5 * 60e3) {
      state.spoke = now;
      log(`${shares} ${state.symbol} ${cost.toFixed(2)} -> ${price.toFixed(2)}, equity ${Number(account.equity).toFixed(0)}, ${(100 * gain).toFixed(2)}%, best ${(100 * state.best).toFixed(2)}%, stops on ${covered}`);
    }
    return save();
  }

  // Leaving. Resting stops come off first, so no share can be sold twice.
  if (working.length) {
    for (const o of working) if (!o.cancel_requested) await venue.cancel(o.id).catch((err) => { if (!(err instanceof Refused)) throw err; });
    return;
  }
  if (!shares) return go('done', `flat at ${Number(account.equity).toFixed(2)}, ${(100 * gain).toFixed(2)}%`);
  if (minute >= 390) return go('done', `the bell rang with ${shares} ${state.symbol} left`);
  const want = trimmed(Math.min(shares, state.lot));
  if (want >= 1) await send({ symbol: state.symbol, side: 'sell', type: 'market', qty: String(want) });
}
