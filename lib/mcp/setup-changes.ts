import { ChangeContext, ChangeRefusedError, storePendingChange } from '@/lib/mcp/changes';
import type { McpLeague } from '@/lib/mcp/config';
import { adminBase } from '@/lib/mcp/knowledge';
import type { ChangeActor } from '@/lib/services/change-log';
import { ServiceError } from '@/lib/services/errors';
import { ADMIN_PAGES, AdminPage, Risk } from '@/types/settings-catalog';

/**
 * What the propose tools for venues, seasons, blind schedules and bonus triggers
 * share: the error the assistant must fix, the admin page answer for high-risk
 * changes, and the pending change answer for the rest.
 */

/** A problem with what the assistant asked for. Its text is shown to the assistant; nothing is stored. */
export class ChangeInputError extends Error {}

export const adminPageLink = (league: McpLeague, page: AdminPage) => ({
  name: ADMIN_PAGES[page],
  url: `${adminBase(league)}/${page}/`,
});

const numbered = (steps: string[]) => steps.map((step, i) => `${i + 1}. ${step}`);

/**
 * High risk: nothing is stored, so there is nothing for apply_change to apply.
 * The owner follows the steps on the admin page.
 */
export function ownerDoesItInAdminPages(
  league: McpLeague,
  page: AdminPage,
  { why, expectedEffect, steps }: { why: string; expectedEffect: string; steps: string[] }
) {
  const link = adminPageLink(league, page);
  return {
    status: 'owner_does_it_in_admin_pages' as const,
    pendingChange: null,
    risk: 'high' as const,
    why: `${why} Nothing has changed.`,
    expectedEffect,
    adminPage: link,
    steps: numbered([
      `Open the ${link.name} page in the admin area: ${link.url}`,
      ...steps,
      'Tell the assistant when it is done, so it can check the result.',
    ]),
    nextStep:
      'Give the owner these steps and what to expect. When they say it is done, read the list again to check. Never say it changed until it has.',
  };
}

/** A change for the owner to confirm: the summary, the details, and the change id. */
export async function waitForOwner(
  context: ChangeContext,
  kind: string,
  payload: unknown,
  risk: Risk,
  details: { summary: string; [key: string]: unknown }
) {
  return {
    status: 'waiting_for_owner' as const,
    ...details,
    ...(await storePendingChange(context, kind, payload, risk)),
  };
}

export const RISK_TEXT: Record<Risk, string> = {
  low: 'Low risk.',
  medium: 'Medium risk: read what it affects before saying yes.',
  high: 'High risk.',
};

/** Who the change log names for a change applied through the assistant. */
export const assistantActor = (
  { playerUid, clientName }: ChangeContext,
  changeId: string
): ChangeActor => ({ playerUid, source: 'assistant', clientName, changeId });

/** Runs a service call for apply: a rule that refuses it now refuses the change. */
export async function refusedIfRulesSayNo<T>(save: () => Promise<T>): Promise<T> {
  try {
    return await save();
  } catch (error) {
    if (error instanceof ServiceError) throw new ChangeRefusedError(error.message);
    throw error;
  }
}

export const plural = (n: number, word: string, words = `${word}s`) => `${n} ${n === 1 ? word : words}`;

export const quoted = (text: string | null | undefined) => (text ? `"${text}"` : '(none)');
