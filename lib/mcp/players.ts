import { issuer, McpLeague } from '@/lib/mcp/config';
import { prisma } from '@/lib/prisma';

/**
 * What an assistant may know about a league's own players: name, nickname,
 * photo and badges. Never email, phone, text-message consent, password data,
 * birthday or anything of another league. Every query names its fields.
 */

const PAGE_SIZE = 25;

/** The only player fields ever read here. */
const PLAYER_FIELDS = {
  id: true,
  uid: true,
  first_name: true,
  last_name: true,
  nickname: true,
  photo_url: true,
} as const;

type PlayerRow = {
  id: number;
  uid: string;
  first_name: string | null;
  last_name: string | null;
  nickname: string | null;
  photo_url: string | null;
};

const fullName = (p: PlayerRow) =>
  [p.first_name, p.last_name].map((part) => part?.trim()).filter(Boolean).join(' ');

/**
 * Profile pictures are uploaded to /api/uploads/avatars/ and served there without
 * signing in (the public players page shows them), so the full address works for
 * an assistant. Anything else is left out rather than guessed.
 */
function photoUrl(stored: string | null): string | null {
  if (!stored) return null;
  if (stored.startsWith('/api/uploads/avatars/')) return `${issuer()}${stored}`;
  if (stored.startsWith('https://')) return stored;
  return null;
}

const describe = (p: PlayerRow) => ({
  uid: p.uid,
  name: fullName(p),
  nickname: p.nickname || null,
  photoUrl: photoUrl(p.photo_url),
});

/** One player of this league, or null: also for a player of another league. */
export async function findLeaguePlayer(league: McpLeague, uid: string) {
  const player = await prisma.players_v2.findFirst({ where: { uid, league_id: league.id }, select: PLAYER_FIELDS });
  return player && describe(player);
}

/** Lower case, no accents, letters only: "José O'Neil" -> "joseoneil". */
export const normalizeName = (text: string | null | undefined) =>
  (text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

const loadPlayers = (league: McpLeague): Promise<PlayerRow[]> =>
  prisma.players_v2.findMany({
    where: { league_id: league.id },
    select: PLAYER_FIELDS,
    orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }, { id: 'asc' }],
  });

/** Badges each player has, by name. Only badges this league can award. */
async function badgesOf(uids: string[]) {
  const rows = await prisma.playerBadge.findMany({
    where: { player_uid: { in: uids } },
    select: {
      id: true,
      player_uid: true,
      earned_at: true,
      badge: { select: { short_description: true, league: true } },
    },
    orderBy: [{ earned_at: 'asc' }, { id: 'asc' }],
  });
  return rows;
}

/**
 * Searches a league's players by name or nickname: case, accents, spaces and
 * punctuation are ignored, and part of a name is enough. Without a name, lists
 * everyone in pages. Matching is done here, not in SQL, so it behaves the same
 * on every database; a league of a few thousand players is a small list.
 */
export async function findPlayers(league: McpLeague, name: string | undefined, offset: number) {
  const players = await loadPlayers(league);
  const wanted = normalizeName(name);
  const matches = wanted
    ? players.filter((p) =>
        [fullName(p), p.first_name, p.last_name, p.nickname, `${p.last_name ?? ''}${p.first_name ?? ''}`].some(
          (text) => normalizeName(text).includes(wanted)
        )
      )
    : players;
  const slice = matches.slice(offset, offset + PAGE_SIZE);

  const badges = await badgesOf(slice.map((p) => p.uid));
  const badgesByUid = new Map<string, { awardId: number; name: string; earnedOn: string }[]>();
  for (const row of badges) {
    if (row.badge.league !== 0 && row.badge.league !== league.id) continue;
    badgesByUid.set(row.player_uid, [
      ...(badgesByUid.get(row.player_uid) ?? []),
      { awardId: row.id, name: row.badge.short_description, earnedOn: row.earned_at.toISOString().slice(0, 10) },
    ]);
  }

  const end = offset + slice.length;
  return {
    ...(name !== undefined && { search: name }),
    total: matches.length,
    items: slice.map((p) => ({ ...describe(p), badges: badgesByUid.get(p.uid) ?? [] })),
    ...(slice.length > 0 && end < matches.length && { nextOffset: end }),
  };
}

// ------------------------------------------------------------- look-alikes

