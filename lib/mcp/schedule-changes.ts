import { z } from 'zod';
import { availableToLeague, resolveNewGameBlindSchedule } from '@/lib/blind-schedules';
import type { BlindLevel } from '@/lib/blindLevels';
import { getLeagueConfig } from '@/lib/league-config';
import { ChangeContext, registerChangeKind } from '@/lib/mcp/changes';
import {
  assistantActor,
  ChangeInputError,
  ownerDoesItInAdminPages,
  plural,
  quoted,
  refusedIfRulesSayNo,
  RISK_TEXT,
  waitForOwner,
} from '@/lib/mcp/setup-changes';
import { prisma } from '@/lib/prisma';
import { createBlindSchedule, scheduleSnapshot, updateBlindSchedule } from '@/lib/services/blind-schedules';

/**
 * Blind schedules through the assistant. Creating one and editing one of the
 * league's own are medium risk; deleting one is high risk: steps for the owner.
 * Schedules provided by Open Bar League cannot be changed by any league.
 *
 * Levels are given as list_blind_schedules shows them and stored the way the
 * admin page stores them (level, duration, smallBlind, bigBlind, ante, isbreak).
 */

export const BLIND_SCHEDULE_CHANGE_KIND = 'blind_schedule';

const playLevel = z.object({
  minutes: z.int().min(1).max(240),
  smallBlind: z.int().min(0).max(100_000_000),
  bigBlind: z.int().min(1).max(100_000_000),
  ante: z.int().min(0).max(100_000_000).optional(),
});
const breakLevel = z.object({ break: z.literal(true), minutes: z.int().min(1).max(240) });

export const scheduleChangeInput = z.object({
  action: z.enum(['create', 'edit', 'delete']).describe("create a schedule, edit one of the league's own, or delete one."),
  scheduleId: z.int().positive().optional().describe('For edit and delete: the id from list_blind_schedules.'),
  name: z.string().trim().min(1).max(100).optional().describe('Required for create.'),
  description: z.string().trim().max(255).optional(),
  levels: z
    .array(z.union([breakLevel, playLevel]))
    .min(1)
    .max(100)
    .optional()
    .describe('Every level in order, the whole list, as list_blind_schedules shows them: {minutes, smallBlind, bigBlind, ante} or {break: true, minutes}. Required for create.'),
  selfCheckInClosesAfterLevel: z
    .int()
    .min(1)
    .nullable()
    .optional()
    .describe('The level after which players can no longer check themselves in; null for no limit. Must be a playing level, not a break.'),
});
export type ScheduleChangeInput = z.infer<typeof scheduleChangeInput>;

type Payload = {
  action: 'create' | 'edit';
  scheduleId?: number;
  fields: { name?: string; description?: string; levels?: BlindLevel[]; self_checkin_cutoff_level?: number | null };
};

/** The form the admin page saves: numbered from 1, breaks included. */
function toStored(levels: NonNullable<ScheduleChangeInput['levels']>): BlindLevel[] {
  return levels.map((level, i) =>
    'break' in level
      ? { level: i + 1, duration: level.minutes, smallBlind: 0, bigBlind: 0, isbreak: true }
      : {
          level: i + 1,
          duration: level.minutes,
          smallBlind: level.smallBlind,
          bigBlind: level.bigBlind,
          ante: level.ante ?? 0,
          isbreak: false,
        }
  );
}

/** "1: 100/200 (20 min), break (10 min), 2: 200/400 ante 50 (20 min)" */
function levelsText(levels: unknown): string {
  if (!Array.isArray(levels)) return '(unreadable levels)';
  return levels
    .map((l: BlindLevel) =>
      l.isbreak
        ? `break (${l.duration} min)`
        : `${l.level}: ${l.smallBlind}/${l.bigBlind}${l.ante ? ` ante ${l.ante}` : ''} (${l.duration} min)`
    )
    .join(', ');
}

const cutoffText = (level: number | null | undefined) => (level == null ? 'no limit' : `after level ${level}`);

function checkLevels(levels: BlindLevel[] | undefined, cutoff: number | null | undefined) {
  const problems: string[] = [];
  if (levels) {
    if (!levels.some((l) => !l.isbreak)) problems.push('A schedule needs at least one playing level.');
    for (const l of levels) {
      if (!l.isbreak && l.bigBlind < l.smallBlind) problems.push(`Level ${l.level}: the big blind is smaller than the small blind.`);
    }
  }
  if (cutoff != null && levels && !levels.some((l) => !l.isbreak && l.level === cutoff)) {
    problems.push(`Self check-in can only close after a playing level; level ${cutoff} is not one.`);
  }
  if (problems.length) throw new ChangeInputError(`Not proposed. ${problems.join(' ')}`);
}

