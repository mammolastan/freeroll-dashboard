import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { revalidatePlayersCache } from '@/lib/players-cache';
import { revalidateBadgesCache, revalidateRankingsCache } from '@/lib/rankings-cache';
import { isStackableBadge } from '@/lib/services/badges';
import { ChangeActor, recordChanges } from '@/lib/services/change-log';
import { ServiceError } from '@/lib/services/errors';
import { LINK_TABLES, PLAYER_JSON, PLAYER_LINKS, PlayerLink } from '@/lib/services/player-links';

/**
 * Merging two players who are one person, and undoing it.
 *
 * A merge points everything of the duplicate at the kept player and deletes the
 * duplicate's row, so no page needs to know about merged players. What an undo
 * needs is kept in mcp_player_merges.restore_record for UNDO_DAYS.
 *
 * PRIVATE: the restore record holds the duplicate's email, phone and password
 * hash. Nothing in this file returns, logs or throws it: database errors can
 * quote the values they were given, so they are replaced (see withoutDetails).
 */

export const PLAYER_MERGE_KIND = 'player_merge';
export const UNDO_DAYS = 30;

type Db = Prisma.TransactionClient;
type Key = string | number;
type Row = Record<string, unknown>;

/** Enough for a player with years of games over a slow connection. */
const TRANSACTION = { maxWait: 10_000, timeout: 60_000 };

// ------------------------------------------------------------- small helpers

const name = (identifier: string) => {
  if (!/^\w+$/.test(identifier)) throw new Error('Not a table or column name');
  return Prisma.raw(`\`${identifier}\``);
};
const linkId = ({ table, column }: PlayerLink) => `${table}.${column}`;
const isEmpty = (value: string | null) => !value?.trim();
const sameText = (a: string | null, b: string | null) => a?.trim().toLowerCase() === b?.trim().toLowerCase();
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function chunks<T>(items: T[], size = 500): T[][] {
  const parts: T[][] = [];
  for (let i = 0; i < items.length; i += size) parts.push(items.slice(i, i + size));
  return parts;
}

const playerName = (p: { first_name: string | null; last_name: string | null; nickname: string | null }) =>
  ([p.first_name, p.last_name].map((part) => part?.trim()).filter(Boolean).join(' ') ||
    p.nickname?.trim() ||
    'a player without a name').slice(0, 255);

/** Rows as JSON and back, without losing dates or large numbers. */
function pack(row: Row): Row {
  return Object.fromEntries(
    Object.entries(row).map(([column, value]) => {
      if (value instanceof Date) return [column, { date: value.toISOString() }];
      if (typeof value === 'bigint') return [column, { bigint: value.toString() }];
      // Better no merge than a row that can't be given back exactly
      if (value !== null && typeof value === 'object') throw new Error(`Column ${column} cannot be stored`);
      return [column, value];
    })
  );
}
function unpack(row: Row): Row {
  return Object.fromEntries(
    Object.entries(row).map(([column, value]) => {
      if (value === null || typeof value !== 'object') return [column, value];
      const { date, bigint } = value as { date?: string; bigint?: string };
      return [column, date !== undefined ? new Date(date) : BigInt(bigint!)];
    })
  );
}

const errorCode = (error: unknown) => {
  const { code, meta, name: kind } = error as { code?: unknown; meta?: { code?: unknown }; name?: unknown };
  return [code ?? kind, meta?.code].filter((part) => /^\w{1,40}$/.test(String(part ?? ''))).join(' ') || 'unknown';
};

/** Runs a merge or undo. An unexpected error keeps its code, never its message: that can quote an email address. */
async function withoutDetails<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new Error(`${what} failed (${errorCode(error)})`);
  }
}

// ------------------------------------------------------------- rows

async function keysOf(db: Db, link: PlayerLink, value: Key): Promise<Key[]> {
  const { key } = LINK_TABLES[link.table];
  const rows = await db.$queryRaw<{ k: Key | bigint }[]>(
    Prisma.sql`SELECT ${name(key)} AS k FROM ${name(link.table)} WHERE ${name(link.column)} = ${value} ORDER BY ${name(key)}`
  );
  return rows.map(({ k }) => (typeof k === 'bigint' ? Number(k) : k));
}

/** How many of these rows still point at `value`. */
async function stillThere(db: Db, link: PlayerLink, keys: Key[], value: Key): Promise<number> {
  const { key } = LINK_TABLES[link.table];
  let total = 0;
  for (const part of chunks(keys)) {
    const [row] = await db.$queryRaw<{ n: bigint | number }[]>(
      Prisma.sql`SELECT COUNT(*) AS n FROM ${name(link.table)} WHERE ${name(link.column)} = ${value} AND ${name(key)} IN (${Prisma.join(part)})`
    );
    total += Number(row.n);
  }
  return total;
}

/** Points rows at another player, by primary key so that nothing else is locked. Returns how many changed. */
async function repoint(db: Db, link: PlayerLink, keys: Key[], from: Key, to: Key): Promise<number> {
  const { key, times } = LINK_TABLES[link.table];
  const set = [
    Prisma.sql`${name(link.column)} = ${to}`,
    ...times.map((time) => Prisma.sql`${name(time)} = ${name(time)}`),
  ];
  let changed = 0;
  for (const part of chunks(keys)) {
    changed += await db.$executeRaw(
      Prisma.sql`UPDATE ${name(link.table)} SET ${Prisma.join(set)} WHERE ${name(link.column)} = ${from} AND ${name(key)} IN (${Prisma.join(part)})`
    );
  }
  return changed;
}

