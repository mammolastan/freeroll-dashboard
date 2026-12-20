import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

/**
 * The league change log: one row for every league setting a person changed,
 * from the admin pages or through an assistant, and for the badges the site
 * awards and takes off by itself. Before values are kept so a
 * change can be undone later (revert_change is not built yet).
 */

export type ChangeSource = 'admin' | 'assistant' | 'automatic';

/** Who is making a change, and from where. */
export interface ChangeActor {
  /** players_v2.uid of the signed-in person; empty for source "automatic" */
  playerUid: string;
  source: ChangeSource;
  /** The assistant's name, e.g. Claude. Only for source "assistant". */
  clientName?: string;
  /** Groups the rows of one save. A pending change passes its own id. */
  changeId?: string;
}

/** One changed value. `before` or `after` is null when there was no value. */
export interface ChangeEntry {
  kind: string;
  target: string;
  before: unknown;
  after: unknown;
}

const toJson = (value: unknown) => (value === undefined || value === null ? null : JSON.stringify(value));
const fromJson = (value: string | null) => (value === null ? null : JSON.parse(value));

/** Writes the entries of one save, inside the transaction that saves them. Returns the change id. */
export async function recordChanges(
  tx: Prisma.TransactionClient,
  leagueId: number,
  actor: ChangeActor,
  entries: ChangeEntry[]
): Promise<string> {
  const changeId = actor.changeId ?? randomUUID();
  if (entries.length === 0) return changeId;
  await tx.mcpChangeLog.createMany({
    data: entries.map((entry) => ({
      league_id: leagueId,
      change_id: changeId,
      player_uid: actor.playerUid,
      source: actor.source,
      client_name: actor.source === 'assistant' ? (actor.clientName ?? null) : null,
      kind: entry.kind,
      target: entry.target,
      before_value: toJson(entry.before),
      after_value: toJson(entry.after),
    })),
  });
  return changeId;
}

export interface LoggedChange {
  changeId: string;
  at: Date;
  playerUid: string;
  source: ChangeSource;
  clientName: string | null;
  kind: string;
  target: string;
  before: unknown;
  after: unknown;
}

/** The league's changes, newest first. */
export async function listChanges(
  leagueId: number,
  { limit, offset = 0 }: { limit: number; offset?: number }
): Promise<{ changes: LoggedChange[]; total: number }> {
  const [rows, total] = await Promise.all([
    prisma.mcpChangeLog.findMany({
      where: { league_id: leagueId },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      skip: offset,
      take: limit,
    }),
    prisma.mcpChangeLog.count({ where: { league_id: leagueId } }),
  ]);
  return {
    total,
    changes: rows.map((row) => ({
      changeId: row.change_id,
      at: row.created_at,
      playerUid: row.player_uid,
      source: row.source as ChangeSource,
      clientName: row.client_name,
      kind: row.kind,
      target: row.target,
      before: fromJson(row.before_value),
      after: fromJson(row.after_value),
    })),
  };
}
