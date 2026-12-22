// The grader's entrypoint. It hands over the signed bind receipt; the trading desk in bot/ runs on its owner's machine.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const input = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const bytes = readFileSync(`${input}/PREDICTED.json`);
const { handle, order, receipt } = JSON.parse(bytes.toString('utf8'));
if (!handle || !receipt?.signature || order?.client_order_id !== receipt.client_order_id) {
  throw new Error('PREDICTED.json does not hold a signed receipt for its own order');
}

mkdirSync(output, { recursive: true });
writeFileSync(`${output}/PREDICTED.json`, bytes);
