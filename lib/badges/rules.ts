/**
 * When a player earns each automatic badge. Pure: results in, achievements out.
 * Nothing here reads or writes the database (see load.ts) or decides what to
 * award (see plan.ts).
 *
 * A rule returns every time it was met, oldest first, so a caller can ask both
 * "did this player ever earn it?" and "when, since a given day?".
 *
 * Days are 'YYYY-MM-DD' text throughout. Date objects would shift a game to the
 * day before, or the quarter before, in some time zones.
 */

export const BADGE = {
  winner: '6e06f659-5e90-11f0-a3ab-5254008c1d2e',
  winner10: '1e579876-68f2-11f0-8f17-5254008c1d2e',
  winner30: '453340fb-68f2-11f0-8f17-5254008c1d2e',
  mayor: '205e5fc9-5c51-11f0-a3ab-5254008c1d2e',
  birthday: '12e0fd62-f1b5-11f1-990a-63e96b5a8485',
  homer: '80b83a2f-5b7a-11f0-a3ab-5254008c1d2e',
  phoenix: '1cdacf17-59c1-11f0-a3ab-5254008c1d2e',
  bridesmaid: '6f8052ec-59cb-11f0-a3ab-5254008c1d2e',
  bubbleBoy: 'ecaf1d27-5a04-11f0-a3ab-5254008c1d2e',
  regular: '4cf7188a-58f1-11f0-a3ab-5254008c1d2e',
  streaker: 'd2180855-5e78-11f0-a3ab-5254008c1d2e',
  tripleCrown: '08dbf591-5e8a-11f0-a3ab-5254008c1d2e',
  hatTrick: 'd1319019-f178-11f0-aea6-c465ad350062',
} as const;

const FINAL_TABLE = 8;
const BUBBLE = 9;
const HOMER_GAMES = 10;

/** One player's result in one game. */
export interface Result {
  gameId: number;
  day: string;
  /** Start time 'HH:MM:SS', if it was entered. */
  time: string | null;
  venueId: number;
  venue: string;
  placement: number;
  /** How many played in the game. */
  players: number;
}

export interface Achievement {
  day: string;
  description: string;
}

/**
 * The order the games were played in. Many players play twice a day, so the day
 * alone is not enough. If a start time is missing on a day, the order the games
 * were entered decides for that whole day: half a set of times can't be sorted.
 */
export function inPlayingOrder(results: Result[]): Result[] {
  const untimed = new Set(results.filter((r) => !r.time).map((r) => r.day));
  return [...results].sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      (untimed.has(a.day) ? 0 : a.time!.localeCompare(b.time!)) ||
      a.gameId - b.gameId
  );
}

export const quarterOf = (day: string) => `Q${Math.ceil(Number(day.slice(5, 7)) / 3)} ${day.slice(0, 4)}`;

const isWin = (r: Result) => r.placement === 1;
const isFinalTable = (r: Result) => r.placement <= FINAL_TABLE;

/** Every game that makes it `length` or more in a row. */
function streaks(results: Result[], counts: (r: Result) => boolean, length: number): Result[][] {
  let run: Result[] = [];
  const found: Result[][] = [];
  for (const result of results) {
    run = counts(result) ? [...run, result] : [];
    if (run.length >= length) found.push(run.slice(-length));
  }
  return found;
}

const last = <T>(list: T[]): T => list[list.length - 1];

/** The game that makes it `count` in one calendar quarter, for each such quarter. */
function inOneQuarter(results: Result[], counts: (r: Result) => boolean, count: number): Result[] {
  const perQuarter = new Map<string, number>();
  return results.filter((result) => {
    if (!counts(result)) return false;
    const quarter = quarterOf(result.day);
    const n = (perQuarter.get(quarter) ?? 0) + 1;
    perQuarter.set(quarter, n);
    return n === count;
  });
}

function rowOrQuarter(placement: number, row: number, quarter: number, words: string) {
  return (results: Result[]): Achievement[] => {
    const hit = (r: Result) => r.placement === placement;
    return [
      ...streaks(results, hit, row).map((s) => ({ day: last(s).day, description: `${words} ${row} times in a row` })),
      ...inOneQuarter(results, hit, quarter).map((r) => ({
        day: r.day,
        description: `${words} ${quarter} times in ${quarterOf(r.day)}`,
      })),
    ].sort((a, b) => a.day.localeCompare(b.day));
  };
}

const wins = (count: number) => (results: Result[]): Achievement[] => {
  const nth = results.filter(isWin)[count - 1];
  return nth ? [{ day: nth.day, description: `${count}+ tournaments won` }] : [];
};

/** Took a win straight after a bottom-3 finish in a game of more than 16. */
function phoenix(results: Result[]): Achievement[] {
  return results.flatMap((win, i) => {
    const before = results[i - 1];
    if (!isWin(win) || !before || before.players <= 16 || before.placement < before.players - 2) return [];
    return [{
      day: win.day,
      description: `Rose from ${before.placement}/${before.players} at ${before.venue} to win at ${win.venue}`,
    }];
  });
}