/** Whole rows, with every column the database has, also ones the schema file doesn't know. */
async function readRows(db: Db, table: string, keys: Key[]): Promise<Row[]> {
  const rows: Row[] = [];
  for (const part of chunks(keys)) {
    rows.push(
      ...(await db.$queryRaw<Row[]>(
        Prisma.sql`SELECT * FROM ${name(table)} WHERE ${name(LINK_TABLES[table].key)} IN (${Prisma.join(part)})`
      ))
    );
  }
  if (rows.length !== keys.length) throw changedMeanwhile();
  return rows;
}

async function deleteRows(db: Db, table: string, keys: Key[]) {
  let deleted = 0;
  for (const part of chunks(keys)) {
    deleted += await db.$executeRaw(
      Prisma.sql`DELETE FROM ${name(table)} WHERE ${name(LINK_TABLES[table].key)} IN (${Prisma.join(part)})`
    );
  }
  if (deleted !== keys.length) throw changedMeanwhile();
}

async function insertRow(db: Db, table: string, packed: Row) {
  const row = unpack(packed);
  const columns = Object.keys(row);
  await db.$executeRaw(
    Prisma.sql`INSERT INTO ${name(table)} (${Prisma.join(columns.map(name))}) VALUES (${Prisma.join(columns.map((c) => row[c]))})`
  );
}

/** Makes other changes to these players wait until the transaction is done. Changes nothing. */
const lockPlayers = (db: Db, uids: string[]) =>
  db.$executeRaw(
    Prisma.sql`UPDATE players_v2 SET modified = modified WHERE uid IN (${Prisma.join([...uids].sort())})`
  );

const changedMeanwhile = () =>
  new ServiceError('Something about these two players changed in the meantime, so nothing was merged.', 409);

// ------------------------------------------------------------- planning a merge

const PLAYER = {
  id: true,
  uid: true,
  first_name: true,
  last_name: true,
  nickname: true,
  photo_url: true,
  isAdmin: true,
  email: true,
  password_hash: true,
  email_contact_status: true,
} as const;

export interface MergeSide {
  uid: string;
  name: string;
  nickname: string | null;
  /** An email or password is stored, so this person can sign in or get a new password. */
  hasLogin: boolean;
  games: number;
  firstGame: string | null;
  lastGame: string | null;
  badges: { name: string; earnedOn: string }[];
}

type Fillable = 'first_name' | 'last_name' | 'nickname' | 'photo_url' | 'email_contact_status';

interface Plan {
  keepId: number;
  mergeId: number;
  keep: MergeSide;
  merge: MergeSide;
  /** Rows to point at the kept player, per link ("table.column"). */
  moves: Record<string, Key[]>;
  /** Rows of the duplicate to delete, per table. */
  drops: Record<string, Key[]>;
  droppedBadges: { name: string; earnedOn: string; because: string }[];
  droppedReviews: { aboutThemselves: number; alreadyReviewed: number };
  /** Fields of the kept player to take over from the duplicate: empty ones, and having unsubscribed. */
  fill: Partial<Record<Fillable, string>>;
  nameAfter: string;
  suggestion: { uid: string; reason: string };
  /** Changes when anything the owner saw changes. */
  fingerprint: string;
}

const day = (date: Date) => date.toISOString().slice(0, 10);

