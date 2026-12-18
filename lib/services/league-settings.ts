import { isDeepStrictEqual } from 'node:util';
import { isBlindScheduleAvailable } from '@/lib/blind-schedules';
import { mergeLeagueConfig, parseLeagueConfig } from '@/lib/league-config';
import { prisma } from '@/lib/prisma';
import { validateScoringSystem } from '@/lib/scoring';
import { ChangeActor, ChangeEntry, recordChanges } from '@/lib/services/change-log';
import { DEFAULT_SCORING_SYSTEM, LeagueConfig, ScoringSystemConfig } from '@/types/league-config';
import { SETTINGS_CATALOG, settingValue } from '@/types/settings-catalog';

/**
 * Saving a league's own settings (LeagueConfig and the league name). The admin
 * pages and the league assistant both save through here, so both follow the
 * same rules and every change lands in the league change log.
 */

export const MAX_START_POINTS = 1000;

/** A change the rules refuse. The message can be shown to the person as it is. */
export class SettingsError extends Error {
  constructor(
    message: string,
    readonly details: string[] = []
  ) {
    super(message);
  }
}

/** What can be saved: any part of LeagueConfig. leagueName goes to its own column. */
export type SettingsPatch = Partial<LeagueConfig>;

/** The league's current settings, with the name from its own column. */
export async function readSettings(leagueId: number): Promise<LeagueConfig> {
  const league = await prisma.leagues.findUnique({
    where: { id: leagueId },
    select: { name: true, league_settings: true },
  });
  if (!league) throw new SettingsError('League not found');
  return { ...parseLeagueConfig(league.league_settings, leagueId), leagueName: league.name };
}

/**
 * Rules that apply wherever a setting is changed. They only look at the keys
 * being saved, so a save that doesn't touch a setting never fails because of it.
 */
export async function checkSettingsRules(leagueId: number, patch: SettingsPatch): Promise<void> {
  const { defaultBlindScheduleId, defaultStartPoints } = patch.gameDefaults ?? {};
  if (
    defaultStartPoints !== undefined &&
    !(Number.isInteger(defaultStartPoints) && defaultStartPoints >= 0 && defaultStartPoints <= MAX_START_POINTS)
  ) {
    throw new SettingsError(`Start points must be a whole number from 0 to ${MAX_START_POINTS}`);
  }
  if (
    defaultBlindScheduleId !== undefined &&
    defaultBlindScheduleId !== null &&
    !(await isBlindScheduleAvailable(defaultBlindScheduleId, leagueId))
  ) {
    throw new SettingsError('That blind schedule is not available to this league');
  }
  if (patch.leagueName !== undefined) {
    const taken = await prisma.leagues.findFirst({
      where: { name: patch.leagueName, NOT: { id: leagueId } },
      select: { id: true },
    });
    if (taken) throw new SettingsError('Another league on Open Bar League already has that name');
  }
  if (patch.scoringSystem !== undefined) {
    const errors = validateScoringSystem(patch.scoringSystem);
    if (errors.length > 0) throw new SettingsError('Validation failed', errors);
  }
}

/**
 * The values in effect: where nothing is stored, the default the app uses. This
 * is what players see, so changes are logged and compared in these terms.
 */
export function effectiveSettings(config: LeagueConfig): LeagueConfig {
  return {
    ...config,
    branding: { themeId: config.branding?.themeId ?? 'default' },
    scoringSystem: config.scoringSystem ?? DEFAULT_SCORING_SYSTEM,
  };
}

/** Every catalog setting whose value in effect differs between the two. */
export function diffSettings(before: LeagueConfig, after: LeagueConfig): ChangeEntry[] {
  const [from_, to_] = [effectiveSettings(before), effectiveSettings(after)];
  return SETTINGS_CATALOG.flatMap(({ key }) => {
    const from = settingValue(from_, key) ?? null;
    const to = settingValue(to_, key) ?? null;
    return isDeepStrictEqual(from, to) ? [] : [{ kind: 'setting', target: key, before: from, after: to }];
  });
}

/**
 * Checks the rules, saves `patch` over the current settings and logs every value
 * that changed, all at once. Keys not in `patch` keep their value.
 */
export async function updateLeagueSettings(
  leagueId: number,
  patch: SettingsPatch,
  actor: ChangeActor
): Promise<{ config: LeagueConfig; changeId: string; changes: ChangeEntry[] }> {
  await checkSettingsRules(leagueId, patch);

  // leagueName is saved to leagues.name, never to the league_settings JSON
  const { leagueName, ...settings } = patch;
  if (settings.scoringSystem) {
    settings.scoringSystem = {
      ...settings.scoringSystem,
      rules: [...settings.scoringSystem.rules].sort((a, b) => a.placement - b.placement),
    };
  }

  const { changeId, changes } = await prisma.$transaction(async (tx) => {
    const league = await tx.leagues.findUnique({
      where: { id: leagueId },
      select: { name: true, league_settings: true },
    });
    if (!league) throw new SettingsError('League not found');

    const before = parseLeagueConfig(league.league_settings, leagueId);
    const after = mergeLeagueConfig(before, settings);
    const changes = diffSettings(
      { ...before, leagueName: league.name },
      { ...after, leagueName: leagueName ?? league.name }
    );

    if (leagueName !== undefined) {
      await tx.leagues.update({ where: { id: leagueId }, data: { name: leagueName } });
    }
    await tx.leagues.update({
      where: { id: leagueId },
      data: { league_settings: JSON.stringify(after) },
    });
    return { changeId: await recordChanges(tx, leagueId, actor, changes), changes };
  });

  return { config: await readSettings(leagueId), changeId, changes };
}

/** The Scoring page's save: the whole points table at once. */
export function updateScoringSystem(leagueId: number, scoringSystem: ScoringSystemConfig, actor: ChangeActor) {
  return updateLeagueSettings(leagueId, { scoringSystem }, actor);
}
