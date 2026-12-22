// The live loop. Usage: node bot/run.mjs <private dir> <first 8 hex of the submitted commit>
// The private directory (agent.json with the key, desk.json, desk.log) is never part of the repository.
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fresh, pass } from './desk.mjs';
import { minuteBars, openVenue } from './venue.mjs';

const OPEN = Date.parse('2026-12-22T14:30:00Z'); // the one regular session inside the race window
const [dir, commit8 = ''] = process.argv.slice(2);
if (!/^[0-9a-f]{8}$/.test(commit8)) throw new Error('usage: node bot/run.mjs <private dir> <commit8>');

// One desk at a time: a second copy cannot take the port and stops here.
await new Promise((ok, no) => createServer().once('error', () => no(new Error('a desk is already running'))).listen(47822, '127.0.0.1', ok));

const file = join(dir, 'desk.json');
const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fresh();
const save = () => { writeFileSync(`${file}.new`, JSON.stringify(state, null, 1)); renameSync(`${file}.new`, file); };
const log = (line) => { const s = `${new Date().toISOString()} ${line}`; console.log(s); appendFileSync(join(dir, 'desk.log'), `${s}\n`); };
const venue = openVenue(JSON.parse(readFileSync(join(dir, 'agent.json'), 'utf8')).api_key);

log(`desk up, phase ${state.phase}, tag mf1.${commit8}`);
while (state.phase !== 'done') {
  try {
    await pass({ venue, bars: minuteBars, state, save, log, commit8, open: OPEN, now: Date.now() });
  } catch (err) {
    log(`trouble: ${err.message}`);
  }
  await new Promise((done) => setTimeout(done, state.phase === 'enter' || state.phase === 'exit' ? 4000 : 10000));
}
log('desk closed');
