// Loaded before the app starts (node --import) to swap in the throwaway database.
import { openTestDatabase } from './database.mjs';

globalThis.prisma = openTestDatabase(process.env.MCP_TEST_DB);
