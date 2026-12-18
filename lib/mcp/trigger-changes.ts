import { z } from 'zod';
import { mergeBonusTriggers } from '@/lib/bonus-triggers';
import { getLeagueConfig } from '@/lib/league-config';
import { ChangeContext, registerChangeKind } from '@/lib/mcp/changes';
import {
  assistantActor,
  ChangeInputError,
  ownerDoesItInAdminPages,
  quoted,
  refusedIfRulesSayNo,
  RISK_TEXT,
  waitForOwner,
} from '@/lib/mcp/setup-changes';
import { prisma } from '@/lib/prisma';
import { createBonusTrigger, ensureSystemDefaults, triggerSnapshot, updateBonusTrigger } from '@/lib/services/bonus-triggers';

/**
 * Bonus triggers through the assistant. Creating one, and editing the name,
 * points, description or whether it is on, are medium risk. Editing a built-in
 * trigger gives the league its own copy, as on the admin page. Removing that
 * copy ("Reset to default") is high risk: it also takes the copy off tournaments
 * that are still running, so the owner does it on the admin page.
 *
 * Points are copied into a game when it is finalized, so no change here alters
 * a finalized game.
 */

export const BONUS_TRIGGER_CHANGE_KIND = 'bonus_trigger';

export const triggerChangeInput = z.object({
  action: z
    .enum(['create', 'edit', 'delete'])
    .describe('create a trigger, edit one (including switching it on or off), or delete one.'),
  triggerId: z.int().positive().optional().describe('For edit and delete: the id from list_bonus_triggers.'),
  name: z.string().trim().min(1).max(100).optional().describe('Required for create.'),
  points: z.int().min(0).max(100_000).optional().describe('Points per time it is given. Required for create.'),
  description: z.string().trim().max(500).optional().describe('What earns it. An empty text removes it.'),
  active: z.boolean().optional().describe('Whether it can be given in games.'),
});
export type TriggerChangeInput = z.infer<typeof triggerChangeInput>;

type Fields = { name?: string; points?: number; description?: string | null; isActive?: boolean };
type Payload = { action: 'create' | 'edit'; triggerId?: number; fields: Fields };

const POINTS_NOTE =
  'Points are added when a game is finalized: finalized games keep the points they had, and tournaments still running get the new value when they are finalized.';

/** What the league sees: its own triggers and the built-in ones it hasn't copied. */
async function leagueTriggers(leagueId: number) {
  const rows = await prisma.bonus_trigger_types.findMany({ where: { OR: [{ league_id: leagueId }, { league_id: null }] } });
  return mergeBonusTriggers(rows, leagueId);
}

const showValue = (key: string, value: unknown) =>
  key === 'active' ? (value ? 'On' : 'Off') : key === 'points' ? String(value) : quoted(value as string | null);

const LABELS = { name: 'Name', points: 'Points', description: 'Description', active: 'On' } as const;

