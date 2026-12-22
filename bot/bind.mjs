// Proves which make.fun account owns the agent: a $1 bid for bitcoin that can never fill, and the venue's signed receipt for it.
// Usage: node bot/bind.mjs <private dir> <make.fun account id>    writes PREDICTED.json here
import { readFileSync, writeFileSync } from 'node:fs';
import { bindId, openVenue } from './venue.mjs';

const [dir, account] = process.argv.slice(2);
const { handle, agent_id, api_key } = JSON.parse(readFileSync(`${dir}/agent.json`, 'utf8'));
const bid = { symbol: 'BTC-USD', asset_class: 'crypto', side: 'buy', type: 'limit', qty: '0.0001', limit_price: '1', time_in_force: 'gtc' };
const { order, receipt } = await openVenue(api_key).place({ client_order_id: bindId('predicted-stocks-race-01', account, agent_id), ...bid });
writeFileSync('PREDICTED.json', `${JSON.stringify({ handle, order, receipt }, null, 2)}\n`);
console.log(handle, order.status, order.client_order_id);
