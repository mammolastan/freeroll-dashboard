import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { isLeagueOwner, McpLeague } from '@/lib/mcp/config';
import { logMcp } from '@/lib/mcp/http';
import type { Risk } from '@/types/settings-catalog';

/**
 * Propose, then apply: how an assistant changes a league.
 *
 * A propose_* tool validates a change and stores it here as pending. It shows
 * the owner a summary, and only after the owner says yes in the chat does the
 * assistant call apply_change. The server, not the assistant, enforces that:
 * a pending change works once, only for the connection that proposed it, only
 * for PENDING_MINUTES, and only while the values it replaces are still the ones
 * the owner saw (the fingerprint).
 *
 * Each kind of change (settings now; venues, seasons, badges... later) registers
 * how to read the values it replaces and how to apply itself. Validation and the
 * summary happen in its propose tool, before storePendingChange is called.
 */

export const PENDING_MINUTES = 15;

/** Who is asking, as proven by the access token. */
export interface ChangeContext {
  league: McpLeague;
  connectionId: string;
  playerUid: string;
  /** The assistant's name, e.g. Claude, for the change log. */
  clientName: string;
}

export interface ChangeKind<Payload> {
  /**
   * The current values the change would replace, as JSON-safe data. Hashed into
   * the fingerprint at proposal and again at apply: if they differ, someone
   * changed them meanwhile and the owner has to see the change again.
   */
  currentValues(context: ChangeContext, payload: Payload): Promise<unknown>;
  /**
   * Saves the change through the shared service layer, which re-checks the rules
   * and writes the change log with `changeId`. Returns what the assistant reports.
   */
  apply(context: ChangeContext, payload: Payload, changeId: string): Promise<object>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const kinds = new Map<string, ChangeKind<any>>();

export function registerChangeKind<Payload>(kind: string, definition: ChangeKind<Payload>): void {
  if (kinds.has(kind)) throw new Error(`Change kind ${kind} is registered twice`);
  kinds.set(kind, definition);
}

function kindOf(kind: string) {
  const definition = kinds.get(kind);
  if (!definition) throw new Error(`Unknown change kind ${kind}`);
  return definition;
}

async function fingerprint(context: ChangeContext, kind: string, payload: unknown): Promise<string> {
  const current = await kindOf(kind).currentValues(context, payload);
  return createHash('sha256')
    .update(JSON.stringify({ kind, league: context.league.id, current }))
    .digest('hex');
}

/** What every proposal returns, besides its own summary and details. */
export interface PendingChange {
  changeId: string;
  expiresAt: string;
  risk: Risk;
  nextStep: string;
}

/** Stores a validated change for the owner to confirm. */
export async function storePendingChange(
  context: ChangeContext,
  kind: string,
  payload: unknown,
  risk: Risk
): Promise<PendingChange> {
  // Old proposals of this connection are no use to anyone
  await prisma.mcpPendingChange.deleteMany({
    where: {
      connection_id: context.connectionId,
      OR: [{ expires_at: { lt: new Date() } }, { applied_at: { not: null } }],
    },
  });

  const expiresAt = new Date(Date.now() + PENDING_MINUTES * 60_000);
  const row = await prisma.mcpPendingChange.create({
    data: {
      id: randomUUID(),
      connection_id: context.connectionId,
      league_id: context.league.id,
      kind,
      payload: JSON.stringify(payload),
      fingerprint: await fingerprint(context, kind, payload),
      expires_at: expiresAt,
    },
  });
  logMcp('change proposed', { league: context.league.slug, kind, change: row.id });
  return {
    changeId: row.id,
    expiresAt: expiresAt.toISOString(),
    risk,
    nextStep: `Nothing has changed yet. Show the owner the summary and ask whether to make this change. Only after a clear yes, call apply_change with this changeId. It expires in ${PENDING_MINUTES} minutes.`,
  };
}

export type ApplyResult =
  | { applied: true; changeId: string; result: object }
  | {
      applied: false;
      reason: 'not_found' | 'already_applied' | 'expired' | 'changed_meanwhile' | 'not_allowed' | 'refused';
      message: string;
    };

const PROPOSE_AGAIN = 'Nothing was changed. If the owner still wants it, propose the change again and show them the new summary.';

/**
 * Applies a pending change, once, if it is still valid for this connection.
 * Anything else changes nothing and says why.
 */
export async function applyPendingChange(context: ChangeContext, changeId: string): Promise<ApplyResult> {
  const refuse = (reason: Exclude<ApplyResult, { applied: true }>['reason'], message: string): ApplyResult => {
    logMcp('change refused', { league: context.league.slug, change: changeId.slice(0, 36), reason });
    return { applied: false, reason, message };
  };

  // Another connection's change looks exactly like one that doesn't exist
  const row = await prisma.mcpPendingChange.findUnique({ where: { id: changeId } });
  if (!row || row.connection_id !== context.connectionId || row.league_id !== context.league.id) {
    return refuse('not_found', `There is no pending change with that id for this conversation. ${PROPOSE_AGAIN}`);
  }
  if (row.applied_at) {
    return refuse('already_applied', 'This change was already applied. Nothing more was changed. Call list_recent_changes to see it.');
  }
  if (row.expires_at <= new Date()) {
    return refuse('expired', `This change was proposed more than ${PENDING_MINUTES} minutes ago and has expired. ${PROPOSE_AGAIN}`);
  }
  // Checked on every request already; checked again right before writing
  if (!(await isLeagueOwner(context.playerUid, context.league.id))) {
    return refuse('not_allowed', 'Only an owner of the league can make changes. Nothing was changed.');
  }

  // Claim it: of two simultaneous calls, only one gets past this
  const { count } = await prisma.mcpPendingChange.updateMany({
    where: { id: row.id, applied_at: null, expires_at: { gt: new Date() } },
    data: { applied_at: new Date() },
  });
  if (count !== 1) {
    return refuse('already_applied', 'This change was already applied. Nothing more was changed. Call list_recent_changes to see it.');
  }

  // From here on the change is used up: if it fails, it is removed, never left half-done
  const discard = () => prisma.mcpPendingChange.deleteMany({ where: { id: row.id } });
  const payload = JSON.parse(row.payload);
  if ((await fingerprint(context, row.kind, payload)) !== row.fingerprint) {
    await discard();
    return refuse(
      'changed_meanwhile',
      `The values this change would replace were changed by someone else after it was proposed, so the summary the owner saw is out of date. ${PROPOSE_AGAIN}`
    );
  }

  try {
    const result = await kindOf(row.kind).apply(context, payload, row.id);
    logMcp('change applied', { league: context.league.slug, kind: row.kind, change: row.id });
    return { applied: true, changeId: row.id, result };
  } catch (error) {
    await discard();
    if (error instanceof ChangeRefusedError) return refuse('refused', `${error.message} ${PROPOSE_AGAIN}`);
    throw error;
  }
}

/** Thrown by a kind's apply when the rules no longer allow the change. Nothing was saved. */
export class ChangeRefusedError extends Error {}
