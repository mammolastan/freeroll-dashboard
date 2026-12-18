import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ChangeActor, recordChanges } from '@/lib/services/change-log';
import { ServiceError } from '@/lib/services/errors';

/**
 * Saving a league's own blind schedules. Schedules provided by Open Bar League
 * (league_id null) cannot be changed. The admin Blind Schedules page and the
 * league assistant both save through here, and every change lands in the league
 * change log (kind "blind_schedule", target the schedule id).
 *
 * Games read a schedule's levels when their timer starts or resumes, so editing
 * one also changes tournaments that use it and have not finished.
 */

export const BLIND_SCHEDULE_KIND = 'blind_schedule';

/** What the admin page sends. Undefined means "leave as it is"; a null cutoff clears it. */
export interface BlindScheduleInput {
  name?: string;
  description?: string;
  levels?: unknown[];
  self_checkin_cutoff_level?: number | string | null;
}

type ScheduleRow = Prisma.BlindScheduleGetPayload<object>;

function parseLevels(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/** A schedule as the change log keeps it. */
export function scheduleSnapshot(schedule: ScheduleRow) {
  return {
    name: schedule.name,
    description: schedule.description,
    levels: parseLevels(schedule.levels),
    selfCheckInClosesAfterLevel: schedule.self_checkin_cutoff_level,
    active: schedule.is_active,
  };
}
export type ScheduleSnapshot = ReturnType<typeof scheduleSnapshot>;

const cutoffOf = (value: BlindScheduleInput['self_checkin_cutoff_level']) => (value != null ? Number(value) : null);

export async function createBlindSchedule(leagueId: number, input: BlindScheduleInput, actor: ChangeActor) {
  const { name, description, levels } = input;
  if (!name || typeof name !== 'string' || name.trim().length === 0) throw new ServiceError('Name is required');
  if (!Array.isArray(levels) || levels.length === 0) throw new ServiceError('Levels array is required');

  return prisma.$transaction(async (tx) => {
    const schedule = await tx.blindSchedule.create({
      data: {
        league_id: leagueId,
        name: name.trim(),
        description: (description ?? '').trim(),
        levels: JSON.stringify(levels),
        self_checkin_cutoff_level: cutoffOf(input.self_checkin_cutoff_level),
        is_active: true,
        created_by: actor.playerUid,
      },
    });
    const changeId = await recordChanges(tx, leagueId, actor, [
      { kind: BLIND_SCHEDULE_KIND, target: String(schedule.id), before: null, after: scheduleSnapshot(schedule) },
    ]);
    return { schedule, changeId };
  });
}

/** One of the league's own active schedules, or the reason it can't be changed. */
async function ownSchedule(tx: Prisma.TransactionClient, leagueId: number, scheduleId: number, verb: string) {
  const existing = await tx.blindSchedule.findFirst({ where: { id: scheduleId, is_active: true } });
  if (!existing) throw new ServiceError('Schedule not found', 404);
  if (existing.league_id === null) throw new ServiceError(`System schedules cannot be ${verb}`, 403);
  if (existing.league_id !== leagueId) throw new ServiceError('Forbidden', 403);
  return existing;
}

export async function updateBlindSchedule(
  leagueId: number,
  scheduleId: number,
  input: BlindScheduleInput,
  actor: ChangeActor
) {
  return prisma.$transaction(async (tx) => {
    const existing = await ownSchedule(tx, leagueId, scheduleId, 'edited');

    const name = input.name?.trim();
    if (name !== undefined && name.length === 0) throw new ServiceError('Name cannot be empty');
    const description = input.description?.trim();

    const schedule = await tx.blindSchedule.update({
      where: { id: scheduleId },
      data: {
        ...(name !== undefined && { name }),
        ...(description !== undefined && { description }),
        ...(input.levels && { levels: JSON.stringify(input.levels) }),
        ...('self_checkin_cutoff_level' in input && {
          self_checkin_cutoff_level: cutoffOf(input.self_checkin_cutoff_level),
        }),
        updated_at: new Date(),
      },
    });
    const before = scheduleSnapshot(existing);
    const after = scheduleSnapshot(schedule);
    const changeId = await recordChanges(
      tx,
      leagueId,
      actor,
      JSON.stringify(before) === JSON.stringify(after)
        ? []
        : [{ kind: BLIND_SCHEDULE_KIND, target: String(scheduleId), before, after }]
    );
    return { schedule, changeId };
  });
}

/** Hides the schedule; games that used it keep their record of it. */
export async function deleteBlindSchedule(leagueId: number, scheduleId: number, actor: ChangeActor) {
  await prisma.$transaction(async (tx) => {
    const existing = await ownSchedule(tx, leagueId, scheduleId, 'deleted');
    const schedule = await tx.blindSchedule.update({
      where: { id: scheduleId },
      data: { is_active: false, updated_at: new Date() },
    });
    await recordChanges(tx, leagueId, actor, [
      {
        kind: BLIND_SCHEDULE_KIND,
        target: String(scheduleId),
        before: scheduleSnapshot(existing),
        after: scheduleSnapshot(schedule),
      },
    ]);
  });
}