/**
 * Common English nicknames, each group meaning one first name. Kept short on
 * purpose: a long list finds more pairs, and more of them are different people.
 */
const NICKNAME_GROUPS = [
  ['michael', 'mike', 'mikey', 'mick'],
  ['robert', 'rob', 'bob', 'bobby', 'robbie'],
  ['william', 'will', 'bill', 'billy', 'willie'],
  ['james', 'jim', 'jimmy', 'jamie'],
  ['richard', 'rich', 'rick', 'ricky'],
  ['thomas', 'tom', 'tommy'],
  ['christopher', 'chris'],
  ['matthew', 'matt'],
  ['anthony', 'tony'],
  ['daniel', 'dan', 'danny'],
  ['joseph', 'joe', 'joey'],
  ['david', 'dave', 'davey'],
  ['steven', 'stephen', 'steve'],
  ['edward', 'ed', 'eddie'],
  ['benjamin', 'ben', 'benny'],
  ['nicholas', 'nick', 'nicky'],
  ['jonathan', 'jon', 'johnny', 'john'],
  ['andrew', 'andy', 'drew'],
  ['samuel', 'sam', 'sammy'],
  ['alexander', 'alex'],
  ['jennifer', 'jen', 'jenny'],
  ['elizabeth', 'liz', 'beth', 'lizzie'],
  ['katherine', 'catherine', 'kathryn', 'kate', 'katie', 'cathy', 'kathy'],
  ['patricia', 'trish', 'patty'],
  ['charles', 'charlie', 'chuck'],
  ['gregory', 'greg'],
  ['jeffrey', 'jeff'],
  ['kenneth', 'ken', 'kenny'],
  ['ronald', 'ron', 'ronnie'],
  ['donald', 'don', 'donnie'],
  ['timothy', 'tim', 'timmy'],
  ['joshua', 'josh'],
  ['zachary', 'zach', 'zack'],
  ['nathan', 'nathaniel', 'nate'],
  ['jacob', 'jake'],
  ['peter', 'pete'],
  ['douglas', 'doug'],
  ['raymond', 'ray'],
  ['gerald', 'jerry'],
  ['lawrence', 'larry'],
  ['frederick', 'fred', 'freddie'],
  ['vincent', 'vince'],
  ['rebecca', 'becky'],
  ['margaret', 'maggie', 'meg', 'peggy'],
  ['susan', 'sue', 'suzy'],
  ['deborah', 'debbie', 'deb'],
  ['pamela', 'pam'],
  ['christine', 'christina', 'chrissy'],
  ['jessica', 'jess', 'jessie'],
  ['kimberly', 'kim'],
  ['cynthia', 'cindy'],
  ['phillip', 'philip', 'phil'],
  ['terrence', 'terry'],
];
const FORMAL = new Map(NICKNAME_GROUPS.flatMap((group) => group.map((name) => [name, group[0]] as const)));
const formal = (first: string) => FORMAL.get(first) ?? first;

/** True when one letter is added, removed or changed. */
function oneEditApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** Why two players look like one person, strongest first. */
export const DUPLICATE_REASONS = {
  same_name: 'Same name, apart from capitals, spaces, accents or punctuation',
  nickname_is_name: "One player's nickname is the other's full name",
  common_nickname: 'Same last name, and first names that are a common nickname of each other',
  one_letter: 'Names one letter apart',
  first_name_only: 'Same first name, and neither has a last name',
} as const;
type Reason = keyof typeof DUPLICATE_REASONS;
const STRENGTH = Object.keys(DUPLICATE_REASONS) as Reason[];

interface Normalized extends PlayerRow {
  f: string;
  l: string;
  n: string;
}

/**
 * Pairs of a league's players that are likely one person. Players who ever
 * played in the same game are different people and are left out. Returns the
 * number of pairs and the strongest `limit`, with each player's games.
 */