/** Reads both players and works out the merge, or refuses it with a reason to show the owner. */
async function planMerge(db: Db, leagueId: number, keepUid: string, mergeUid: string): Promise<Plan> {
  if (keepUid === mergeUid) throw new ServiceError('These are the same player, so there is nothing to merge.');
  const players = await db.players_v2.findMany({
    where: { uid: { in: [keepUid, mergeUid] }, league_id: leagueId },
    select: PLAYER,
  });
  const keep = players.find((p) => p.uid === keepUid);
  const merge = players.find((p) => p.uid === mergeUid);
  if (!keep || !merge) throw new ServiceError('The two players are not both in this league.', 404);
  const both = [keep, merge];
  const uids = both.map((p) => p.uid);
  const ids = both.map((p) => p.id);
  const keepName = playerName(keep);
  const mergeName = playerName(merge);

  // ---- different people?
  const [appearances, knockouts, awards, entries, directing] = await Promise.all([
    db.appearances.findMany({
      where: { player_id: { in: ids } },
      select: { player_id: true, game_id: true, games: { select: { date: true } } },
      orderBy: { game_id: 'asc' },
    }),
    db.knockouts.findMany({
      where: { OR: [{ hitman: { in: ids } }, { victim: { in: ids } }] },
      select: { game_id: true, hitman: true, victim: true },
    }),
    db.game_trigger_awards.findMany({ where: { player_uid: { in: uids } }, select: { game_id: true, player_uid: true } }),
    db.tournamentDraftPlayer.findMany({
      where: { OR: [{ player_uid: { in: uids } }, { hitman_uid: { in: uids } }] },
      select: {
        tournament_draft_id: true,
        player_uid: true,
        hitman_uid: true,
        tournament_draft: {
          select: { status: true, tournament_date: true, venue: true, games: { select: { id: true } } },
        },
      },
      orderBy: { id: 'asc' },
    }),
    db.tournamentDraft.findFirst({
      where: { tournament_director_uid: merge.uid, NOT: { status: 'integrated' } },
      select: { tournament_date: true },
    }),
  ]);

  const tournamentsOf = (p: typeof keep) =>
    entries.filter((e) => e.player_uid === p.uid || e.hitman_uid === p.uid);
  const gamesOf = (p: typeof keep) =>
    new Set([
      ...appearances.filter((a) => a.player_id === p.id).map((a) => a.game_id),
      ...knockouts.filter((k) => k.hitman === p.id || k.victim === p.id).map((k) => k.game_id),
      ...awards.filter((a) => a.player_uid === p.uid).map((a) => a.game_id),
      ...tournamentsOf(p).flatMap((e) => e.tournament_draft.games.map((g) => g.id)),
    ]);
  const mergeGames = gamesOf(merge);
  if ([...gamesOf(keep)].some((game) => mergeGames.has(game))) {
    throw new ServiceError(`${keepName} and ${mergeName} played in the same game, so they are two different people.`, 409);
  }
  const mergeDrafts = new Set(tournamentsOf(merge).map((e) => e.tournament_draft_id));
  if (tournamentsOf(keep).some((e) => mergeDrafts.has(e.tournament_draft_id))) {
    throw new ServiceError(
      `${keepName} and ${mergeName} are in the same tournament, so they are two different people.`,
      409
    );
  }

  // ---- not now?
  for (const p of both) {
    const open = tournamentsOf(p).find((e) => e.tournament_draft.status !== 'integrated')?.tournament_draft;
    if (open) {
      throw new ServiceError(
        `${playerName(p)} is in the tournament of ${day(open.tournament_date)}${open.venue ? ` at ${open.venue}` : ''}, which is not finalized yet. In Tournament Entry, finalize it, or take the player out or delete it if it never happened, and then merge.`,
        409
      );
    }
  }
  if (directing) {
    throw new ServiceError(
      `${mergeName} is the director of the tournament of ${day(directing.tournament_date)}, which is not finalized yet. Finalize it in Tournament Entry first.`,
      409
    );
  }

  // ---- the other way round?
  const [roles, connections] = await Promise.all([
    db.league_roles.findMany({ where: { player_uid: { in: uids } }, select: { player_uid: true } }),
    db.mcpConnection.findMany({
      where: { player_uid: { in: uids }, revoked_at: null },
      select: { player_uid: true },
    }),
  ]);
  const protectedBecause = (p: typeof keep) => {
    if (roles.some((r) => r.player_uid === p.uid)) return 'is an owner or admin of a league';
    if (p.isAdmin) return 'is an administrator of Open Bar League';
    if (connections.some((c) => c.player_uid === p.uid)) return 'has an assistant connected';
    return null;
  };
  const hasLogin = (p: typeof keep) => !!(p.email || p.password_hash);
  const mustStay = protectedBecause(merge);
  if (mustStay) {
    throw new ServiceError(
      protectedBecause(keep)
        ? `Both players hold a special role (${mergeName} ${mustStay}), so neither can be merged away here. The owner can ask Open Bar League support.`
        : `${mergeName} ${mustStay}, so that player cannot be the one that disappears. Keep ${mergeName} and merge ${keepName} into them instead.`,
      409
    );
  }
  if (hasLogin(merge) && !hasLogin(keep)) {
    throw new ServiceError(
      `${mergeName} has a login and ${keepName} does not, and a login is never moved. Keep ${mergeName} and merge ${keepName} into them instead.`,
      409
    );
  }

  // ---- what moves, and what would clash
  const [badges, reviews, reactions] = await Promise.all([
    db.playerBadge.findMany({
      where: { player_uid: { in: uids } },
      select: {
        id: true,
        player_uid: true,
        badge_id: true,
        earned_at: true,
        expiration: true,
        quarter: true,
        year: true,
        badge: { select: { short_description: true } },
      },
      orderBy: [{ earned_at: 'asc' }, { id: 'asc' }],
    }),
    db.player_reviews.findMany({
      where: { OR: [{ reviewed_uid: { in: uids } }, { reviewer_uid: { in: uids } }] },
      select: { id: true, league_id: true, reviewed_uid: true, reviewer_uid: true },
      orderBy: { id: 'asc' },
    }),
    db.feed_item_reactions.findMany({
      where: { user_uid: { in: uids } },
      select: { id: true, user_uid: true, feed_item_id: true, reaction_type: true },
      orderBy: { id: 'asc' },
    }),
  ]);

  const now = new Date();
  const droppedBadges: (Plan['droppedBadges'][number] & { id: number })[] = [];
  for (const badge of badges.filter((b) => b.player_uid === merge.uid)) {
    const others = badges.filter((b) => b.player_uid === keep.uid && b.badge_id === badge.badge_id);
    const current = (b: typeof badge) => b.expiration === null || b.expiration >= now;
    const because = others.some((b) => b.quarter !== null && b.year !== null && b.quarter === badge.quarter && b.year === badge.year)
      ? 'both have it for the same period'
      : others.some((b) => day(b.earned_at) === day(badge.earned_at))
        ? 'both have it for the same day'
        : !isStackableBadge(badge.badge_id) && current(badge) && others.some(current)
          ? 'a player can have it only once'
          : null;
    if (because) {
      droppedBadges.push({ id: badge.id, name: badge.badge.short_description, earnedOn: day(badge.earned_at), because });
    }
  }

  const mapped = (uid: string) => (uid === merge.uid ? keep.uid : uid);
  const reviewKey = (r: (typeof reviews)[number]) => `${r.league_id}|${mapped(r.reviewed_uid)}|${mapped(r.reviewer_uid)}`;
  const ofDuplicate = (r: (typeof reviews)[number]) => r.reviewed_uid === merge.uid || r.reviewer_uid === merge.uid;
  const keptReviews = new Set(reviews.filter((r) => !ofDuplicate(r)).map(reviewKey));
  const selfReviews = reviews.filter((r) => ofDuplicate(r) && mapped(r.reviewed_uid) === mapped(r.reviewer_uid));
  const doubleReviews = reviews.filter((r) => ofDuplicate(r) && !selfReviews.includes(r) && keptReviews.has(reviewKey(r)));

  const reactionKey = (r: (typeof reactions)[number]) => `${r.feed_item_id}|${r.reaction_type}`;
  const keptReactions = new Set(reactions.filter((r) => r.user_uid === keep.uid).map(reactionKey));
  const doubleReactions = reactions.filter((r) => r.user_uid === merge.uid && keptReactions.has(reactionKey(r)));

  // Both can have a row for one tournament if it was reopened and the player swapped
  const feedback = await db.gameFeedback.findMany({
    where: { player_uid: { in: uids } },
    select: { id: true, player_uid: true, tournament_draft_id: true },
  });
  const keptFeedback = new Set(feedback.filter((f) => f.player_uid === keep.uid).map((f) => f.tournament_draft_id));
  const doubleFeedback = feedback.filter((f) => f.player_uid === merge.uid && keptFeedback.has(f.tournament_draft_id));

  const autoAwards = await db.badgeAutoAward.findMany({
    where: { player_uid: { in: uids } },
    select: { id: true, player_uid: true, badge_id: true, award_key: true },
  });
  const autoKey = (a: (typeof autoAwards)[number]) => `${a.badge_id}|${a.award_key}`;
  const keptAuto = new Set(autoAwards.filter((a) => a.player_uid === keep.uid).map(autoKey));
  const doubleAuto = autoAwards.filter((a) => a.player_uid === merge.uid && keptAuto.has(autoKey(a)));

  const drops: Record<string, Key[]> = {
    badge_auto_awards: doubleAuto.map((a) => a.id),
    feedback_game: doubleFeedback.map((f) => f.id),
    player_badges: droppedBadges.map((b) => b.id),
    player_reviews: [...selfReviews, ...doubleReviews].map((r) => r.id),
    feed_item_reactions: doubleReactions.map((r) => r.id),
  };
  const moves: Record<string, Key[]> = {};
  for (const link of PLAYER_LINKS) {
    if (link.on !== 'move' && link.on !== 'drop') continue;
    const keys = await keysOf(db, link, link.holds === 'id' ? merge.id : merge.uid);
    if (link.on === 'drop') drops[link.table] = [...(drops[link.table] ?? []), ...keys];
    else moves[linkId(link)] = keys.filter((key) => !drops[link.table]?.includes(key));
  }

  // ---- empty fields
  const fill: Plan['fill'] = {};
  const namesAgree = (['first_name', 'last_name'] as const).every(
    (f) => isEmpty(keep[f]) || isEmpty(merge[f]) || sameText(keep[f], merge[f])
  );
  for (const field of ['first_name', 'last_name', 'nickname', 'photo_url'] as const) {
    // A name is only completed when it doesn't contradict the other one; the summary shows the result
    if (field.endsWith('_name') && !namesAgree) continue;
    if (isEmpty(keep[field]) && !isEmpty(merge[field])) fill[field] = merge[field]!;
  }
  // One person: if they unsubscribed as either player, they get no more emails
  if (merge.email_contact_status === 'out' && keep.email_contact_status !== 'out') fill.email_contact_status = 'out';

  const side = (p: typeof keep): MergeSide => {
    const dates = appearances.filter((a) => a.player_id === p.id).map((a) => day(a.games.date)).sort();
    return {
      uid: p.uid,
      name: playerName(p),
      nickname: p.nickname || null,
      hasLogin: hasLogin(p),
      games: dates.length,
      firstGame: dates[0] ?? null,
      lastGame: dates[dates.length - 1] ?? null,
      badges: badges
        .filter((b) => b.player_uid === p.uid)
        .map((b) => ({ name: b.badge.short_description, earnedOn: day(b.earned_at) })),
    };
  };
  const [keepSide, mergeSide] = [side(keep), side(merge)];

  // ---- which one to keep. The duplicate holds no role by now, and no login the other lacks.
  const suggestion = (() => {
    const keepIt = (reason: string) => ({ uid: keep.uid, reason });
    if (protectedBecause(keep)) return keepIt(`${keepName} ${protectedBecause(keep)}.`);
    if (keepSide.hasLogin && !mergeSide.hasLogin) return keepIt(`${keepName} has a login and ${mergeName} does not.`);
    if (keepSide.games !== mergeSide.games) {
      const [more, less] = keepSide.games > mergeSide.games ? [keepSide, mergeSide] : [mergeSide, keepSide];
      return { uid: more.uid, reason: `${more.name} has more games (${more.games} against ${less.games}).` };
    }
    if (keepSide.lastGame !== mergeSide.lastGame) {
      const later = (keepSide.lastGame ?? '') > (mergeSide.lastGame ?? '') ? keepSide : mergeSide;
      return { uid: later.uid, reason: `${later.name} played most recently.` };
    }
    return keepIt('They are about equal, so either one is fine.');
  })();

  const background = new Set(PLAYER_LINKS.filter((l) => l.background).flatMap((l) => [linkId(l), l.table]));
  const shown = (lists: Record<string, Key[]>) => Object.entries(lists).filter(([where]) => !background.has(where));
  const person = (p: typeof keep) => [
    p.id, p.first_name, p.last_name, p.nickname, p.photo_url, p.isAdmin, hasLogin(p), [...gamesOf(p)].sort((a, b) => a - b),
  ];
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify({
        keep: person(keep),
        merge: person(merge),
        moves: shown(moves),
        drops: shown(drops),
        badges: badges.map((b) => [b.id, b.player_uid]),
        reviews: reviews.map((r) => r.id),
        tournaments: entries.map((e) => [e.tournament_draft_id, e.player_uid === keep.uid, e.player_uid === merge.uid]),
      })
    )
    .digest('hex');

  return {
    keepId: keep.id,
    mergeId: merge.id,
    keep: keepSide,
    merge: mergeSide,
    moves,
    drops,
    droppedBadges: droppedBadges.map(({ name: badge, earnedOn, because }) => ({ name: badge, earnedOn, because })),
    droppedReviews: { aboutThemselves: selfReviews.length, alreadyReviewed: doubleReviews.length },
    fill,
    nameAfter: playerName({ ...keep, ...fill }),
    suggestion,
    fingerprint,
  };
}

