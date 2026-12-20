/**
 * Default league_settings shape — plain ESM so server.mts can import it without
 * ts-node loading types/league-config.ts (avoids CJS/ESM and untranspiled .ts issues).
 * Keep in sync with DEFAULT_LEAGUE_CONFIG in types/league-config.ts.
 */
export const DEFAULT_LEAGUE_CONFIG = {
  leagueName: "",
  leagueImageUrl: null,
  timezone: "America/New_York",
  badgesEnabled: true,
  bonusPointsEnabled: false,
  gameDefaults: {
    allowChat: true,
    allowSelfCheckIn: true,
    defaultBlindScheduleId: null,
    defaultStartPoints: 0,
    defaultTDMessage: "",
  },
  pwa: {
    shortName: "",
    themeColor: "#06b6d4",
    backgroundColor: "#0f172a",
    logoUrl: "",
  },
  smsEnabled: false,
  weeklyCleanupEmail: false,
  resultEmails: false,
  resultEmailTestFor: null,
  homepageTiles: {
    recentGames: true,
    activeGames: true,
    monthlyRankings: true,
    statsPlus: false,
    players: true,
    venues: true,
    badges: true,
    installApp: true,
  },
  tvScreenSettings: {
    slideRotationSeconds: 15,
    featuredModules: {
      otherActiveGames: true,
      recentBadges: true,
    },
  },
};
