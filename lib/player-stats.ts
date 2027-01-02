/**
 * Questions about one player's games, answered without a database: which games
 * match, and what they add up to. A player's assistant asks these in any
 * combination (lib/mcp/player-tools.ts), so nothing here knows a fixed question.
 */

export interface Person {
  uid: string;
  name: string;
}

export interface GameResult {
  gameId: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM, when the league recorded it */
  time: string | null;
  title: string | null;
  venue: string;
  director: string | null;
  seasons: { name: string; type: string }[];
  /** How many people played */
  players: number;
  placement: number | null;
  /** Everything the game gave: placement, game bonus and bonus triggers */
  points: number;
  placementPoints: number;
  gameBonusPoints: number;
  triggerPoints: number;
  bonusTriggers: { name: string; quantity: number; points: number }[];
  score: number | null;
  knockedOut: Person[];
  /** Null when nobody was recorded, as for the winner */
  knockedOutBy: Person | null;
  myRating: { stars: number | null; comment: string | null } | null;
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

/** The site counts the last eight players as the final table, whatever the size of the game. */
export const FINAL_TABLE = 8;

const dayOf = (date: string) => new Date(`${date}T00:00:00Z`);
const same = (a: string | null, b: string) => (a ?? '').trim().toLowerCase() === b.trim().toLowerCase();
const round = (value: number, digits = 2) => Number(value.toFixed(digits));
const average = (values: number[]) =>
  values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** Share of the other players who went out earlier: 100 for a win, 0 for last. */
const percentBeaten = (game: GameResult) =>
  game.placement !== null && game.players > 1
    ? round(((game.players - game.placement) / (game.players - 1)) * 100, 1)
    : null;

// ------------------------------------------------------------------ filters

export interface GameFilter {
  from?: string;
  to?: string;
  years?: number[];
  months?: number[];
  weekdays?: (typeof WEEKDAYS)[number][];
  venues?: string[];
  seasons?: string[];
  directors?: string[];
  titleContains?: string;
  minPlacement?: number;
  maxPlacement?: number;
  minPlayers?: number;
  maxPlayers?: number;
  minKnockouts?: number;
  maxKnockouts?: number;
  /** Only the most recent ones of everything that matched the rest */
  lastGames?: number;
}

/** The games that match every given filter, oldest first. */
export function filterGames(games: GameResult[], filter: GameFilter, withThem?: Set<string>): GameResult[] {
  const has = (list: string[] | undefined, value: string | null) => !list || list.some((item) => same(value, item));
  const within = (value: number | null, min?: number, max?: number) =>
    (min === undefined || (value !== null && value >= min)) && (max === undefined || (value !== null && value <= max));

  const matches = games.filter((game) => {
    const day = dayOf(game.date);
    return (
      (!filter.from || game.date >= filter.from) &&
      (!filter.to || game.date <= filter.to) &&
      (!filter.years || filter.years.includes(day.getUTCFullYear())) &&
      (!filter.months || filter.months.includes(day.getUTCMonth() + 1)) &&
      (!filter.weekdays || filter.weekdays.includes(WEEKDAYS[day.getUTCDay()])) &&
      has(filter.venues, game.venue) &&
      has(filter.directors, game.director) &&
      (!filter.seasons || game.seasons.some((season) => has(filter.seasons, season.name))) &&
      (!filter.titleContains || (game.title ?? '').toLowerCase().includes(filter.titleContains.trim().toLowerCase())) &&
      within(game.placement, filter.minPlacement, filter.maxPlacement) &&
      within(game.players, filter.minPlayers, filter.maxPlayers) &&
      within(game.knockedOut.length, filter.minKnockouts, filter.maxKnockouts) &&
      (!withThem || withThem.has(game.gameId))
    );
  });
  return filter.lastGames ? matches.slice(-filter.lastGames) : matches;
}

// ------------------------------------------------------------------ numbers

/** What a set of games adds up to. */
export function summarize(games: GameResult[]) {
  const places = games.flatMap((game) => game.placement ?? []);
  const sorted = [...places].sort((a, b) => a - b);
  const counts = new Map<number, number>();
  for (const place of sorted) counts.set(place, (counts.get(place) ?? 0) + 1);
  const mostTimes = Math.max(0, ...counts.values());
  const upTo = (place: number) => places.filter((p) => p <= place).length;
  const share = (count: number) => (games.length ? round((count / games.length) * 100, 1) : null);
  const middle = sorted.length / 2;
  const knockouts = sum(games.map((game) => game.knockedOut.length));

  return {
    games: games.length,
    wins: upTo(1),
    winPercent: share(upTo(1)),
    top3: upTo(3),
    top3Percent: share(upTo(3)),
    finalTables: upTo(FINAL_TABLE),
    finalTablePercent: share(upTo(FINAL_TABLE)),
    averagePlacement: average(places),
    medianPlacement: sorted.length ? (sorted[Math.floor(middle)] + sorted[Math.ceil(middle) - 1]) / 2 : null,
    bestPlacement: sorted[0] ?? null,
    worstPlacement: sorted[sorted.length - 1] ?? null,
    /** More than one when tied */
    mostCommonPlacements: [...counts].filter(([, times]) => times === mostTimes).map(([place]) => place),
    timesAtMostCommonPlacement: mostTimes,
    averagePlayers: average(games.map((game) => game.players)),
    averagePercentBeaten: average(games.flatMap((game) => percentBeaten(game) ?? [])),
    averageScore: average(games.flatMap((game) => game.score ?? [])),
    points: sum(games.map((game) => game.points)),
    pointsPerGame: average(games.map((game) => game.points)),
    placementPoints: sum(games.map((game) => game.placementPoints)),
    bonusPoints: sum(games.map((game) => game.gameBonusPoints + game.triggerPoints)),
    mostPointsInAGame: games.length ? games.reduce((most, game) => Math.max(most, game.points), -Infinity) : null,
    knockouts,
    knockoutsPerGame: games.length ? round(knockouts / games.length) : null,
    mostKnockoutsInAGame: games.reduce((most, game) => Math.max(most, game.knockedOut.length), 0),
    firstGame: games[0]?.date ?? null,
    lastGame: games[games.length - 1]?.date ?? null,
  };
}

export type Summary = ReturnType<typeof summarize>;
/** The numbers groups can be sorted by. */
export const SORTABLE = [
  'games', 'wins', 'winPercent', 'top3', 'top3Percent', 'finalTables', 'finalTablePercent',
  'averagePlacement', 'medianPlacement', 'bestPlacement', 'worstPlacement', 'averagePlayers',
  'averagePercentBeaten', 'averageScore', 'points', 'pointsPerGame', 'bonusPoints',
  'mostPointsInAGame', 'knockouts', 'knockoutsPerGame', 'mostKnockoutsInAGame', 'firstGame', 'lastGame',
] as const satisfies readonly (keyof Summary)[];

/** The longest and current runs of games in a row, over games given oldest first. */
export function streaks(games: GameResult[]) {
  const run = (counts: (game: GameResult) => boolean) => {
    let current: GameResult[] = [];
    let longest: GameResult[] = [];
    for (const game of games) {
      current = counts(game) ? [...current, game] : [];
      if (current.length > longest.length) longest = current;
    }
    return {
      longest: longest.length,
      ...(longest.length > 0 && { from: longest[0].date, to: longest[longest.length - 1].date }),
      current: current.length,
    };
  };
  const placed = (place: number) => (game: GameResult) => game.placement !== null && game.placement <= place;
  return {
    wins: run(placed(1)),
    top3: run(placed(3)),
    finalTables: run(placed(FINAL_TABLE)),
    withoutFinalTable: run((game) => !placed(FINAL_TABLE)(game)),
    withKnockout: run((game) => game.knockedOut.length > 0),
  };
}

// ------------------------------------------------------------------- groups

const band = (size: number, value: number) => {
  const start = Math.floor((value - 1) / size) * size + 1;
  return `${start}-${start + size - 1}`;
};

/** Ways to split games. A game can fall in several seasons (its month and its quarter), so in several groups. */
const GROUPS = {
  venue: (game: GameResult) => [game.venue],
  season: (game: GameResult) => game.seasons.map((season) => `${season.name} (${season.type})`),
  year: (game: GameResult) => [game.date.slice(0, 4)],
  month: (game: GameResult) => [game.date.slice(0, 7)],
  month_of_year: (game: GameResult) => [MONTHS[dayOf(game.date).getUTCMonth()]],
  weekday: (game: GameResult) => [WEEKDAYS[dayOf(game.date).getUTCDay()]],
  start_time: (game: GameResult) => [game.time ?? 'not recorded'],
  director: (game: GameResult) => [game.director ?? 'not recorded'],
  title: (game: GameResult) => [game.title ?? 'no title'],
  placement: (game: GameResult) => [game.placement ?? 'not recorded'],
  field_size: (game: GameResult) => [`${band(10, game.players)} players`],
  knockouts_in_game: (game: GameResult) => [game.knockedOut.length],
  knocked_out_by: (game: GameResult) => [game.knockedOutBy?.name ?? 'nobody recorded'],
} satisfies Record<string, (game: GameResult) => (string | number)[]>;

export type GroupBy = keyof typeof GROUPS;
export const GROUP_NAMES = Object.keys(GROUPS) as [GroupBy, ...GroupBy[]];

/** Splits games by one or more things at once and adds up each part. */
export function groupGames(games: GameResult[], by: GroupBy[]) {
  const groups = new Map<string, { key: (string | number)[]; games: GameResult[] }>();
  for (const game of games) {
    let keys: (string | number)[][] = [[]];
    for (const name of by) keys = keys.flatMap((key) => GROUPS[name](game).map((value) => [...key, value]));
    for (const key of keys) {
      const id = JSON.stringify(key);
      const group = groups.get(id) ?? { key, games: [] };
      group.games.push(game);
      groups.set(id, group);
    }
  }
  return [...groups.values()].map((group) => ({
    group: Object.fromEntries(by.map((name, i) => [name, group.key[i]])),
    ...summarize(group.games),
  }));
}

/** Sorts by one field. Missing values always come last; ties keep their order. */
export function sortBy<T>(items: T[], value: (item: T) => string | number | null, order: 'asc' | 'desc'): T[] {
  const direction = order === 'asc' ? 1 : -1;
  return [...items].sort((x, y) => {
    const [a, b] = [value(x), value(y)];
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return (a < b ? -1 : 1) * direction;
  });
}

// ---------------------------------------------------------------- one a line

/** The columns of a list of games. Rows are arrays in this order, so long lists stay small. */
export const GAME_COLUMNS = {
  gameId: (game: GameResult) => game.gameId,
  date: (game: GameResult) => game.date,
  weekday: (game: GameResult) => WEEKDAYS[dayOf(game.date).getUTCDay()],
  time: (game: GameResult) => game.time,
  venue: (game: GameResult) => game.venue,
  title: (game: GameResult) => game.title,
  placement: (game: GameResult) => game.placement,
  players: (game: GameResult) => game.players,
  percentBeaten,
  points: (game: GameResult) => game.points,
  bonusPoints: (game: GameResult) => game.gameBonusPoints + game.triggerPoints,
  score: (game: GameResult) => (game.score === null ? null : round(game.score)),
  knockouts: (game: GameResult) => game.knockedOut.length,
  knockedOut: (game: GameResult) => game.knockedOut.map((person) => person.name).join(', ') || null,
  knockedOutBy: (game: GameResult) => game.knockedOutBy?.name ?? null,
  director: (game: GameResult) => game.director,
} satisfies Record<string, (game: GameResult) => string | number | null>;
export type GameColumn = keyof typeof GAME_COLUMNS;
export const COLUMN_NAMES = Object.keys(GAME_COLUMNS) as [GameColumn, ...GameColumn[]];
