/**
 * Every column that points at a player: the one list player merges work from.
 * A column that is missing here would keep pointing at a player who is gone, so
 * tests/mcp/player-merge.test.mts fails when prisma/schema.prisma gains a column
 * that looks like a player and is on neither list.
 */

export interface PlayerLink {
  table: string;
  column: string;
  /** Which of the player's two ids the column holds: players_v2.id or players_v2.uid. */
  holds: 'id' | 'uid';
  /**
   * What a merge does with the duplicate's rows:
   *   move     point them at the kept player (minus the clashes, which are dropped)
   *   drop     delete them
   *   block    refuse the merge while there are any
   *   history  leave them: shown by name through mcp_player_merges
   */
  on: 'move' | 'drop' | 'block' | 'history';
  /**
   * The player's record in the league. If such a row was deleted or given to
   * someone else after the merge, undoing would not bring back what was, so it
   * is refused. Other rows can disappear on their own (a withdrawn review, an
   * expired device); an undo then restores the rest.
   */
  record?: true;
  /** Changes by itself all the time: doesn't make a proposed merge out of date. */
  background?: true;
}

export const PLAYER_LINKS: PlayerLink[] = [
  // Results
  { table: 'appearances', column: 'player_id', holds: 'id', on: 'move', record: true },
  { table: 'knockouts', column: 'hitman', holds: 'id', on: 'move', record: true },
  { table: 'knockouts', column: 'victim', holds: 'id', on: 'move', record: true },
  { table: 'game_trigger_awards', column: 'player_uid', holds: 'uid', on: 'move', record: true },
  { table: 'bonus_points', column: 'player_uid', holds: 'uid', on: 'move', record: true },
  { table: 'player_badges', column: 'player_uid', holds: 'uid', on: 'move', record: true },
  // Which badges were automatic. Not part of the record: the checks keep it up to date
  { table: 'badge_auto_awards', column: 'player_uid', holds: 'uid', on: 'move', background: true },
  // Reviews
  { table: 'player_reviews', column: 'reviewed_uid', holds: 'uid', on: 'move' },
  { table: 'player_reviews', column: 'reviewer_uid', holds: 'uid', on: 'move' },
  // Their own answers about a night; the status of its email changes by itself
  { table: 'feedback_game', column: 'player_uid', holds: 'uid', on: 'move', background: true },
  // Tournaments
  { table: 'tournament_draft_players', column: 'player_uid', holds: 'uid', on: 'move', record: true },
  { table: 'tournament_draft_players', column: 'hitman_uid', holds: 'uid', on: 'move' },
  { table: 'tournament_draft_players', column: 'hitman_claim_uid', holds: 'uid', on: 'move' },
  { table: 'tournament_draft_players', column: 'ko_report_hitman_uid', holds: 'uid', on: 'move' },
  { table: 'tournament_draft_players', column: 'ko_reporter_uid', holds: 'uid', on: 'move' },
  { table: 'tournament_drafts', column: 'tournament_director_uid', holds: 'uid', on: 'move' },
  { table: 'tournament_drafts', column: 'created_by', holds: 'uid', on: 'move' },
  { table: 'tournament_feed_items', column: 'author_uid', holds: 'uid', on: 'move' },
  { table: 'feed_item_reactions', column: 'user_uid', holds: 'uid', on: 'move', background: true },
  { table: 'tournament_draft_action_log', column: 'actor_uid', holds: 'uid', on: 'move' },
  { table: 'tournament_draft_action_log', column: 'undone_by', holds: 'uid', on: 'move' },
  // Who set something up
  { table: 'draft_trigger_assignments', column: 'assigned_by', holds: 'uid', on: 'move' },
  { table: 'bonus_points', column: 'awarded_by', holds: 'uid', on: 'move' },
  { table: 'blind_schedules', column: 'created_by', holds: 'uid', on: 'move' },
  { table: 'league_roles', column: 'assigned_by', holds: 'uid', on: 'move' },
  // The account
  { table: 'push_subscriptions', column: 'player_uid', holds: 'uid', on: 'move', background: true },
  { table: 'app_error_logs', column: 'player_uid', holds: 'uid', on: 'move', background: true },
  // Never moved: a reset link sent to the duplicate's address would otherwise
  // set the password of the kept player
  { table: 'password_resets', column: 'player_uid', holds: 'uid', on: 'drop', background: true },
  { table: 'league_roles', column: 'player_uid', holds: 'uid', on: 'block' },
  // A connection that still works blocks the merge; ended ones are only history
  { table: 'mcp_connections', column: 'player_uid', holds: 'uid', on: 'move', background: true },
  // Who made a change stays as it was written
  { table: 'mcp_change_log', column: 'player_uid', holds: 'uid', on: 'history' },
  { table: 'mcp_cleanup_dismissals', column: 'dismissed_by', holds: 'uid', on: 'history' },
  { table: 'mcp_player_merges', column: 'kept_uid', holds: 'uid', on: 'history' },
  { table: 'mcp_player_merges', column: 'merged_uid', holds: 'uid', on: 'history' },
];