async function readSchedule(leagueId: number, scheduleId: number | undefined) {
  if (scheduleId === undefined) throw new ChangeInputError('Not proposed. Give the scheduleId from list_blind_schedules.');
  const schedule = await prisma.blindSchedule.findFirst({ where: { id: scheduleId, ...availableToLeague(leagueId) } });
  if (!schedule) throw new ChangeInputError('Not proposed. The league has no blind schedule with that id. Call list_blind_schedules.');
  if (schedule.league_id === null) {
    throw new ChangeInputError(
      `Not proposed. "${schedule.name}" is provided by Open Bar League and cannot be changed. Create the league's own schedule instead, starting from its levels in list_blind_schedules.`
    );
  }
  return schedule;
}

/** Tournaments not yet finalized that will run with this schedule. */
const unfinishedUsing = (leagueId: number, scheduleId: number) =>
  prisma.tournamentDraft.count({
    where: { league_id: leagueId, blind_schedule: String(scheduleId), status: { not: 'integrated' } },
  });

const nameTaken = async (leagueId: number, name: string, exceptId?: number) =>
  (await prisma.blindSchedule.findMany({ where: availableToLeague(leagueId), select: { id: true, name: true } })).some(
    (s) => s.id !== exceptId && s.name.toLowerCase() === name.toLowerCase()
  );

export async function proposeBlindScheduleChange(context: ChangeContext, input: ScheduleChangeInput) {
  const { league } = context;

  if (input.action === 'delete') {
    const schedule = await readSchedule(league.id, input.scheduleId);
    const config = await getLeagueConfig(league.id);
    const isDefault = config.gameDefaults.defaultBlindScheduleId === schedule.id;
    return ownerDoesItInAdminPages(league, 'blind-schedules', {
      why: 'Deleting a blind schedule is high risk, so the owner does it on the admin page.',
      expectedEffect: [
        `"${schedule.name}" can no longer be picked for games.`,
        isDefault && 'It is the schedule new games start with, so they will start with the Standard schedule until another is chosen on the Game Defaults page.',
      ]
        .filter(Boolean)
        .join(' '),
      steps: [`Find "${schedule.name}" under the league's schedules, click "Delete" (the bin) and confirm.`],
    });
  }

  const levels = input.levels && toStored(input.levels);

  if (input.action === 'create') {
    if (input.scheduleId !== undefined) throw new ChangeInputError('Not proposed. Leave out scheduleId to create a schedule.');
    if (!input.name || !levels) throw new ChangeInputError('Not proposed. A new schedule needs a name and its levels.');
    checkLevels(levels, input.selfCheckInClosesAfterLevel);
    if (await nameTaken(league.id, input.name)) {
      throw new ChangeInputError(`Not proposed. The league can already use a schedule named "${input.name}". Choose another name.`);
    }
    const fields: Payload['fields'] = {
      name: input.name,
      description: input.description ?? '',
      levels,
      self_checkin_cutoff_level: input.selfCheckInClosesAfterLevel ?? null,
    };
    const playing = levels.filter((l) => !l.isbreak).length;
    return waitForOwner(context, BLIND_SCHEDULE_CHANGE_KIND, { action: 'create', fields } satisfies Payload, 'medium', {
      summary: [
        `Create the blind schedule "${input.name}" for ${league.name}: ${plural(playing, 'playing level')}, ${plural(levels.length - playing, 'break')}.`,
        `Levels: ${levelsText(levels)}.`,
        `Self check-in closes ${cutoffText(fields.self_checkin_cutoff_level)}.`,
        'It can be picked for new games; it is not the one new games start with unless that is changed on the Game Defaults page.',
        RISK_TEXT.medium,
      ].join(' '),
      before: null,
      after: { name: input.name, description: fields.description, levels: levelsText(levels), selfCheckIn: cutoffText(fields.self_checkin_cutoff_level) },
      affects: 'The schedules a tournament director can pick for a game.',
      risk: 'medium',
    });
  }

  // edit
  const schedule = await readSchedule(league.id, input.scheduleId);
  const now = scheduleSnapshot(schedule);
  const fields: Payload['fields'] = {};
  const changes: { label: string; before: string; after: string }[] = [];
  if (input.name !== undefined && input.name !== now.name) {
    if (await nameTaken(league.id, input.name, schedule.id)) {
      throw new ChangeInputError(`Not proposed. The league can already use a schedule named "${input.name}". Choose another name.`);
    }
    fields.name = input.name;
    changes.push({ label: 'Name', before: quoted(now.name), after: quoted(input.name) });
  }
  if (input.description !== undefined && input.description !== now.description) {
    fields.description = input.description;
    changes.push({ label: 'Description', before: quoted(now.description), after: quoted(input.description) });
  }
  if (levels && JSON.stringify(levels) !== JSON.stringify(now.levels)) {
    fields.levels = levels;
    changes.push({ label: 'Levels', before: levelsText(now.levels), after: levelsText(levels) });
  }
  if (input.selfCheckInClosesAfterLevel !== undefined && input.selfCheckInClosesAfterLevel !== now.selfCheckInClosesAfterLevel) {
    fields.self_checkin_cutoff_level = input.selfCheckInClosesAfterLevel;
    changes.push({
      label: 'Self check-in closes',
      before: cutoffText(now.selfCheckInClosesAfterLevel),
      after: cutoffText(input.selfCheckInClosesAfterLevel),
    });
  }
  if (changes.length === 0) throw new ChangeInputError(`Nothing would change: "${now.name}" already has these values.`);
  checkLevels(
    fields.levels ?? (now.levels as BlindLevel[]),
    'self_checkin_cutoff_level' in fields ? fields.self_checkin_cutoff_level : now.selfCheckInClosesAfterLevel
  );

  const [running, config] = await Promise.all([unfinishedUsing(league.id, schedule.id), getLeagueConfig(league.id)]);
  const isDefault =
    (await resolveNewGameBlindSchedule(league.id, [config.gameDefaults.defaultBlindScheduleId])) === String(schedule.id);
  const affects = [
    'Finished games keep their results; only how the timer runs changes.',
    running > 0 &&
      `${plural(running, 'tournament')} not yet finalized use${running === 1 ? 's' : ''} this schedule and will pick up the change when the timer next starts or resumes.`,
    isDefault && 'It is the schedule new games start with.',
  ].filter(Boolean) as string[];

  return waitForOwner(context, BLIND_SCHEDULE_CHANGE_KIND, { action: 'edit', scheduleId: schedule.id, fields } satisfies Payload, 'medium', {
    summary: [
      `Change the blind schedule "${now.name}":`,
      changes.map((c) => `${c.label} from ${c.before} to ${c.after}`).join('; ') + '.',
      ...affects,
      RISK_TEXT.medium,
    ].join(' '),
    changes,
    affects: affects.join(' '),
    risk: 'medium',
  });
}