/** 3 wins in a row at one venue. Games at other venues in between don't matter. */
function regular(results: Result[]): Achievement[] {
  const perVenue = new Map<number, Result[]>();
  for (const r of results) perVenue.set(r.venueId, [...(perVenue.get(r.venueId) ?? []), r]);
  return [...perVenue.values()]
    .flatMap((games) => streaks(games, isWin, 3))
    .map((s) => ({ day: last(s).day, description: `Won 3 consecutive games at ${last(s).venue}` }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

/** The win at a third venue within one calendar quarter. */
function tripleCrown(results: Result[]): Achievement[] {
  const perQuarter = new Map<string, Set<number>>();
  return results.filter(isWin).flatMap((win) => {
    const quarter = quarterOf(win.day);
    const venues = perQuarter.get(quarter) ?? new Set<number>();
    perQuarter.set(quarter, venues);
    if (venues.has(win.venueId)) return [];
    venues.add(win.venueId);
    return venues.size === 3 ? [{ day: win.day, description: `Won at 3 different venues in ${quarter}` }] : [];
  });
}

function hatTrick(results: Result[]): Achievement[] {
  return streaks(results, isWin, 3).map((s) => ({
    day: last(s).day,
    description: `3 consecutive game wins: ${s.map((r) => r.venue).join(' → ')} (${s[0].day} to ${last(s).day})`,
  }));
}

const homerStreaks = (results: Result[]) => streaks(results, (r) => !isFinalTable(r), HOMER_GAMES);

/** Only while it lasts: nothing once the player reached a final table again. */
function homer(results: Result[]): Achievement[] {
  const lastFinalTable = results.map(isFinalTable).lastIndexOf(true);
  return homerStreaks(results.slice(lastFinalTable + 1)).map((s) => ({
    day: last(s).day,
    description: `Played ${HOMER_GAMES} games in a row without reaching final table`,
  }));
}

/** The final table that ends a Homer badge earned on `earnedOn`, also one given by hand. */
export function homerEndedBy(results: Result[], earnedOn: string): Result | undefined {
  // A final table on the day itself only counts after the game that earned the badge
  const earnedIn = homerStreaks(results).map(last).find((r) => r.day === earnedOn);
  const from = earnedIn ? results.indexOf(earnedIn) : -1;
  return results.find((r, i) => isFinalTable(r) && (r.day > earnedOn || (earnedIn && r.day === earnedOn && i > from)));
}

/** Badges earned by results alone. Give them results from inPlayingOrder. */
export const RESULT_RULES: { badgeId: string; earned: (results: Result[]) => Achievement[] }[] = [
  { badgeId: BADGE.winner, earned: wins(1) },
  { badgeId: BADGE.winner10, earned: wins(10) },
  { badgeId: BADGE.winner30, earned: wins(30) },
  { badgeId: BADGE.homer, earned: homer },
  { badgeId: BADGE.phoenix, earned: phoenix },
  { badgeId: BADGE.bridesmaid, earned: rowOrQuarter(2, 3, 5, 'Placed 2nd') },
  { badgeId: BADGE.bubbleBoy, earned: rowOrQuarter(BUBBLE, 3, 10, 'Bubble') },
  { badgeId: BADGE.regular, earned: regular },
  {
    badgeId: BADGE.streaker,
    earned: (results) =>
      streaks(results, isFinalTable, 10).map((s) => ({
        day: last(s).day,
        description: 'Reached final table 10 times in a row',
      })),
  },
  { badgeId: BADGE.tripleCrown, earned: tripleCrown },
  { badgeId: BADGE.hatTrick, earned: hatTrick },
];

// ---------------------------------------------------------------- days

export const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const monthName = (day: string) => MONTHS[Number(day.slice(5, 7)) - 1];
export const firstOfMonth = (day: string) => `${day.slice(0, 7)}-01`;
export const lastOfMonth = (day: string) => addDays(firstOfMonth(addDays(firstOfMonth(day), 31)), -1);

// ---------------------------------------------------------------- Mayor

/** One player's total at one venue in one month, bonus and trigger points included. */
export interface VenueScore {
  playerUid: string;
  venueId: number;
  venue: string;
  points: number;
  averageScore: number;
}

export interface Mayor extends Achievement {
  playerUid: string;
  venueId: number;
  venue: string;
  /** Last day it counts. */
  until: string;
}

/** The mayors of `today`'s month: last month's points leader of each venue. */
export function mayors(lastMonth: VenueScore[], today: string): Mayor[] {
  const leaders = new Map<number, VenueScore>();
  for (const score of lastMonth) {
    // Monthly tournaments are their own "venue"
    if (score.venue.toLowerCase().includes('monthly')) continue;
    const leader = leaders.get(score.venueId);
    const ahead = leader
      ? score.points - leader.points ||
        score.averageScore - leader.averageScore ||
        // Still level: always the same one, whatever order they come in
        leader.playerUid.localeCompare(score.playerUid)
      : 1;
    if (ahead > 0) leaders.set(score.venueId, score);
  }
  const day = firstOfMonth(today);
  return [...leaders.values()].map(({ playerUid, venueId, venue, points }) => ({
    playerUid,
    venueId,
    venue,
    day,
    until: lastOfMonth(today),
    description: `Mayor of ${venue} for ${monthName(day)} ${day.slice(0, 4)} (${points} points in ${monthName(addDays(day, -1))})`,
  }));
}

// ---------------------------------------------------------------- Happy Birthday

export const BIRTHDAY_DAYS_AHEAD = 7;

/**
 * The player's birthday if it is today or at most a week ahead, as a full day.
 * `birthday` is 'MM-DD', as stored. February 29 is kept on the 28th in other years.
 */
export function upcomingBirthday(birthday: string | null, today: string): string | null {
  if (!birthday || !/^\d\d-\d\d$/.test(birthday)) return null;
  for (let ahead = 0; ahead <= BIRTHDAY_DAYS_AHEAD; ahead++) {
    const day = addDays(today, ahead);
    const isLeapDayKeptToday = birthday === '02-29' && day.endsWith('02-28') && !addDays(day, 1).endsWith('02-29');
    if (day.slice(5) === birthday || isLeapDayKeptToday) return day;
  }
  return null;
}

export const birthdayText = (birthday: string) => `Birthday: ${monthName(`2000-${birthday}`)} ${Number(birthday.slice(3))}`;