/** JSON texts that hold uids the site still acts on: undoing a step of a reopened tournament. */
export const PLAYER_JSON = { table: 'tournament_draft_action_log', columns: ['payload', 'reverse_payload'] } as const;

/** Columns that look like a player but aren't a link, and why. */
export const NOT_PLAYER_LINKS: Record<string, string> = {
  'players_v2.uid': 'the player itself',
  'games.uid': 'id of the game',
  'games.director': 'name as text, kept as history',
  'game_periods.assigned_by': 'a word (auto, integration, admin, assistant), never a player',
  'tournament_drafts.director_name': 'name as text, kept as history',
  'tournament_drafts.game_uid': 'id of the game',
  'tournament_draft_action_log.game_uid': 'id of the game',
  'tournament_draft_players.player_name': 'name as text, kept as history',
  'tournament_draft_players.player_nickname': 'name as text, kept as history',
  'tournament_draft_players.is_new_player': 'yes or no',
  'tournament_draft_players.hitman_name': 'name as text, kept as history',
  'tournament_draft_players.hitman_claim_name': 'name as text, kept as history',
  'tournament_draft_players.hitman_claim_status': 'a status',
  'tournament_draft_players.hitman_claimed_at': 'a time',
  'tournament_draft_players.hitman_claim_reviewed_at': 'a time',
  'tournament_draft_players.hitman_claim_reviewed_by': 'name as text, kept as history',
  'tournament_draft_players.ko_report_reviewed_at': 'a time',
  'tournament_draft_players.ko_report_reviewed_by': 'name as text, kept as history',
  'tournament_draft_players.added_by': 'a word (admin, self_checkin, kiosk)',
  'tournament_feed_items.author_name': 'name as text, kept as history',
  'tournament_feed_items.eliminated_player_name': 'name as text, kept as history',
  'tournament_feed_items.hitman_name': 'name as text, kept as history',
  'draft_trigger_assignments.draft_player_id': 'a row of tournament_draft_players',
  'mcp_cleanup_emails.player_uid': 'which owner got a weekly email; an owner is never merged away',
  'appearances.player_score': 'a score',
  'app_error_logs.user_agent': 'the browser',
  'TournamentAuditLog.actor_id': 'a row of tournament_draft_players, kept as history',
  'TournamentAuditLog.actor_name': 'name as text, kept as history',
  'TournamentAuditLog.target_player_id': 'a row of tournament_draft_players, kept as history',
  'TournamentAuditLog.target_player_name': 'name as text, kept as history',
};

/**
 * Per table: the column that identifies a row (for appearances, of one player),
 * and every date-and-time column. A merge writes those back unchanged, because
 * the database would otherwise set some of them to now.
 */
export const LINK_TABLES: Record<string, { key: string; times: string[] }> = {
  appearances: { key: 'game_id', times: ['created', 'modified'] },
  knockouts: { key: 'id', times: ['time_ko', 'time_created', 'modified'] },
  game_trigger_awards: { key: 'id', times: ['awarded_at'] },
  bonus_points: { key: 'id', times: ['awarded_at'] },
  player_badges: { key: 'id', times: ['earned_at', 'expiration', 'CreatedAt'] },
  badge_auto_awards: { key: 'id', times: ['created_at'] },
  player_reviews: { key: 'id', times: ['created_at', 'updated_at'] },
  feedback_game: {
    key: 'id',
    times: ['email_due_at', 'email_claimed_at', 'answer_until', 'answered_at', 'changed_at', 'created_at'],
  },
  tournament_draft_players: {
    key: 'id',
    times: [
      'knockedout_at',
      'created_at',
      'updated_at',
      'checked_in_at',
      'hitman_claimed_at',
      'hitman_claim_reviewed_at',
      'ko_reported_at',
      'ko_report_reviewed_at',
    ],
  },
  tournament_drafts: { key: 'id', times: ['created_at', 'updated_at', 'timer_last_updated'] },
  tournament_feed_items: { key: 'id', times: ['created_at'] },
  feed_item_reactions: { key: 'id', times: ['created_at', 'updated_at'] },
  tournament_draft_action_log: { key: 'id', times: ['performed_at', 'undone_at'] },
  draft_trigger_assignments: { key: 'id', times: ['assigned_at'] },
  blind_schedules: { key: 'id', times: ['created_at', 'updated_at'] },
  league_roles: { key: 'id', times: ['created', 'modified'] },
  push_subscriptions: { key: 'id', times: ['created_at'] },
  app_error_logs: { key: 'id', times: ['resolved_at', 'created_at'] },
  password_resets: { key: 'id', times: ['expires_at', 'used_at', 'created_at'] },
  mcp_connections: {
    key: 'id',
    times: ['code_expires_at', 'code_used_at', 'last_used_at', 'revoked_at', 'created_at'],
  },
  players_v2: { key: 'id', times: ['email_verified_at', 'last_login_at', 'created', 'modified', 'sms_opted_in_at'] },
};
