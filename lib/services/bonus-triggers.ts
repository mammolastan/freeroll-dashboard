import type { Prisma } from '@prisma/client';
import { SYSTEM_DEFAULT_TRIGGERS } from '@/lib/default-triggers';
import { prisma } from '@/lib/prisma';
import { ChangeActor, ChangeEntry, recordChanges } from '@/lib/services/change-log';
import { isUniqueViolation, ServiceError } from '@/lib/services/errors';

/**
 * Saving a league's bonus triggers. Built-in triggers (league_id null) are shared
 * by every league: a league that edits one gets its own copy with the same name,
 * which replaces the built-in one for that league (see mergeBonusTriggers).
 * Removing the copy brings the built-in one back.
 *
 * The admin Bonus Triggers page and the league assistant both save through here,
 * and every change lands in the league change log (kind "bonus_trigger", target
 * the league's trigger id; before and after are the values in effect for the
 * league, so editing a built-in trigger shows the built-in values as before).
 *
 * Points are copied into a game when it is finalized, so a change only affects
 * games finalized afterwards, including tournaments already running.
 */

export const BONUS_TRIGGER_KIND = 'bonus_trigger';

/** What the admin page sends. Undefined means "leave as it is". */
export interface BonusTriggerInput {
  name?: string;
  points?: number;
  description?: string | null;
  icon?: string | null;
  isActive?: boolean;
}

type TriggerRow = Prisma.bonus_trigger_typesGetPayload<object>;

/** A trigger as the change log keeps it. */
export function triggerSnapshot(trigger: TriggerRow) {
  return {
    name: trigger.name,
    points: trigger.points,
    description: trigger.description,
    icon: trigger.icon,
    active: trigger.is_active,
    builtIn: trigger.league_id === null,
  };
}
export type TriggerSnapshot = ReturnType<typeof triggerSnapshot>;

const NAME_TAKEN = 'A trigger with this name already exists';

/** Makes sure the built-in triggers exist. */
export async function ensureSystemDefaults() {
  for (const defaultTrigger of SYSTEM_DEFAULT_TRIGGERS) {
    const existing = await prisma.bonus_trigger_types.findFirst({
      where: { league_id: null, name: defaultTrigger.name },
    });
    if (!existing) {
      await prisma.bonus_trigger_types.create({
        data: {
          league_id: null,
          name: defaultTrigger.name,
          points: defaultTrigger.points,
          description: defaultTrigger.description,
          icon: defaultTrigger.icon,
          is_active: true,
        },
      });
    }
  }
}

/** A trigger the league can see: its own or a built-in one. */
export function findLeagueTrigger(leagueId: number, triggerId: number) {
  return prisma.bonus_trigger_types.findFirst({
    where: { id: triggerId, OR: [{ league_id: leagueId }, { league_id: null }] },
  });
}

const pointsAreValid = (points: unknown) => typeof points === 'number' && points >= 0;

