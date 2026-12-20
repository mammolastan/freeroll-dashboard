import { isDeepStrictEqual } from 'node:util';
import { getLeagueConfig } from '@/lib/league-config';
import type { McpLeague } from '@/lib/mcp/config';
import { DEFAULT_SCORING_SYSTEM } from '@/types/league-config';
import { settingValue, WORKING_SETTINGS } from '@/types/settings-catalog';

/**
 * What an assistant sees for a league. Every field is named here on purpose:
 * spreading the stored settings would leak retired keys that are still in the
 * saved JSON, and anything added to it later. Player data is left out too.
 *
 * Nested like LeagueConfig, so each value sits at its key in the settings catalog.
 */
export async function readLeagueSettings(league: McpLeague) {
  const config = await getLeagueConfig(league.id);
  const scoring = config.scoringSystem ?? DEFAULT_SCORING_SYSTEM;

  const settings = {
    leagueName: league.name,
    timezone: config.timezone,
    leagueImageUrl: config.leagueImageUrl,
    pwa: {
      shortName: config.pwa.shortName,
      themeColor: config.pwa.themeColor,
      backgroundColor: config.pwa.backgroundColor,
      logoUrl: config.pwa.logoUrl,
    },
    branding: {
      themeId: config.branding?.themeId ?? 'default',
    },
    badgesEnabled: config.badgesEnabled,
    bonusPointsEnabled: config.bonusPointsEnabled,
    scoringSystem: {
      rules: scoring.rules.map(({ placement, points }) => ({ placement, points })),
      defaultPoints: scoring.defaultPoints,
    },
    gameDefaults: {
      allowChat: config.gameDefaults.allowChat,
      allowSelfCheckIn: config.gameDefaults.allowSelfCheckIn,
      defaultBlindScheduleId: config.gameDefaults.defaultBlindScheduleId,
      defaultStartPoints: config.gameDefaults.defaultStartPoints,
      defaultTDMessage: config.gameDefaults.defaultTDMessage,
    },
    smsEnabled: config.smsEnabled,
    weeklyCleanupEmail: config.weeklyCleanupEmail,
    resultEmails: config.resultEmails,
    homepageTiles: {
      recentGames: config.homepageTiles.recentGames,
      activeGames: config.homepageTiles.activeGames,
      monthlyRankings: config.homepageTiles.monthlyRankings,
      statsPlus: config.homepageTiles.statsPlus,
      players: config.homepageTiles.players,
      venues: config.homepageTiles.venues,
      badges: config.homepageTiles.badges,
      installApp: config.homepageTiles.installApp,
    },
    tvScreenSettings: {
      slideRotationSeconds: config.tvScreenSettings.slideRotationSeconds,
      featuredModules: {
        otherActiveGames: config.tvScreenSettings.featuredModules.otherActiveGames,
        recentBadges: config.tvScreenSettings.featuredModules.recentBadges,
      },
    },
  };

  // Compared by value: the admin pages save every setting at once, so a key being
  // present in the database doesn't mean the league chose it.
  const isDefault = ({ key, default: standard }: (typeof WORKING_SETTINGS)[number]) =>
    isDeepStrictEqual(settingValue(settings, key), standard);

  return {
    ...settings,
    valueSources: {
      explanation:
        'Keys under "default" have the standard value for new leagues. Keys under "setByLeague" have a different value, so the league chose it.',
      default: WORKING_SETTINGS.filter(isDefault).map(({ key }) => key),
      setByLeague: WORKING_SETTINGS.filter((entry) => !isDefault(entry)).map(({ key }) => key),
    },
  };
}
