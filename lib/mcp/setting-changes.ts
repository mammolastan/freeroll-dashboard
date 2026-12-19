import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { availableToLeague } from '@/lib/blind-schedules';
import { adminPageLink } from '@/lib/mcp/admin-pages';
import {
  ChangeContext,
  ChangeRefusedError,
  registerChangeKind,
  storePendingChange,
} from '@/lib/mcp/changes';
import type { McpLeague } from '@/lib/mcp/config';
import {
  checkSettingsRules,
  effectiveSettings,
  readSettings,
  SettingsError,
  SettingsPatch,
  updateLeagueSettings,
} from '@/lib/services/league-settings';
import { LeagueConfig, ScoringRule } from '@/types/league-config';
import { Risk, settingValue, WorkingSetting, WORKING_SETTINGS } from '@/types/settings-catalog';

/**
 * Changing the league's own settings (LeagueConfig) through the assistant.
 * Low and medium risk: a pending change for the owner to confirm. High risk, and
 * pictures that have to be uploaded: steps for the owner on the admin page.
 */

export const SETTINGS_KIND = 'settings';

/** A problem with what the assistant asked for. Its text is shown to the assistant. */
export class SettingInputError extends Error {}

const byKey = new Map(WORKING_SETTINGS.map((entry) => [entry.key, entry]));
export const SETTING_KEYS = WORKING_SETTINGS.map(({ key }) => key) as [string, ...string[]];

/** Pictures are uploaded on the admin page, which also makes the files; a typed address is not enough. */
const UPLOADED = new Set(['leagueImageUrl', 'pwa.logoUrl']);

/** Scoring only counts for games finalized later, so before the first one it changes nothing yet. */
const SCORING = 'scoringSystem.';
export const hasFinalizedGames = async (leagueId: number) =>
  (await prisma.games.findFirst({ where: { league_id: leagueId }, select: { id: true } })) !== null;

/** The risk in this league: scoring is high once a game has been finalized, and medium before. */
const riskOf = ({ key, meaning }: WorkingSetting, hasGames: boolean): Risk =>
  key.startsWith(SCORING) && !hasGames ? 'medium' : meaning.risk;

const RISK_ORDER: Risk[] = ['low', 'medium', 'high'];
const highest = (risks: Risk[]) => RISK_ORDER[Math.max(0, ...risks.map((r) => RISK_ORDER.indexOf(r)))];

export interface RequestedSetting {
  setting: string;
  value: unknown;
}

/** What is stored for apply_change: the validated values only. */
type Payload = { changes: { setting: string; value: unknown }[] };

// ---------------------------------------------------------------- reading and writing values

/** The values as get_league_config shows them, so before and after are compared the same way. */
const currentView = effectiveSettings;

/** Turns [{setting: "gameDefaults.allowChat", value: false}] into a nested LeagueConfig patch. */
function toPatch(config: LeagueConfig, changes: Payload['changes']): SettingsPatch {
  const patch: Record<string, unknown> = {};
  for (const { setting, value } of changes) {
    const parts = setting.split('.');
    let node = patch;
    for (const part of parts.slice(0, -1)) node = (node[part] ??= {}) as Record<string, unknown>;
    node[parts[parts.length - 1]] = value;
  }
  // The points table is saved whole: keep the half that isn't changing
  if (patch.scoringSystem) {
    patch.scoringSystem = { ...currentView(config).scoringSystem, ...(patch.scoringSystem as object) };
  }
  return patch as SettingsPatch;
}

// ---------------------------------------------------------------- plain words

const ordinal = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;

/** Names of the blind schedules the league can use, for "before" and "after". */
async function scheduleNames(leagueId: number): Promise<Map<number, string>> {
  const schedules = await prisma.blindSchedule.findMany({
    where: availableToLeague(leagueId),
    select: { id: true, name: true },
  });
  return new Map(schedules.map((s) => [s.id, s.name]));
}