export async function createBonusTrigger(leagueId: number, input: BonusTriggerInput, actor: ChangeActor) {
  const name = input.name?.trim();
  if (!name) throw new ServiceError('Name is required');
  if (!pointsAreValid(input.points)) throw new ServiceError('Points must be a non-negative number');
  try {
    return await prisma.$transaction(async (tx) => {
      const trigger = await tx.bonus_trigger_types.create({
        data: {
          league_id: leagueId,
          name,
          points: input.points!,
          description: input.description?.trim() || null,
          icon: input.icon?.trim() || null,
          is_active: input.isActive !== undefined ? Boolean(input.isActive) : true,
        },
      });
      const changeId = await recordChanges(tx, leagueId, actor, [
        { kind: BONUS_TRIGGER_KIND, target: String(trigger.id), before: null, after: triggerSnapshot(trigger) },
      ]);
      return { trigger, changeId };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ServiceError(NAME_TAKEN, 409);
    throw error;
  }
}

const changedFields = (input: BonusTriggerInput) => ({
  ...(input.name !== undefined && { name: input.name.trim() }),
  ...(input.points !== undefined && { points: input.points }),
  ...(input.description !== undefined && { description: input.description?.trim() || null }),
  ...(input.icon !== undefined && { icon: input.icon?.trim() || null }),
  ...(input.isActive !== undefined && { is_active: Boolean(input.isActive) }),
});

/**
 * Edits one of the league's triggers. Editing a built-in trigger creates the
 * league's copy of it, or updates the copy it already has.
 */
export async function updateBonusTrigger(
  leagueId: number,
  triggerId: number,
  input: BonusTriggerInput,
  actor: ChangeActor
) {
  if (input.points !== undefined && !pointsAreValid(input.points)) {
    throw new ServiceError('Points must be a non-negative number');
  }
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.bonus_trigger_types.findFirst({
        where: { id: triggerId, OR: [{ league_id: leagueId }, { league_id: null }] },
      });
      if (!existing) throw new ServiceError('Trigger type not found', 404);
      const isSystemDefault = existing.league_id === null;

      let before: TriggerRow = existing;
      let trigger: TriggerRow;
      if (isSystemDefault) {
        const existingOverride = await tx.bonus_trigger_types.findFirst({
          where: { league_id: leagueId, name: existing.name },
        });
        if (existingOverride) {
          before = existingOverride;
          trigger = await tx.bonus_trigger_types.update({
            where: { id: existingOverride.id },
            data: changedFields(input),
          });
        } else {
          trigger = await tx.bonus_trigger_types.create({
            data: {
              league_id: leagueId,
              name: input.name !== undefined ? input.name.trim() : existing.name,
              points: input.points !== undefined ? input.points : existing.points,
              description: input.description !== undefined ? input.description?.trim() || null : existing.description,
              icon: input.icon !== undefined ? input.icon?.trim() || null : existing.icon,
              is_active: input.isActive !== undefined ? Boolean(input.isActive) : existing.is_active,
            },
          });
        }
      } else {
        trigger = await tx.bonus_trigger_types.update({ where: { id: triggerId }, data: changedFields(input) });
      }

      // Compared without "builtIn": a new copy has the built-in values, so nothing changed for players
      const values = (row: TriggerRow) => JSON.stringify({ ...triggerSnapshot(row), builtIn: undefined });
      const entries: ChangeEntry[] =
        values(before) === values(trigger)
          ? []
          : [{ kind: BONUS_TRIGGER_KIND, target: String(trigger.id), before: triggerSnapshot(before), after: triggerSnapshot(trigger) }];
      const changeId = await recordChanges(tx, leagueId, actor, entries);
      return { trigger, isSystemDefault, changeId };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ServiceError(NAME_TAKEN, 409);
    throw error;
  }
}

/**
 * Built-in triggers cannot be deleted. The league's copy of a built-in trigger
 * is deleted, so the built-in one is back; the league's own triggers are made
 * inactive.
 */
export async function deleteBonusTrigger(leagueId: number, triggerId: number, actor: ChangeActor) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.bonus_trigger_types.findFirst({
      where: { id: triggerId, OR: [{ league_id: leagueId }, { league_id: null }] },
    });
    if (!existing) throw new ServiceError('Trigger type not found', 404);
    if (existing.league_id === null) throw new ServiceError('System default triggers cannot be deleted', 403);

    const systemDefault = await tx.bonus_trigger_types.findFirst({
      where: { league_id: null, name: existing.name },
    });
    if (systemDefault) {
      await tx.bonus_trigger_types.delete({ where: { id: triggerId } });
      await recordChanges(tx, leagueId, actor, [
        {
          kind: BONUS_TRIGGER_KIND,
          target: String(triggerId),
          before: triggerSnapshot(existing),
          after: triggerSnapshot(systemDefault),
        },
      ]);
      return { revertedToDefault: true };
    }
    const trigger = await tx.bonus_trigger_types.update({ where: { id: triggerId }, data: { is_active: false } });
    await recordChanges(
      tx,
      leagueId,
      actor,
      existing.is_active
        ? [{ kind: BONUS_TRIGGER_KIND, target: String(triggerId), before: triggerSnapshot(existing), after: triggerSnapshot(trigger) }]
        : []
    );
    return { revertedToDefault: false };
  });
}
