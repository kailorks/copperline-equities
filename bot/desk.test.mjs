// The desk against a pretend venue that has margin, a volume cap, lost replies and a clock. `node --test bot/desk.test.mjs`
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fresh, pass } from './desk.mjs';
import { PLAN, safeGross, side, verdict } from './strategy.mjs';
import { Refused, bindId } from './venue.mjs';

const OPEN = Date.parse('2026-12-22T14:30:00Z');

function world({ drift = 1, margin = 0.25, cap = Infinity, lose = -1, path = () => 40 } = {}) {
  const w = { minute: 0, cash: 100000, qty: 0, cost: 0, symbol: null, orders: [], sent: 0, state: fresh(), log: [] };
  const price = () => path(w.minute);
  const fill = (o, at) => {
    const q = Number(o.qty) * (o.side === 'buy' ? 1 : -1);
    if (q > 0) w.cost = (w.cost * w.qty + at * q) / (w.qty + q);
    Object.assign(o, { status: 'filled', filled_qty: o.qty });
    w.qty += q; w.cash -= q * at; w.symbol = o.symbol;
    assert.ok(w.qty >= 0, 'never short');
  };
  const equity = () => w.cash + w.qty * price();
  w.venue = {
    account: async () => ({ equity: String(equity()), buying_power: String(Math.max(0, (equity() - margin * w.qty * price()) / Math.max(margin, 0.5))), maintenance_requirement: String(margin * w.qty * price()), long_market_value: String(w.qty * price()) }),
    positions: async () => (w.qty ? [{ symbol: w.symbol, qty: String(w.qty), avg_cost: String(w.cost), mark_price: String(price()) }] : []),
    working: async () => w.orders.filter((o) => o.status === 'accepted' && o.client_order_id.startsWith('mf1.')),
    cancel: async (id) => { w.orders.find((o) => o.id === id).status = 'cancelled'; },
    place: async (body) => {
      const seen = w.orders.find((o) => o.client_order_id === body.client_order_id);
      if (seen) return seen;
      if (Number(body.qty) > cap) throw new Refused(422, `{"details":{"max_qty":"${cap}"}}`);
      const o = { ...body, id: body.client_order_id, status: 'accepted', filled_qty: '0' };
      w.orders.push(o);
      if (o.type === 'market') fill(o, price());
      if (w.sent++ === lose) throw new Error('reply lost');
      return o;
    },
  };
  const bars = async (s) => Array.from({ length: Math.min(60, Math.ceil(w.minute)) }, (_, i) => [OPEN / 1000 + i * 60, s === 'SOXL' ? 40 + drift * i * 0.01 : 40, s === 'SOXL' ? 40 + drift * (i + 1) * 0.01 : price()]);
  // Ten seconds a pass, with a restart from saved state each time: nothing may live only in memory.
  w.until = async (minute) => {
    for (; w.minute < minute && w.state.phase !== 'done'; w.minute += 1 / 6) {
      for (const o of w.orders) if (o.type === 'stop' && o.status === 'accepted' && price() <= Number(o.stop_price)) fill(o, price());
      let saved = JSON.stringify(w.state);
      const state = JSON.parse(saved);
      await pass({ venue: w.venue, bars, state, save: () => { saved = JSON.stringify(state); }, log: (s) => w.log.push(s), commit8: 'abcdef12', open: OPEN, now: OPEN + w.minute * 60e3 })
        .then(() => { saved = JSON.stringify(state); }, (err) => { if (err.message !== 'reply lost') throw err; });
      w.state = JSON.parse(saved);
    }
  };
  w.gross = () => (w.qty * w.cost) / 100000;
  w.stops = () => w.orders.filter((o) => o.type === 'stop' && o.status === 'accepted').reduce((a, o) => a + Number(o.qty), 0);
  w.fills = () => w.orders.filter((o) => o.status === 'filled').length;
  return w;
}

test('nothing is sent in the first hour, then it follows the semis up, covers itself and is flat before the bell', async () => {
  const w = world();
  await w.until(59.9);
  assert.equal(w.orders.length, 0);
  await w.until(100);
  assert.equal(w.symbol, 'SOXL');
  assert.ok(w.gross() > 1.85 && w.gross() <= 1.9, `gross ${w.gross()}`);
  assert.equal(w.stops(), w.qty);
  await w.until(390);
  assert.deepEqual([w.state.phase, w.qty, w.stops()], ['done', 0, 0]);
  assert.ok(w.minute < 385 && w.fills() >= 10, `${w.fills()} fills by minute ${w.minute}`);
  assert.ok(w.orders.every((o) => /^mf1\.abcdef12\.\d+$/.test(o.client_order_id) && o.asset_class === 'stock'));
});