/** A value as the owner would say it. */
export function valueText(key: string, value: unknown, schedules: Map<number, string>): string {
  if (value === null || value === undefined) {
    return key === 'gameDefaults.defaultBlindScheduleId' ? 'Standard (none chosen)' : 'none';
  }
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (key === 'gameDefaults.defaultBlindScheduleId') {
    return `${schedules.get(value as number) ?? 'a schedule the league cannot use'} (id ${value})`;
  }
  if (key === 'tvScreenSettings.slideRotationSeconds') return `${value} seconds`;
  if (key === 'scoringSystem.rules') {
    return (value as ScoringRule[])
      .slice()
      .sort((a, b) => a.placement - b.placement)
      .map((rule) => `${ordinal(rule.placement)}: ${rule.points}`)
      .join(', ');
  }
  if (typeof value === 'string') return value === '' ? '(empty)' : `"${value}"`;
  return JSON.stringify(value);
}

const SAVE_BUTTON: Partial<Record<string, string>> = { scoring: 'Save scoring system' };

// ---------------------------------------------------------------- propose

interface Described {
  entry: WorkingSetting;
  risk: Risk;
  setting: string;
  label: string;
  before: unknown;
  after: unknown;
  beforeText: string;
  afterText: string;
}

/** Steps for the owner, one admin page at a time. */
function adminSteps(league: McpLeague, items: Described[]) {
  const steps: string[] = [];
  const pages = [...new Set(items.map((item) => item.entry.meaning.adminPage))];
  for (const page of pages) {
    const onPage = items.filter((item) => item.entry.meaning.adminPage === page);
    const { name, url } = adminPageLink(league, page);
    steps.push(`Open the ${name} page in the admin area: ${url}`);
    for (const item of onPage) {
      if (UPLOADED.has(item.setting)) {
        steps.push(`Under "${item.label}", upload the picture from your device. It saves as soon as it is uploaded.`);
      } else if (item.setting === 'scoringSystem.rules') {
        steps.push(`In the "${item.label}", set the points to: ${item.afterText}. Add or remove rows so only these places are listed.`);
      } else {
        steps.push(`Change "${item.label}" from ${item.beforeText} to ${item.afterText}.`);
      }
    }
    if (onPage.some((item) => !UPLOADED.has(item.setting))) {
      steps.push(`Press "${SAVE_BUTTON[page] ?? 'Save Changes'}".`);
    }
  }
  steps.push('Tell the assistant when it is done, so it can check the new value.');
  return steps.map((step, i) => `${i + 1}. ${step}`);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Checks a requested settings change against the catalog and the rules. Returns
 * a pending change to confirm, or the admin page steps for what only the owner
 * can do there. Throws SettingInputError for anything the assistant must fix.
 */
export async function proposeSettingChange(context: ChangeContext, requested: RequestedSetting[]) {
  const { league } = context;

  const problems: string[] = [];
  const seen = new Set<string>();
  const valid: Payload['changes'] = [];
  for (const { setting, value } of requested) {
    const entry = byKey.get(setting);
    if (!entry) {
      problems.push(`${setting}: there is no such setting. Call describe_settings for the ones that exist.`);
      continue;
    }
    if (seen.has(setting)) {
      problems.push(`${setting}: listed twice. Give each setting once.`);
      continue;
    }
    seen.add(setting);
    const parsed = entry.schema.safeParse(value);
    if (!parsed.success) {
      problems.push(`${setting} (${entry.meaning.label}): ${z.prettifyError(parsed.error).replace(/\s*\n\s*/g, ' ')}`);
      continue;
    }
    valid.push({ setting, value: parsed.data });
  }
  if (problems.length) throw new SettingInputError(`Not proposed. ${problems.join(' ')}`);

  const config = await readSettings(league.id);
  const view = currentView(config);
  const schedules = await scheduleNames(league.id);
  const hasGames = await hasFinalizedGames(league.id);

  const describe = ({ setting, value }: Payload['changes'][number]): Described => {
    const entry = byKey.get(setting)!;
    const before = settingValue(view, setting) ?? null;
    return {
      entry,
      risk: riskOf(entry, hasGames),
      setting,
      label: entry.meaning.label,
      before,
      after: value,
      beforeText: valueText(setting, before, schedules),
      afterText: valueText(setting, value, schedules),
    };
  };
  const all = valid.map(describe);
  const unchanged = all.filter((item) => isDeepStrictEqual(item.before, item.after));
  const changing = all.filter((item) => !unchanged.includes(item));
  const alreadySet = unchanged.map((item) => `${item.label} is already ${item.afterText}.`);
  if (changing.length === 0) {
    throw new SettingInputError(`Nothing would change. ${alreadySet.join(' ')}`);
  }

  const forAdminPage = changing.filter(
    (item) => item.risk === 'high' || UPLOADED.has(item.setting)
  );
  if (forAdminPage.length) {
    const others = changing.filter((item) => !forAdminPage.includes(item));
    return {
      status: 'owner_does_it_in_admin_pages' as const,
      pendingChange: null,
      why: forAdminPage.some((item) => item.risk === 'high')
        ? 'High-risk settings are changed by the owner on the admin page, not in the chat. Nothing has changed.'
        : 'Pictures are uploaded by the owner on the admin page. Nothing has changed.',
      settings: forAdminPage.map((item) => ({
        setting: item.setting,
        label: item.label,
        before: item.beforeText,
        after: item.afterText,
        risk: item.risk,
        expectedEffect: item.entry.meaning.affects,
      })),
      adminPage: adminPageLink(league, forAdminPage[0].entry.meaning.adminPage),
      steps: adminSteps(league, forAdminPage),
      ...(others.length && {
        otherSettings: `Not proposed either: ${others.map((item) => item.label).join(', ')}. Propose those on their own with propose_setting_change.`,
      }),
      ...(alreadySet.length && { alreadySet }),
      nextStep:
        'Give the owner these steps and what to expect. When they say it is done, call get_league_config to check the new value. Never say it changed until it has.',
    };
  }

  const payload: Payload = { changes: changing.map(({ setting, after }) => ({ setting, value: after })) };
  try {
    await checkSettingsRules(league.id, toPatch(config, payload.changes));
  } catch (error) {
    if (error instanceof SettingsError) {
      throw new SettingInputError(`Not proposed. ${[error.message, ...error.details].join(' ')}`);
    }
    throw error;
  }

  const risk = highest(changing.map((item) => item.risk));
  const summary = [
    `Change ${plural(changing.length, 'setting')} of ${league.name}:`,
    changing.map((item) => `${item.label} from ${item.beforeText} to ${item.afterText}`).join('; ') + '.',
    risk === 'medium' ? 'Medium risk: read what it affects before saying yes.' : 'Low risk.',
  ].join(' ');

  return {
    status: 'waiting_for_owner' as const,
    summary,
    changes: changing.map((item) => ({
      setting: item.setting,
      label: item.label,
      before: item.beforeText,
      after: item.afterText,
      affects: item.entry.meaning.affects,
      risk: item.risk,
      adminPage: adminPageLink(league, item.entry.meaning.adminPage),
    })),
    ...(alreadySet.length && { alreadySet }),
    ...(await storePendingChange(context, SETTINGS_KIND, payload, risk)),
  };
}

// ---------------------------------------------------------------- apply

registerChangeKind<Payload>(SETTINGS_KIND, {
  async currentValues({ league }, { changes }) {
    const view = currentView(await readSettings(league.id));
    return changes.map(({ setting }) => [setting, settingValue(view, setting) ?? null]);
  },

  async apply({ league, playerUid, clientName }, { changes }, changeId) {
    // Checked again: the rules may have stopped allowing it, e.g. a first game was finalized
    const hasGames = await hasFinalizedGames(league.id);
    for (const { setting, value } of changes) {
      const entry = byKey.get(setting);
      if (!entry || riskOf(entry, hasGames) === 'high' || UPLOADED.has(setting) || !entry.schema.safeParse(value).success) {
        throw new ChangeRefusedError(`${setting} can no longer be changed this way.`);
      }
    }
    const config = await readSettings(league.id);
    try {
      const saved = await updateLeagueSettings(league.id, toPatch(config, changes), {
        playerUid,
        source: 'assistant',
        clientName,
        changeId,
      });
      const schedules = await scheduleNames(league.id);
      const view = currentView(saved.config);
      return {
        changed: changes.map(({ setting }) => ({
          setting,
          label: byKey.get(setting)!.meaning.label,
          now: valueText(setting, settingValue(view, setting), schedules),
        })),
        nextStep: 'Tell the owner what changed. The change is in the league change log (list_recent_changes).',
      };
    } catch (error) {
      if (error instanceof SettingsError) throw new ChangeRefusedError([error.message, ...error.details].join(' '));
      throw error;
    }
  },
});