registerChangeKind<Payload>(BLIND_SCHEDULE_CHANGE_KIND, {
  // Only schedules sharing the new name, and the schedule being changed, so
  // another schedule saved in the same conversation doesn't make this stale
  async currentValues({ league }, { action, scheduleId, fields }) {
    const name = fields.name?.toLowerCase();
    const names = name
      ? (
          await prisma.blindSchedule.findMany({ where: availableToLeague(league.id), select: { id: true, name: true }, orderBy: { id: 'asc' } })
        )
          .filter((s) => s.id !== scheduleId && s.name.toLowerCase() === name)
          .map((s) => [s.id, s.name])
      : [];
    if (action === 'create') return { names };
    const schedule = await prisma.blindSchedule.findFirst({ where: { id: scheduleId, league_id: league.id, is_active: true } });
    return { names, schedule: schedule && scheduleSnapshot(schedule) };
  },

  async apply(context, { action, scheduleId, fields }, changeId) {
    const actor = assistantActor(context, changeId);
    if (action === 'create') {
      const { schedule } = await refusedIfRulesSayNo(() => createBlindSchedule(context.league.id, fields, actor));
      return {
        created: { id: schedule.id, name: schedule.name },
        nextStep: 'Tell the owner the schedule was created. The change is in the league change log (list_recent_changes).',
      };
    }
    const { schedule } = await refusedIfRulesSayNo(() => updateBlindSchedule(context.league.id, scheduleId!, fields, actor));
    return {
      changed: { id: schedule.id, name: schedule.name },
      nextStep: 'Tell the owner what changed. The change is in the league change log (list_recent_changes).',
    };
  },
});
