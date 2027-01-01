import { prisma } from '@/lib/prisma';
import { isUniqueViolation } from '@/lib/services/errors';

/**
 * Cleanup findings an owner dismissed. They are hidden for the whole league, on
 * the dashboard, in the weekly email and in the assistant's report. The weekly
 * check still stores them, so they can be restored at any time.
 */

const id = (check: string, key: string) => `${check} ${key}`;

export const isDismissed = (dismissed: Set<string> | null, check: string, key: string) =>
  dismissed?.has(id(check, key)) ?? false;

/** What a league dismissed. Null while the table, created by hand (prisma/sql), is missing. */
export async function loadDismissals(leagueId: number): Promise<Set<string> | null> {
  try {
    const rows = await prisma.mcpCleanupDismissal.findMany({
      where: { league_id: leagueId },
      select: { check_name: true, item_key: true },
    });
    return new Set(rows.map((row) => id(row.check_name, row.item_key)));
  } catch (error) {
    if ((error as { code?: string }).code === 'P2021') return null;
    throw error;
  }
}

/** Dismisses these findings. Dismissing one again changes nothing. */
export async function dismissFindings(leagueId: number, ownerUid: string, check: string, keys: string[]) {
  for (let attempt = 1; ; attempt++) {
    const dismissed = await loadDismissals(leagueId);
    const data = keys
      .filter((key) => !isDismissed(dismissed, check, key))
      .map((item_key) => ({ league_id: leagueId, check_name: check, item_key, dismissed_by: ownerUid }));
    if (data.length === 0) return;
    try {
      await prisma.mcpCleanupDismissal.createMany({ data });
      return;
    } catch (error) {
      // Another owner dismissed one of them at the same moment: look again
      if (!isUniqueViolation(error) || attempt === 3) throw error;
    }
  }
}

/** Shows findings again: one, or without a key everything dismissed in this check. */
export async function restoreFindings(leagueId: number, check: string, key?: string) {
  await prisma.mcpCleanupDismissal.deleteMany({
    where: { league_id: leagueId, check_name: check, ...(key !== undefined && { item_key: key }) },
  });
}
