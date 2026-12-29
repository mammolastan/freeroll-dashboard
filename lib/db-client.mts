import { PrismaClient } from "@prisma/client";

/**
 * The one database client for the whole running site. server.mts imports this
 * before anything else that uses the database, and lib/prisma.ts and
 * lib/blindLevels.mts then find the client on globalThis.
 *
 * Why it matters: the database host allows 500 NEW connections an hour and
 * closes any that sit unused for 20 seconds. When every page's bundle had its
 * own client, a busy night ran out and pages failed until the hour was up.
 */
const CONNECTIONS = 5;
const KEEP_OPEN_EVERY_MS = 10_000; // well inside the host's 20 seconds
const WAIT_AFTER_FAILURE_MS = 60_000;

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function createClient(): PrismaClient {
  // Importing @prisma/client has already read .env by now
  const address = process.env.DATABASE_URL;
  if (!address || address.includes("connection_limit=")) return new PrismaClient();
  const separator = address.includes("?") ? "&" : "?";
  return new PrismaClient({
    datasourceUrl: `${address}${separator}connection_limit=${CONNECTIONS}`,
  });
}

export const prisma = (globalForPrisma.prisma ??= createClient());

/**
 * Uses every connection every few seconds so the host doesn't close them. The
 * short sleeps overlap, which makes each query take a connection of its own.
 * After a failure it waits longer, so retries don't use up the hourly allowance.
 */
export function keepConnectionsOpen(): void {
  const run = async () => {
    const results = await Promise.allSettled(
      Array.from({ length: CONNECTIONS }, () => prisma.$queryRaw`SELECT SLEEP(0.05)`)
    );
    const failed = results.some((result) => result.status === "rejected");
    if (failed) console.error("[db] Could not keep the database connections open; trying again in a minute");
    setTimeout(run, failed ? WAIT_AFTER_FAILURE_MS : KEEP_OPEN_EVERY_MS).unref();
  };
  void run();
}
