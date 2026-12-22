// Every decision the desk makes, as pure functions. The live bot and research/backtest.mjs both call this file.

export const PLAN = {
  long: 'SOXL', // three times the semiconductor index
  short: 'SOXS', // minus three times the same index, bought rather than borrowed
  listen: 60, // minutes after the open before taking a side
  latest: 210, // minutes after the open when it is too late to start
  leave: 380, // minutes after the open when everything is sold (ten before the bell)
  gross: 1.9, // dollars held per dollar of equity, when margin allows
  stop: 0.08, // fall from the average price that ends the day
  shock: 0.12, // fall the account must survive without a margin call
  arm: 0.08, // a gain on equity this large starts the ratchet
  keep: 0.5, // and this share of the best gain is then kept
};

/** Which fund to hold after hearing the first hour: the direction the semis have moved since the open. */
export function side(open, last, plan = PLAN) {
  if (!(open > 0) || !(last > 0) || open === last) return null;
  return last > open ? plan.long : plan.short;
}

/**
 * Leverage that survives a fall of `shock` without a margin call, given maintenance margin per dollar held.
 * After the fall equity is 1 - g*shock and the requirement is m*g*(1 - shock); solve for g where they meet.
 */
export function safeGross(maintenance, plan = PLAN) {
  return Math.min(plan.gross, 1 / (plan.shock + maintenance * (1 - plan.shock)));
}

/** Why the position should be closed now, or null. `price` and `cost` are per share, gains are shares of equity. */
export function verdict({ minute, price, cost, gain, best }, plan = PLAN) {
  if (minute >= plan.leave) return 'bell';
  if (price <= cost * (1 - plan.stop)) return 'stop';
  if (best >= plan.arm && gain <= best * plan.keep) return 'ratchet';
  return null;
}
