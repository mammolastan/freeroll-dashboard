import { getLeagueConfig } from '@/lib/league-config';
import type { McpLeague } from '@/lib/mcp/config';
import { DEFAULT_SCORING_SYSTEM } from '@/types/league-config';

/**
 * What an assistant sees for a league. Every field is named here on purpose:
 * spreading the stored settings would leak retired keys that are still in the
 * saved JSON, and anything added to it later. Left out: enabledBadgeIds and the
 * deprecated TV timings (they do nothing), and all player data.
 */
export async function readLeagueSettings(league: McpLeague) {
  const config = await getLeagueConfig(league.id);
  const scoring = config.scoringSystem ?? DEFAULT_SCORING_SYSTEM;

  return {
    leagueName: league.name,
    timezone: config.timezone,
    leagueImageUrl: config.leagueImageUrl,
    themeId: config.branding?.themeId ?? 'default',
    badgesEnabled: config.badgesEnabled,
    bonusPointsEnabled: config.bonusPointsEnabled,
    smsEnabled: config.smsEnabled,
    scoring: {
      pointsByPlacement: scoring.rules.map(({ placement, points }) => ({ placement, points })),
      pointsForOtherPlacements: scoring.defaultPoints,
    },
    gameDefaults: {
      allowChat: config.gameDefaults.allowChat,
      allowSelfCheckIn: config.gameDefaults.allowSelfCheckIn,
      defaultBlindScheduleId: config.gameDefaults.defaultBlindScheduleId,
      defaultStartPoints: config.gameDefaults.defaultStartPoints,
      defaultTDMessage: config.gameDefaults.defaultTDMessage,
    },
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
    tvScreen: {
      slideRotationSeconds: config.tvScreenSettings.slideRotationSeconds,
      showOtherActiveGames: config.tvScreenSettings.featuredModules.otherActiveGames,
      showRecentBadges: config.tvScreenSettings.featuredModules.recentBadges,
    },
    installedApp: {
      shortName: config.pwa.shortName,
      themeColor: config.pwa.themeColor,
      backgroundColor: config.pwa.backgroundColor,
      logoUrl: config.pwa.logoUrl,
    },
  };
}