/** What moves, in words: "12 games", "3 knockouts made"... Only what there is. */
function describeMoves(moves: Record<string, Key[] | number>): string[] {
  const size = (link: string) => {
    const value = moves[link] ?? 0;
    return typeof value === 'number' ? value : value.length;
  };
  const named: [string, string, string?][] = [
    ['appearances.player_id', 'game result'],
    ['knockouts.hitman', 'knockout made', 'knockouts made'],
    ['knockouts.victim', 'time knocked out', 'times knocked out'],
    ['game_trigger_awards.player_uid', 'bonus earned in games', 'bonuses earned in games'],
    ['bonus_points.player_uid', 'extra bonus points entry', 'extra bonus points entries'],
    ['player_badges.player_uid', 'badge'],
    ['tournament_draft_players.player_uid', 'tournament entry', 'tournament entries'],
    ['player_reviews.reviewed_uid', 'review about them', 'reviews about them'],
    ['player_reviews.reviewer_uid', 'review they wrote', 'reviews they wrote'],
    ['tournament_feed_items.author_uid', 'feed message'],
    ['feed_item_reactions.user_uid', 'feed reaction'],
    ['push_subscriptions.player_uid', 'device that gets notifications', 'devices that get notifications'],
  ];
  const known = new Set(named.map(([link]) => link));
  const other = Object.keys(moves).reduce((sum, link) => sum + (known.has(link) ? 0 : size(link)), 0);
  return [
    ...named.filter(([link]) => size(link) > 0).map(([link, one, many]) => count(size(link), one, many)),
    ...(other > 0 ? [count(other, 'entry behind the scenes', 'entries behind the scenes')] : []),
  ];
}