export async function proposeBonusTriggerChange(context: ChangeContext, input: TriggerChangeInput) {
  const { league } = context;
  await ensureSystemDefaults();
  const triggers = await leagueTriggers(league.id);
  const config = await getLeagueConfig(league.id);
  const switchedOff = config.bonusPointsEnabled
    ? null
    : 'Bonus triggers are switched off for the league ("Enable Bonus Triggers"), so no trigger can be given until they are switched on.';
  const nameClash = (name: string, exceptName?: string) =>
    triggers.find(
      ({ trigger }) => trigger.name.toLowerCase() === name.toLowerCase() && trigger.name.toLowerCase() !== exceptName?.toLowerCase()
    );

  if (input.action === 'create') {
    if (input.triggerId !== undefined) throw new ChangeInputError('Not proposed. Leave out triggerId to create a trigger.');
    if (!input.name || input.points === undefined) throw new ChangeInputError('Not proposed. A new trigger needs a name and points.');
    const clash = nameClash(input.name);
    if (clash) throw new ChangeInputError(`Not proposed. The league already has a trigger named "${clash.trigger.name}". Edit that one, or choose another name.`);
    const fields: Fields = {
      name: input.name,
      points: input.points,
      description: input.description || null,
      isActive: input.active ?? true,
    };
    return waitForOwner(context, BONUS_TRIGGER_CHANGE_KIND, { action: 'create', fields } satisfies Payload, 'medium', {
      summary: [
        `Create the bonus trigger "${input.name}" worth ${input.points} points${fields.isActive ? '' : ', switched off'}.`,
        fields.description ? `Description: ${fields.description}.` : '',
        'Tournament directors can give it to players during a game.',
        switchedOff,
        RISK_TEXT.medium,
      ]
        .filter(Boolean)
        .join(' '),
      before: null,
      after: { name: input.name, points: input.points, description: fields.description, active: fields.isActive },
      affects: `The triggers a tournament director can give in a game. ${POINTS_NOTE}`,
      risk: 'medium',
    });
  }

  if (input.triggerId === undefined) throw new ChangeInputError('Not proposed. Give the triggerId from list_bonus_triggers.');
  const found = triggers.find(({ trigger }) => trigger.id === input.triggerId);
  if (!found) {
    const hidden = await prisma.bonus_trigger_types.findFirst({ where: { id: input.triggerId, league_id: null } });
    const copy = hidden && triggers.find(({ trigger }) => trigger.name.toLowerCase() === hidden.name.toLowerCase());
    throw new ChangeInputError(
      copy
        ? `Not proposed. The league uses its own copy of "${hidden!.name}": use triggerId ${copy.trigger.id}.`
        : 'Not proposed. The league has no bonus trigger with that id. Call list_bonus_triggers.'
    );
  }
  const { trigger, isOverride } = found;
  const builtIn = trigger.league_id === null;

  if (input.action === 'delete') {
    if (builtIn) {
      throw new ChangeInputError(
        `Not proposed. "${trigger.name}" is built into Open Bar League and cannot be deleted. It can be switched off: propose an edit with active false.`
      );
    }
    if (!isOverride) {
      throw new ChangeInputError(
        `Not proposed. The league's own triggers are switched off, not deleted, so past games keep showing them. Propose an edit of "${trigger.name}" with active false.`
      );
    }
    return ownerDoesItInAdminPages(league, 'bonus-triggers', {
      why: `"${trigger.name}" is the league's copy of a built-in trigger. Removing it brings the built-in one back and takes it off tournaments still running, which is high risk, so the owner does it on the admin page.`,
      expectedEffect: `The built-in "${trigger.name}" comes back with its own points. Finalized games keep their points.`,
      steps: [`Find "${trigger.name}", click "Reset to default" and confirm.`],
    });
  }

  // edit
  if (input.name !== undefined && input.name !== trigger.name && (builtIn || isOverride)) {
    throw new ChangeInputError(
      `Not proposed. "${trigger.name}" is ${builtIn ? 'built into Open Bar League' : "the league's copy of a built-in trigger"}, and its name is what links the two, so it can't be renamed. Create a new trigger with the new name and switch this one off instead.`
    );
  }
  if (input.name !== undefined && input.name !== trigger.name) {
    const clash = nameClash(input.name, trigger.name);
    if (clash) throw new ChangeInputError(`Not proposed. The league already has a trigger named "${clash.trigger.name}".`);
  }
  const fields: Fields = {
    ...(input.name !== undefined && input.name !== trigger.name && { name: input.name }),
    ...(input.points !== undefined && input.points !== trigger.points && { points: input.points }),
    ...(input.description !== undefined &&
      (input.description || null) !== trigger.description && { description: input.description || null }),
    ...(input.active !== undefined && input.active !== trigger.is_active && { isActive: input.active }),
  };
  if (Object.keys(fields).length === 0) throw new ChangeInputError(`Nothing would change: "${trigger.name}" already has these values.`);

  const before = triggerSnapshot(trigger);
  const after = {
    ...before,
    ...(fields.name !== undefined && { name: fields.name }),
    ...(fields.points !== undefined && { points: fields.points }),
    ...(fields.description !== undefined && { description: fields.description }),
    ...(fields.isActive !== undefined && { active: fields.isActive }),
  };
  const changes = (Object.keys(LABELS) as (keyof typeof LABELS)[])
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map((key) => ({ label: LABELS[key], before: showValue(key, before[key]), after: showValue(key, after[key]) }));

  const running = builtIn
    ? await prisma.draft_trigger_assignments.count({
        where: { trigger_type_id: trigger.id, tournament_draft: { league_id: league.id, status: { not: 'integrated' } } },
      })
    : 0;
  const affects = [
    fields.points !== undefined && POINTS_NOTE,
    fields.isActive === false && 'It can no longer be given in games. Points already given stay.',
    fields.isActive === true && 'It can be given in games again.',
    builtIn &&
      `"${trigger.name}" is built into Open Bar League, so this gives ${league.name} its own copy with these values; "Reset to default" on the admin page brings the built-in one back.`,
    running > 0 &&
      `${running} award(s) of it in tournaments still running were made before the copy and keep the built-in values.`,
    switchedOff,
  ].filter(Boolean) as string[];

  return waitForOwner(
    context,
    BONUS_TRIGGER_CHANGE_KIND,
    { action: 'edit', triggerId: trigger.id, fields } satisfies Payload,
    'medium',
    {
      summary: [
        `Change the bonus trigger "${trigger.name}":`,
        changes.map((c) => `${c.label} from ${c.before} to ${c.after}`).join('; ') + '.',
        ...affects,
        RISK_TEXT.medium,
      ].join(' '),
      changes,
      affects: affects.join(' '),
      risk: 'medium',
    }
  );
}

registerChangeKind<Payload>(BONUS_TRIGGER_CHANGE_KIND, {
  // Only the trigger being changed and any that share the new name, so creating
  // or editing another trigger in the same conversation doesn't make this stale
  async currentValues({ league }, { triggerId, fields }) {
    const name = fields.name?.toLowerCase();
    return (await leagueTriggers(league.id))
      .filter(({ trigger }) => trigger.id === triggerId || (name !== undefined && trigger.name.toLowerCase() === name))
      .map(({ trigger }) => [trigger.id, triggerSnapshot(trigger)]);
  },

  async apply(context, { action, triggerId, fields }, changeId) {
    const actor = assistantActor(context, changeId);
    const result =
      action === 'create'
        ? await refusedIfRulesSayNo(() => createBonusTrigger(context.league.id, fields, actor))
        : await refusedIfRulesSayNo(() => updateBonusTrigger(context.league.id, triggerId!, fields, actor));
    const { trigger } = result;
    return {
      [action === 'create' ? 'created' : 'changed']: {
        id: trigger.id,
        name: trigger.name,
        points: trigger.points,
        active: trigger.is_active,
      },
      nextStep: 'Tell the owner what changed. The change is in the league change log (list_recent_changes).',
    };
  },
});
