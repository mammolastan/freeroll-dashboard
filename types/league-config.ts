export interface ScoringRule {
  placement: number;  // 1-indexed (1 = winner)
  points: number;     // non-negative integer
}

export interface ScoringSystemConfig {
  rules: ScoringRule[];       // ordered ascending by placement
  defaultPoints: number;      // points for any placement beyond the last defined rule
}

export const DEFAULT_SCORING_SYSTEM: ScoringSystemConfig = {
  rules: [
    { placement: 1, points: 10 },
    { placement: 2, points: 7 },
    { placement: 3, points: 6 },
    { placement: 4, points: 5 },
    { placement: 5, points: 4 },
    { placement: 6, points: 3 },
    { placement: 7, points: 2 },
    { placement: 8, points: 1 },
  ],
  defaultPoints: 0,
};

/** Time zones a league can choose on the Identity page. */
export const LEAGUE_TIMEZONES = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Phoenix',
  'America/Anchorage',
  'Pacific/Honolulu',
] as const;

export interface PWAConfig {
  shortName: string;        // Falls back to league.name if empty
  themeColor: string;       // Default: OpenBarLeague cyan
  backgroundColor: string;
  logoUrl: string;          // Falls back to /icons/default-icon-512.png if empty
}

export interface HomepageTilesConfig {
  recentGames: boolean;
  activeGames: boolean;
  // Note: seasonRankings and quarterlyRankings were removed.
  // Point-based rankings now appear automatically based on active competition periods.
  monthlyRankings: boolean;
  statsPlus: boolean;
  players: boolean;
  venues: boolean;
  badges: boolean;
  installApp: boolean;
}

export interface FeaturedModulesConfig {
  otherActiveGames: boolean;
  recentBadges: boolean;
}

export interface TVScreenSettings {
  slideRotationSeconds: number;
  featuredModules: FeaturedModulesConfig;
}

// Game-level overrides for featured modules (stored in tournament_drafts.featured_settings)
// null = use league default, true/false = explicit override
export interface GameFeaturedSettings {
  otherActiveGames?: boolean | null;
  recentBadges?: boolean | null;
}

/** Every key needs an entry in types/settings-catalog.ts: the build checks it. */
export interface LeagueConfig {
  // Identity
  leagueName: string;
  leagueImageUrl: string | null;
  timezone: string;

  // PWA
  pwa: PWAConfig;

  // Branding
  branding?: {
    themeId: string;
  };

  // Badges
  badgesEnabled: boolean;

  // Scoring
  bonusPointsEnabled: boolean;
  scoringSystem?: ScoringSystemConfig;

  // Per-game defaults (seeded into tournament_drafts on creation)
  gameDefaults: {
    allowChat: boolean;
    allowSelfCheckIn: boolean;
    defaultBlindScheduleId: number | null; // blind_schedules.id; null = not chosen, use Standard
    defaultStartPoints: number; // Points every player gets for playing (tournament_drafts.start_points)
    defaultTDMessage: string; // Markdown - shown on TV screen when no TD messages exist
  };

  // SMS
  smsEnabled: boolean;

  // Weekly email to the owners about what needs cleaning up (lib/services/cleanup-digest.ts)
  weeklyCleanupEmail: boolean;

  // Email to every player when results are posted, with stars to rate the night (lib/services/result-emails.ts)
  resultEmails: boolean;
  // Trial while resultEmails is off: the owner (players_v2.uid) who gets one test email per game
  resultEmailTestFor: string | null;

  // Homepage & Navigation
  homepageTiles: HomepageTilesConfig;

  // TV Screen
  tvScreenSettings: TVScreenSettings;
}

/**
 * IMPORTANT: Keep in sync with types/league-config-defaults.mjs
 * That file is a plain ESM copy used by server.mts (Socket.IO server)
 * which cannot import TypeScript files directly.
 */
export const DEFAULT_LEAGUE_CONFIG: LeagueConfig = {
  leagueName: '',
  leagueImageUrl: null,
  timezone: 'America/New_York',
  pwa: {
    shortName: '',
    themeColor: '#06b6d4',
    backgroundColor: '#0f172a',
    logoUrl: '',
  },
  branding: {
    themeId: 'default',
  },
  badgesEnabled: true,
  bonusPointsEnabled: false,
  gameDefaults: {
    allowChat: true,
    allowSelfCheckIn: true,
    defaultBlindScheduleId: null,
    defaultStartPoints: 0,
    defaultTDMessage: '',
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
