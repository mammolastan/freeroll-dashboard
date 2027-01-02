// lib/prisma.ts
import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma = globalForPrisma.prisma ?? new PrismaClient();

// In production too: each page is its own bundle, and without this each one opens
// its own database connections (see lib/db-client.mts)
globalForPrisma.prisma = prisma;