export interface MergePreview {
  keep: MergeSide;
  merge: MergeSide;
  moves: string[];
  droppedBadges: Plan['droppedBadges'];
  droppedReviews: Plan['droppedReviews'];
  droppedReactions: number;
  /** Which empty fields of the kept player are filled in, and their name afterwards. */
  fills: ('name' | 'nickname' | 'photo')[];
  nameAfter: string;
  suggestion: Plan['suggestion'];
  fingerprint: string;
}

/** What merging would do, without doing it. Throws a ServiceError when it isn't allowed. */
export async function previewMerge(leagueId: number, keepUid: string, mergeUid: string): Promise<MergePreview> {
  const plan = await withoutDetails('Planning a player merge', () => planMerge(prisma, leagueId, keepUid, mergeUid));
  return {
    keep: plan.keep,
    merge: plan.merge,
    moves: describeMoves(plan.moves),
    droppedBadges: plan.droppedBadges,
    droppedReviews: plan.droppedReviews,
    droppedReactions: plan.drops.feed_item_reactions.length,
    fills: [
      ...(plan.fill.first_name || plan.fill.last_name ? (['name'] as const) : []),
      ...(plan.fill.nickname ? (['nickname'] as const) : []),
      ...(plan.fill.photo_url ? (['photo'] as const) : []),
    ],
    nameAfter: plan.nameAfter,
    suggestion: plan.suggestion,
    fingerprint: plan.fingerprint,
  };
}

// ------------------------------------------------------------- merging

