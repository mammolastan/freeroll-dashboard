// Loaded before the app starts (node --import) to swap in the throwaway database
// and a fake mail server: emails are written to emails.jsonl next to the database.
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { openTestDatabase } from './database.mjs';

const dir = process.env.MCP_TEST_DB;
globalThis.prisma = openTestDatabase(dir);
globalThis.sendEmailForTests = async (email) => appendFileSync(path.join(dir, 'emails.jsonl'), `${JSON.stringify(email)}\n`);

// Runs the weekly cleanup check with a made-up time. Without this it doesn't run in tests.
if (process.env.TEST_CLEANUP_NOW) {
  const started = Date.now();
  const now = Date.parse(process.env.TEST_CLEANUP_NOW);
  globalThis.cleanupScheduleForTests = { everyMs: 300, clock: () => new Date(now + Date.now() - started) };
}
