/**
 * Working out the season that follows another: same length in whole calendar
 * months, starting the day after it ends, with the name moved on the same way
 * ("December 2026" -> "January 2027", "Q4 2026" -> "Q1 2027", "2026" -> "2027").
 * Dates are YYYY-MM-DD texts. No database, so it can be tested on its own.
 */

export interface SeasonDates {
  name: string;
  startDate: string;
  endDate: string;
}

export type NextSeason = { ok: true; season: SeasonDates } | { ok: false; reason: string };

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const pad = (n: number) => String(n).padStart(2, '0');
const parse = (text: string) => {
  const [y, m, d] = text.split('-').map(Number);
  return { y, m, d };
};
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Month number counted from year 0, so months can be added. */
const index = (y: number, m: number) => y * 12 + (m - 1);
const fromIndex = (i: number) => ({ y: Math.floor(i / 12), m: (i % 12) + 1 });
const first = (i: number) => {
  const { y, m } = fromIndex(i);
  return `${y}-${pad(m)}-01`;
};
const last = (i: number) => {
  const { y, m } = fromIndex(i);
  return `${y}-${pad(m)}-${pad(daysIn(y, m))}`;
};

/** Keeps the style of the word it replaces: "Dec", "Dec.", "DECEMBER", "december". */
function sameStyle(original: string, month: string) {
  const bare = original.replace(/\.$/, '');
  const short = bare.length === 3 && bare.toLowerCase() !== 'may';
  const word = short ? month.slice(0, 3) + (original.endsWith('.') ? '.' : '') : month;
  if (bare === bare.toUpperCase()) return word.toUpperCase();
  if (bare === bare.toLowerCase()) return word.toLowerCase();
  return word;
}

const MONTH_WORD = new RegExp(
  `\\b(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}${m.length > 3 ? '\\.?' : ''}`).join('|')})(?![a-z])`,
  'gi'
);
const monthOf = (word: string) =>
  MONTHS.findIndex((m) => m.toLowerCase().startsWith(word.replace(/\.$/, '').toLowerCase().slice(0, 3)));

/** The season after `season`, or why it can't be worked out. */
export function nextSeason(season: SeasonDates): NextSeason {
  const start = parse(season.startDate);
  const end = parse(season.endDate);
  if (start.d !== 1 || end.d !== daysIn(end.y, end.m)) {
    return {
      ok: false,
      reason: `"${season.name}" does not run from the first to the last day of a month (${season.startDate} to ${season.endDate}), so the next one can't be worked out. Create it with propose_season_change and the dates the owner wants.`,
    };
  }
  const months = index(end.y, end.m) - index(start.y, start.m) + 1;
  if (months < 1) return { ok: false, reason: `"${season.name}" ends before it starts.` };

  const nextStart = index(end.y, end.m) + 1;
  const nextEnd = nextStart + months - 1;
  const shiftedYear = { [start.y]: fromIndex(nextStart).y, [end.y]: fromIndex(nextEnd).y };

  let period = false;
  let name = season.name.replace(MONTH_WORD, (word) => {
    const m = monthOf(word);
    if (m < 0) return word;
    period = true;
    return sameStyle(word, MONTHS[(m + months) % 12]);
  });
  if (months === 3) {
    name = name.replace(/\bQ([1-4])\b/gi, (word, q) => {
      period = true;
      return `${word[0]}${(Number(q) % 4) + 1}`;
    });
  }
  if (months === 6) {
    name = name.replace(/\bH([12])\b/gi, (word, h) => {
      period = true;
      return `${word[0]}${h === '1' ? 2 : 1}`;
    });
  }
  let year = false;
  name = name.replace(/\b(19|20)\d\d\b/g, (word) => {
    const to = shiftedYear[Number(word)];
    if (to === undefined) return word;
    year = true;
    return String(to);
  });

  if (!(period || (months === 12 && year)) || name === season.name) {
    return {
      ok: false,
      reason: `The name "${season.name}" has no month, quarter or year that can be moved on, so the next name can't be worked out. Create it with propose_season_change and the name the owner wants.`,
    };
  }
  return { ok: true, season: { name, startDate: first(nextStart), endDate: last(nextEnd) } };
}

/**
 * The season after `season` that has not ended by `today`: the next one, or a
 * later one if the league skipped some.
 */
export function nextCurrentSeason(season: SeasonDates, today: string): NextSeason {
  let result = nextSeason(season);
  for (let i = 0; result.ok && result.season.endDate < today && i < 120; i++) result = nextSeason(result.season);
  return result;
}