/** What an undo needs. PRIVATE, see the top of this file. */
interface RestoreRecord {
  version: 1;
  mergedId: number;
  player: Row;
  dropped: Record<string, Row[]>;
  moved: Record<string, Key[]>;
  filled: Partial<Record<Fillable, { before: string | null; after: string }>>;
  json: { id: number; payload: string; reverse_payload: string }[];
}

/** Uids are written into these texts as JSON strings: replace exactly those. */
const replaceUid = (text: string, from: string, to: string) =>
  text.split(JSON.stringify(from)).join(JSON.stringify(to));

const jsonRowsWith = (db: Db, uid: string) => {
  const [first, second] = PLAYER_JSON.columns;
  const quoted = JSON.stringify(uid);
  return db.$queryRaw<RestoreRecord['json']>(
    Prisma.sql`SELECT id, ${name(first)}, ${name(second)} FROM ${name(PLAYER_JSON.table)} WHERE INSTR(${name(first)}, ${quoted}) > 0 OR INSTR(${name(second)}, ${quoted}) > 0 ORDER BY id`
  );
};

async function writeJsonRow(db: Db, row: RestoreRecord['json'][number]) {
  const times = LINK_TABLES[PLAYER_JSON.table].times.map((time) => Prisma.sql`${name(time)} = ${name(time)}`);
  await db.$executeRaw(
    Prisma.sql`UPDATE ${name(PLAYER_JSON.table)} SET payload = ${row.payload}, reverse_payload = ${row.reverse_payload}, ${Prisma.join(times)} WHERE id = ${row.id}`
  );
}

async function setPlayerFields(db: Db, uid: string, fields: Partial<Record<Fillable, string | null>>) {
  const entries = Object.entries(fields);
  if (entries.length === 0) return;
  const set = [
    ...entries.map(([field, value]) => Prisma.sql`${name(field)} = ${value}`),
    ...LINK_TABLES.players_v2.times.map((time) => Prisma.sql`${name(time)} = ${name(time)}`),
  ];
  await db.$executeRaw(Prisma.sql`UPDATE players_v2 SET ${Prisma.join(set)} WHERE uid = ${uid}`);
}

const logValue = (kept: { uid: string; name: string }, merged: { uid: string; name: string }) => ({ kept, merged });
export type LoggedMerge = ReturnType<typeof logValue>;

/**
 * Merges the duplicate into the kept player: completely or not at all. With
 * `fingerprint` (from previewMerge) it is refused if anything changed since.
 */
export async function mergePlayers(
  leagueId: number,
  { keepUid, mergeUid, fingerprint }: { keepUid: string; mergeUid: string; fingerprint?: string },
  actor: ChangeActor
) {
  const result = await withoutDetails('Merging players', () =>
    prisma.$transaction(async (tx) => {
      await lockPlayers(tx, [keepUid, mergeUid]);
      const plan = await planMerge(tx, leagueId, keepUid, mergeUid);
      if (fingerprint !== undefined && plan.fingerprint !== fingerprint) throw changedMeanwhile();

      const [player] = await readRows(tx, 'players_v2', [plan.mergeId]);
      const dropped: RestoreRecord['dropped'] = {};
      for (const [table, keys] of Object.entries(plan.drops)) {
        if (keys.length) dropped[table] = (await readRows(tx, table, keys)).map(pack);
      }
      const json = await jsonRowsWith(tx, mergeUid);
      const keptBefore = await tx.players_v2.findUniqueOrThrow({
        where: { uid: keepUid },
        select: { first_name: true, last_name: true, nickname: true, photo_url: true, email_contact_status: true },
      });
      const record: RestoreRecord = {
        version: 1,
        mergedId: plan.mergeId,
        player: pack(player),
        dropped,
        moved: plan.moves,
        filled: Object.fromEntries(
          Object.entries(plan.fill).map(([field, after]) => [field, { before: keptBefore[field as Fillable], after }])
        ),
        json: json.map(({ id, payload, reverse_payload }) => ({ id, payload, reverse_payload })),
      };

      const undoUntil = new Date(Date.now() + UNDO_DAYS * 86_400_000);
      const { id: mergeId } = await tx.mcpPlayerMerge.create({
        data: {
          id: randomUUID(),
          league_id: leagueId,
          kept_uid: keepUid,
          merged_uid: mergeUid,
          kept_name: plan.keep.name,
          merged_name: plan.merge.name,
          restore_record: JSON.stringify(record),
          undo_until: undoUntil,
        },
        select: { id: true },
      });

      for (const [table, keys] of Object.entries(plan.drops)) await deleteRows(tx, table, keys);
      for (const link of PLAYER_LINKS) {
        const keys = plan.moves[linkId(link)];
        if (!keys?.length) continue;
        const [from, to] = link.holds === 'id' ? [plan.mergeId, plan.keepId] : [mergeUid, keepUid];
        if ((await repoint(tx, link, keys, from, to)) !== keys.length) throw changedMeanwhile();
      }
      for (const row of json) {
        await writeJsonRow(tx, {
          id: row.id,
          payload: replaceUid(row.payload, mergeUid, keepUid),
          reverse_payload: replaceUid(row.reverse_payload, mergeUid, keepUid),
        });
      }
      await setPlayerFields(tx, keepUid, plan.fill);
      await deleteRows(tx, 'players_v2', [plan.mergeId]);

      const changeId = await recordChanges(tx, leagueId, actor, [
        {
          kind: PLAYER_MERGE_KIND,
          target: mergeId,
          before: null,
          after: logValue({ uid: keepUid, name: plan.keep.name }, { uid: mergeUid, name: plan.merge.name }),
        },
      ]);
      return { mergeId, changeId, undoUntil, kept: plan.keep.name, merged: plan.merge.name };
    }, TRANSACTION)
  );
  await refreshPages(leagueId);
  await clearExpiredMerges();
  return result;
}

