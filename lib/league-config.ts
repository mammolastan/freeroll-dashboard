import { prisma } from '@/lib/prisma';
import { DEFAULT_LEAGUE_CONFIG, LeagueConfig } from '@/types/league-config';

/** The stored league_settings JSON, with defaults filled in. */
export function parseLeagueConfig(leagueSettings: string | null | undefined, leagueId: number): LeagueConfig {
  if (!leagueSettings) {
    return { ...DEFAULT_LEAGUE_CONFIG };
  }

  try {
    const stored = JSON.parse(leagueSettings) as Partial<LeagueConfig>;
    // Deep merge nested objects so partial stored values don't wipe defaults
    // Note: scoringSystem is not merged with defaults - if stored, use stored; otherwise undefined
    return {
      ...DEFAULT_LEAGUE_CONFIG,
      ...stored,
      gameDefaults: {
        ...DEFAULT_LEAGUE_CONFIG.gameDefaults,
        ...(stored.gameDefaults ?? {}),
      },
      pwa: {
        ...DEFAULT_LEAGUE_CONFIG.pwa,
        ...(stored.pwa ?? {}),
      },
      homepageTiles: {
        ...DEFAULT_LEAGUE_CONFIG.homepageTiles,
        ...(stored.homepageTiles ?? {}),
      },
      tvScreenSettings: {
        ...DEFAULT_LEAGUE_CONFIG.tvScreenSettings,
        ...(stored.tvScreenSettings ?? {}),
        featuredModules: {
          ...DEFAULT_LEAGUE_CONFIG.tvScreenSettings.featuredModules,
          ...(stored.tvScreenSettings?.featuredModules ?? {}),
        },
      },
      scoringSystem: stored.scoringSystem,
    };
  } catch {
    console.error(`[getLeagueConfig] Failed to parse league_settings for league ${leagueId}`);
    return { ...DEFAULT_LEAGUE_CONFIG };
  }
}

export async function getLeagueConfig(leagueId: number): Promise<LeagueConfig> {
  const league = await prisma.leagues.findUnique({
    where: { id: leagueId },
    select: { league_settings: true },
  });
  return parseLeagueConfig(league?.league_settings, leagueId);
}

/** `config` laid over `current`, nested objects key by key. Keys not in `config` keep their value. */
export function mergeLeagueConfig(current: LeagueConfig, config: Partial<LeagueConfig>): LeagueConfig {
  return {
    ...current,
    ...config,
    gameDefaults: {
      ...current.gameDefaults,
      ...(config.gameDefaults ?? {}),
    },
    pwa: {
      ...current.pwa,
      ...(config.pwa ?? {}),
    },
    homepageTiles: {
      ...current.homepageTiles,
      ...(config.homepageTiles ?? {}),
    },
    tvScreenSettings: {
      ...current.tvScreenSettings,
      ...(config.tvScreenSettings ?? {}),
      featuredModules: {
        ...current.tvScreenSettings.featuredModules,
        ...(config.tvScreenSettings?.featuredModules ?? {}),
      },
    },
    // scoringSystem: if explicitly passed use it, otherwise keep current
    scoringSystem: config.scoringSystem !== undefined ? config.scoringSystem : current.scoringSystem,
  };
}

/**
 * Saves without a change log entry. Use updateLeagueSettings in
 * lib/services/league-settings.ts for anything a person changes.
 */
export async function saveLeagueConfig(
  leagueId: number,
  config: Partial<LeagueConfig>
): Promise<void> {
  // Read current config, merge, write back — never clobber keys we didn't touch
  const current = await getLeagueConfig(leagueId);
  await prisma.leagues.update({
    where: { id: leagueId },
    data: { league_settings: JSON.stringify(mergeLeagueConfig(current, config)) },
  });
}