test('a falling first hour buys the inverse fund', async () => {
  const w = world({ drift: -1 });
  await w.until(100);
  assert.equal(w.symbol, 'SOXS');
});

test('the resting stop ends a bad day once, and the desk does not come back', async () => {
  const w = world({ path: (m) => (m > 200 ? 36 : 40) });
  await w.until(390);
  assert.deepEqual([w.state.phase, w.qty], ['done', 0]);
  assert.ok(w.fills() >= 10);
  assert.ok(w.cash > 80000 && w.cash < 83000, `cash ${w.cash}`);
});

test('the ratchet keeps half of a big gain', async () => {
  const w = world({ path: (m) => (m < 150 ? 40 : m < 200 ? 44 : 41.5) });
  await w.until(390);
  assert.ok(w.log.some((s) => s.includes('ratchet')) && w.cash > 106000, `cash ${w.cash}`);
});

for (const margin of [0.25, 0.75, 0.9, 1]) {
  test(`margin ${margin}: a fall of ${100 * PLAN.shock}% leaves the account above its requirement, and the fill gate is met`, async () => {
    const w = world({ margin });
    await w.until(120);
    const price = 40 * (1 - PLAN.shock);
    assert.ok(w.gross() > 0.85, `gross ${w.gross()}`);
    assert.ok(w.cash + w.qty * price >= margin * w.qty * price, 'no margin call');
    await w.until(390);
    assert.ok(w.fills() >= 10, `${w.fills()} fills`);
  });
}

for (const margin of [0.25, 0.5, 0.75, 1]) {
  for (const cap of [Infinity, 200]) {
    test(`margin ${margin}, cap ${cap}: if the machine dies once the desk is holding, ten fills are in and every share has a stop`, async () => {
      const w = world({ margin, cap });
      while (w.minute < 80 && (w.state.phase !== 'hold' || w.stops() < w.qty)) await w.until(w.minute + 1 / 6);
      assert.ok(w.fills() >= 10, `${w.fills()} fills`);
      assert.ok(w.minute < 80 && w.stops() === w.qty, `${w.stops()} of ${w.qty} covered by minute ${w.minute}`);
    });
  }
}

test('a machine that is off for half an hour in the middle of buying finishes the job', async () => {
  const w = world();
  while (w.minute < 80 && w.fills() < 4) await w.until(w.minute + 1 / 6);
  w.minute += 30;
  await w.until(150);
  assert.ok(w.gross() > 1.85 && w.gross() <= 1.9 && w.stops() === w.qty, `gross ${w.gross()}`);
});

test('a tight volume cap only means more orders', async () => {
  const w = world({ cap: 200 });
  await w.until(200);
  assert.ok(w.gross() > 1.85, `gross ${w.gross()}`);
  await w.until(390);
  assert.equal(w.qty, 0);
});

test('an order whose reply was lost is never sent twice', async () => {
  for (let lose = 0; lose < 20; lose++) {
    const w = world({ lose });
    await w.until(120);
    assert.ok(w.gross() > 1.7 && w.gross() <= 1.9 && w.stops() === w.qty, `gross ${w.gross()} after losing reply ${lose}`);
    await w.until(390);
    assert.equal(w.qty, 0);
  }
});

test('starting late still takes the side of the first hour, starting too late does nothing', async () => {
  const late = world();
  late.minute = 150;
  await late.until(200);
  assert.ok(late.symbol === 'SOXL' && late.gross() > 1.85, `gross ${late.gross()}`);
  const missed = world();
  missed.minute = 230;
  await missed.until(300);
  assert.deepEqual([missed.state.phase, missed.orders.length], ['done', 0]);
});

test('the pure rules', () => {
  assert.deepEqual([side(10, 11), side(10, 9), side(10, 10), side(NaN, 9)], ['SOXL', 'SOXS', null, null]);
  assert.equal(safeGross(0.25), PLAN.gross);
  assert.ok(safeGross(1) < 1.001);
  assert.equal(verdict({ minute: 100, price: 40, cost: 40, gain: 0, best: 0 }), null);
  assert.match(bindId('predicted-stocks-race-01', 'a', 'b'), /^mf1:[a-z2-7]{40}$/);
});