// ------------------------------------------------------------- undoing

interface UndoPlan {
  keptId: number;
  record: RestoreRecord;
  kept: { uid: string; name: string };
  merged: { uid: string; name: string };
  /** Rows per link that still point at the kept player, so go back. */
  back: Record<string, number>;
  /** Rows that disappeared on their own since. */
  gone: number;
  /** Games of the kept player that stay: their own, and those played since. */
  gamesThatStay: number;
  restoresLogin: boolean;
  /** Filled-in fields that are emptied again, and those changed since, which stay. */
  emptied: Fillable[];
  undoUntil: Date;
  fingerprint: string;
}

async function planUndo(db: Db, leagueId: number, mergeId: string): Promise<UndoPlan> {
  const row = await db.mcpPlayerMerge.findFirst({ where: { id: mergeId, league_id: leagueId } });
  if (!row) throw new ServiceError('There is no such merge in this league.', 404);
  if (row.undone_at) throw new ServiceError('This merge was already undone.', 409);
  if (!row.restore_record || row.undo_until <= new Date()) {
    throw new ServiceError(`A merge can be undone for ${UNDO_DAYS} days. After that the details needed for it are deleted.`, 409);
  }
  const record = JSON.parse(row.restore_record) as RestoreRecord;
  const kept = await db.players_v2.findFirst({
    where: { uid: row.kept_uid, league_id: leagueId },
    select: { id: true, uid: true, first_name: true, last_name: true, nickname: true, photo_url: true, email_contact_status: true },
  });
  if (!kept) {
    const later = await db.mcpPlayerMerge.findFirst({
      where: { league_id: leagueId, merged_uid: row.kept_uid, undone_at: null },
      orderBy: { created_at: 'desc' },
      select: { kept_name: true },
    });
    throw new ServiceError(
      later
        ? `${row.kept_name} was itself merged into ${later.kept_name} later. Undo that merge first.`
        : `${row.kept_name} no longer exists, so the merge cannot be undone.`,
      409
    );
  }

  const { email } = record.player as { email?: string | null };
  const taken = await db.players_v2.findFirst({
    where: {
      OR: [
        { id: record.mergedId },
        { uid: row.merged_uid },
        ...(email ? [{ email, league_id: leagueId }] : []),
      ],
    },
    select: { id: true, uid: true },
  });
  if (taken) {
    throw new ServiceError(
      taken.id === record.mergedId || taken.uid === row.merged_uid
        ? `The place of ${row.merged_name} in the database is in use again, so the merge cannot be undone.`
        : `Another player now signs in with the login ${row.merged_name} had, so the merge cannot be undone cleanly. The owner can ask Open Bar League support.`,
      409
    );
  }

  const back: UndoPlan['back'] = {};
  let gone = 0;
  for (const link of PLAYER_LINKS) {
    const keys = record.moved[linkId(link)];
    if (!keys?.length) continue;
    const present = await stillThere(db, link, keys, link.holds === 'id' ? kept.id : kept.uid);
    if (present !== keys.length && link.record) {
      throw new ServiceError(
        `Part of what moved from ${row.merged_name} was changed or deleted since the merge (for example a game that was reopened, or a badge that was removed), so it can no longer be put back as it was. Nothing was changed.`,
        409
      );
    }
    back[linkId(link)] = present;
    gone += keys.length - present;
  }

  const games = await db.appearances.count({ where: { player_id: kept.id } });
  const emptied = (Object.keys(record.filled) as Fillable[]).filter((f) => kept[f] === record.filled[f]!.after);
  const { password_hash } = record.player as { password_hash?: string | null };
  return {
    keptId: kept.id,
    record,
    kept: { uid: kept.uid, name: playerName(kept) },
    merged: { uid: row.merged_uid, name: row.merged_name },
    back,
    gone,
    gamesThatStay: games - (back['appearances.player_id'] ?? 0),
    restoresLogin: !!(email || password_hash),
    emptied,
    undoUntil: row.undo_until,
    fingerprint: createHash('sha256').update(JSON.stringify([row.id, back, games, emptied])).digest('hex'),
  };
}

export interface UndoPreview {
  kept: { uid: string; name: string };
  merged: { uid: string; name: string };
  movesBack: string[];
  /** What the merge dropped and the undo gives back, as a count per kind. */
  givesBack: { badges: number; reviews: number };
  gone: number;
  gamesThatStay: number;
  restoresLogin: boolean;
  empties: ('name' | 'nickname' | 'photo')[];
  undoUntil: Date;
  fingerprint: string;
}

