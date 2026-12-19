// A throwaway SQLite copy of the schema, so these tests never need (or touch) a
// real database. The app uses it because lib/prisma.ts prefers globalThis.prisma.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const require = createRequire(import.meta.url);

/**
 * Generates a SQLite client and an empty database; returns the folder holding both.
 * `change` can alter the schema first, for example to match the live database.
 */
export async function createTestDatabase(change = (schema) => schema) {
  // Inside node_modules so the generated client can find @prisma/client
  const cache = path.join(root, 'node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(path.join(cache, 'mcp-test-'));

  const schema = change(readFileSync(path.join(root, 'prisma/schema.prisma'), 'utf8'))
    .replace('provider = "prisma-client-js"', `provider = "prisma-client-js"\n  output = "./client"`)
    .replace('provider = "mysql"', 'provider = "sqlite"')
    .replace('env("DATABASE_URL")', `"file:${path.join(dir, 'test.db')}"`)
    .replace(/ @db\.\w+(\([^)]*\))?/g, '')
    .replace(/\(length: \d+\)|, length: \d+/g, '')
    .replace(/,? *\bmap: "[^"]*"/g, '');
  const schemaPath = path.join(dir, 'schema.prisma');
  writeFileSync(schemaPath, schema);

  const prisma = (...args) =>
    execFileSync(path.join(root, 'node_modules/.bin/prisma'), args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  prisma('generate', '--schema', schemaPath);
  const sql = prisma('migrate', 'diff', '--from-empty', '--to-schema-datamodel', schemaPath, '--script');

  const db = openTestDatabase(dir);
  for (const statement of sql.split(/;\s*$/m)) {
    if (statement.replace(/^--.*$/gm, '').trim()) await db.$executeRawUnsafe(statement);
  }
  return { dir, db };
}

export function openTestDatabase(dir) {
  const { PrismaClient } = require(path.join(dir, 'client'));
  return new PrismaClient();
}
