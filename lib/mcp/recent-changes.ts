import { prisma } from '@/lib/prisma';
import { availableToLeague } from '@/lib/blind-schedules';
import type { McpLeague } from '@/lib/mcp/config';
import { valueText } from '@/lib/mcp/setting-changes';
import { listChanges } from '@/lib/services/change-log';
import { SETTINGS_CATALOG } from '@/types/settings-catalog';

export const RECENT_CHANGES_PAGE = 20;

const labels = new Map(
  SETTINGS_CATALOG.map(({ key, meaning }) => [key, meaning.status === 'working' ? meaning.label : key])
);

/**
 * The league change log for the assistant, newest first: when, who (by name),
 * from where, and each setting's value before and after. Only names are read
 * about people, never contact details.
 */
export async function listRecentChanges(league: McpLeague, offset: number, limit = RECENT_CHANGES_PAGE) {
  const { changes, total } = await listChanges(league.id, { limit, offset });

  const uids = [...new Set(changes.map((change) => change.playerUid))];
  const [people, schedules] = await Promise.all([
    prisma.players_v2.findMany({
      where: { uid: { in: uids } },
      select: { uid: true, first_name: true, last_name: true },
    }),
    prisma.blindSchedule.findMany({ where: availableToLeague(league.id), select: { id: true, name: true } }),
  ]);
  const names = new Map(
    people.map((p) => [p.uid, [p.first_name, p.last_name].filter(Boolean).join(' ') || 'a player without a name'])
  );
  const scheduleNames = new Map(schedules.map((s) => [s.id, s.name]));

  return {
    total,
    changes: changes.map((change) => ({
      when: change.at.toISOString(),
      changeId: change.changeId,
      who: names.get(change.playerUid) ?? 'a former player',
      where: change.source === 'assistant' ? `through ${change.clientName ?? 'an assistant'}` : 'on the admin pages',
      setting: change.target,
      label: labels.get(change.target) ?? change.target,
      before: valueText(change.target, change.before, scheduleNames),
      after: valueText(change.target, change.after, scheduleNames),
    })),
    ...(offset + changes.length < total && { nextOffset: offset + changes.length }),
    note: 'Changes made since the change log started. Rows with the same changeId were saved together. Times are UTC.',
  };
}