export async function previewUndo(leagueId: number, mergeId: string): Promise<UndoPreview> {
  const plan = await withoutDetails('Planning an undo', () => planUndo(prisma, leagueId, mergeId));
  return {
    kept: plan.kept,
    merged: plan.merged,
    movesBack: describeMoves(plan.back),
    givesBack: {
      badges: plan.record.dropped.player_badges?.length ?? 0,
      reviews: plan.record.dropped.player_reviews?.length ?? 0,
    },
    gone: plan.gone,
    gamesThatStay: plan.gamesThatStay,
    restoresLogin: plan.restoresLogin,
    empties: [
      ...(plan.emptied.some((f) => f.endsWith('_name')) ? (['name'] as const) : []),
      ...(plan.emptied.includes('nickname') ? (['nickname'] as const) : []),
      ...(plan.emptied.includes('photo_url') ? (['photo'] as const) : []),
    ],
    undoUntil: plan.undoUntil,
    fingerprint: plan.fingerprint,
  };
}

/**
 * Puts the duplicate back with everything that moved or was dropped. Whatever the
 * kept player got after the merge stays with the kept player. If the history
 * can't be put back as it was, it is refused and nothing changes.
 */
export async function undoMerge(
  leagueId: number,
  { mergeId, fingerprint }: { mergeId: string; fingerprint?: string },
  actor: ChangeActor
) {
  const result = await withoutDetails('Undoing a player merge', async () => {
    // Outside the transaction, so that its first step is the lock and it then reads the latest state
    const row = await prisma.mcpPlayerMerge.findFirst({
      where: { id: mergeId, league_id: leagueId },
      select: { kept_uid: true },
    });
    return prisma.$transaction(async (tx) => {
      if (row) await lockPlayers(tx, [row.kept_uid]);
      const plan = await planUndo(tx, leagueId, mergeId);
      if (fingerprint !== undefined && plan.fingerprint !== fingerprint) {
        throw new ServiceError('Something about this player changed in the meantime, so nothing was undone.', 409);
      }
      const { record, kept, merged } = plan;

      // Of two undos at the same time, only one gets past this. The private part goes at once.
      const { count: claimed } = await tx.mcpPlayerMerge.updateMany({
        where: { id: mergeId, undone_at: null, restore_record: { not: null } },
        data: { undone_at: new Date(), restore_record: null },
      });
      if (claimed !== 1) throw new ServiceError('This merge was already undone.', 409);

      try {
        await insertRow(tx, 'players_v2', record.player);
        for (const [table, rows] of Object.entries(record.dropped)) {
          for (const dropped of rows) await insertRow(tx, table, dropped);
        }
      } catch (error) {
        // The database refused a row: its place is taken, or what it belongs to is gone
        if (!/^P20(02|03|10)/.test(errorCode(error))) throw error;
        throw new ServiceError(
          `Something ${merged.name} had can no longer be put back as it was, so the merge cannot be undone. Nothing was changed. The owner can ask Open Bar League support.`,
          409
        );
      }
      for (const link of PLAYER_LINKS) {
        const keys = record.moved[linkId(link)];
        if (!keys?.length) continue;
        const [from, to] = link.holds === 'id' ? [plan.keptId, record.mergedId] : [kept.uid, merged.uid];
        if ((await repoint(tx, link, keys, from, to)) !== plan.back[linkId(link)]) {
          throw new ServiceError('Something about this player changed in the meantime, so nothing was undone.', 409);
        }
      }
      const current = new Map(
        (record.json.length ? await jsonRowsWith(tx, kept.uid) : []).map((row) => [row.id, row])
      );
      for (const before of record.json) {
        const now = current.get(before.id);
        const unchanged =
          now?.payload === replaceUid(before.payload, merged.uid, kept.uid) &&
          now?.reverse_payload === replaceUid(before.reverse_payload, merged.uid, kept.uid);
        if (unchanged) await writeJsonRow(tx, before);
      }
      await setPlayerFields(
        tx,
        kept.uid,
        Object.fromEntries(plan.emptied.map((field) => [field, record.filled[field]!.before]))
      );

      const changeId = await recordChanges(tx, leagueId, actor, [
        { kind: PLAYER_MERGE_KIND, target: mergeId, before: logValue(kept, merged), after: null },
      ]);
      return { changeId, kept: kept.name, merged: merged.name };
    }, TRANSACTION);
  });
  await refreshPages(leagueId);
  await clearExpiredMerges();
  return result;
}

// ------------------------------------------------------------- afterwards

/** Everything is saved by now, so a cache problem must not look like a failed save. */
async function refreshPages(leagueId: number) {
  for (const refresh of [revalidatePlayersCache, () => revalidateRankingsCache(leagueId), revalidateBadgesCache]) {
    try {
      await refresh();
    } catch (error) {
      console.error('Some pages keep showing the old players for a while:', error);
    }
  }
}

/**
 * Deletes the private part of merges that can no longer be undone. server.mts
 * does the same once a day, so it also happens when nobody merges anything.
 */
export async function clearExpiredMerges() {
  try {
    await prisma.mcpPlayerMerge.updateMany({
      where: { undo_until: { lte: new Date() }, restore_record: { not: null } },
      data: { restore_record: null },
    });
  } catch (error) {
    console.error(`Could not clear old merge records (${errorCode(error)})`);
  }
}