export async function findDuplicatePlayers(league: McpLeague, limit: number) {
  const players: Normalized[] = (await loadPlayers(league)).map((p) => ({
    ...p,
    f: normalizeName(p.first_name),
    l: normalizeName(p.last_name),
    n: normalizeName(p.nickname),
  }));

  const pairs = new Map<string, { a: Normalized; b: Normalized; reason: Reason }>();
  const add = (a: Normalized, b: Normalized, reason: Reason) => {
    if (a.id === b.id) return;
    const [x, y] = a.id < b.id ? [a, b] : [b, a];
    const key = `${x.id}-${y.id}`;
    const known = pairs.get(key);
    if (!known || STRENGTH.indexOf(reason) < STRENGTH.indexOf(known.reason)) pairs.set(key, { a: x, b: y, reason });
  };
  // Very large groups (a common first name) are left out: their pairs would mostly be different people
  const groupBy = (keyOf: (p: Normalized) => string | null, largest = 20) => {
    const groups = new Map<string, Normalized[]>();
    for (const p of players) {
      const key = keyOf(p);
      if (key) groups.set(key, [...(groups.get(key) ?? []), p]);
    }
    return [...groups.values()].filter((group) => group.length > 1 && group.length <= largest);
  };
  const eachPair = (group: Normalized[], visit: (a: Normalized, b: Normalized) => void) => {
    for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) visit(group[i], group[j]);
  };

  for (const group of groupBy((p) => (p.l ? `${p.f}|${p.l}` : null))) eachPair(group, (a, b) => add(a, b, 'same_name'));
  for (const group of groupBy((p) => (p.l ? `${formal(p.f)}|${p.l}` : null)))
    eachPair(group, (a, b) => add(a, b, 'common_nickname'));
  for (const group of groupBy((p) => (p.l ? null : p.f))) eachPair(group, (a, b) => add(a, b, 'first_name_only'));

  const byFullName = new Map<string, Normalized[]>();
  for (const p of players) if (p.l) byFullName.set(p.f + p.l, [...(byFullName.get(p.f + p.l) ?? []), p]);
  for (const p of players) {
    if (p.n.length >= 6) for (const q of byFullName.get(p.n) ?? []) add(p, q, 'nickname_is_name');
  }

  // A typo in the first name (same last name) or in the last name (same first name)
  for (const group of groupBy((p) => p.l || null, 300))
    eachPair(group, (a, b) => a.f.length >= 4 && oneEditApart(a.f, b.f) && add(a, b, 'one_letter'));
  for (const group of groupBy((p) => (p.l ? p.f : null), 300))
    eachPair(group, (a, b) => a.l.length >= 5 && oneEditApart(a.l, b.l) && add(a, b, 'one_letter'));

  if (pairs.size === 0) return { count: 0, pairs: [] };

  // Who played when: only for the players in a pair, a small number
  const ids = [...new Set([...pairs.values()].flatMap(({ a, b }) => [a.id, b.id]))];
  const appearances = await prisma.appearances.findMany({
    where: { player_id: { in: ids }, games: { league_id: league.id } },
    select: { player_id: true, game_id: true, games: { select: { date: true } } },
  });
  const gamesOf = new Map<number, { ids: Set<number>; first: Date; last: Date }>();
  for (const { player_id, game_id, games } of appearances) {
    const known = gamesOf.get(player_id);
    if (!known) gamesOf.set(player_id, { ids: new Set([game_id]), first: games.date, last: games.date });
    else {
      known.ids.add(game_id);
      if (games.date < known.first) known.first = games.date;
      if (games.date > known.last) known.last = games.date;
    }
  }
  const playedTogether = (a: Normalized, b: Normalized) => {
    const [x, y] = [gamesOf.get(a.id)?.ids, gamesOf.get(b.id)?.ids];
    return !!x && !!y && [...x].some((game) => y.has(game));
  };

  const likely = [...pairs.values()]
    .filter(({ a, b }) => !playedTogether(a, b))
    .sort(
      (p, q) =>
        STRENGTH.indexOf(p.reason) - STRENGTH.indexOf(q.reason) ||
        fullName(p.a).localeCompare(fullName(q.a)) ||
        p.a.id - q.a.id
    );

  const withGames = (p: Normalized) => {
    const games = gamesOf.get(p.id);
    return {
      ...describe(p),
      games: games?.ids.size ?? 0,
      firstGame: games ? games.first.toISOString().slice(0, 10) : null,
      lastGame: games ? games.last.toISOString().slice(0, 10) : null,
    };
  };
  return {
    count: likely.length,
    pairs: likely.slice(0, limit).map(({ a, b, reason }) => ({
      reason: DUPLICATE_REASONS[reason],
      players: [withGames(a), withGames(b)],
    })),
  };
}
