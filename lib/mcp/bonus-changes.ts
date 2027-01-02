import { z } from 'zod';
import { ChangeContext, registerChangeKind } from '@/lib/mcp/changes';
import {
  assistantActor,
  ChangeInputError,
  plural,
  quoted,
  refusedIfRulesSayNo,
  RISK_TEXT,
  waitForOwner,
} from '@/lib/mcp/setup-changes';
import { ServiceError } from '@/lib/services/errors';
import {
  BonusGame,
  BonusRequest,
  GAME_BONUS_KIND,
  gameLabel,
  giveBonus,
  Person,
  planBonus,
  planTakeBack,
  takeBackBonus,
} from '@/lib/services/game-bonuses';

/**
 * Bonus points in finalized games through the assistant: for everyone in the
 * games or for chosen players, in each game or only once per player. Medium
 * risk, because it changes rankings but can be taken back as a whole.
 */

const MAX_GAMES = 20;
const MAX_POINTS = 10_000;

export const bonusInput = z.object({
  gameIds: z
    .array(z.int().positive().max(2_147_483_647))
    .min(1)
    .max(MAX_GAMES)
    .describe('The gameId of each game, from list_games.'),
  points: z.int().min(1).max(MAX_POINTS).describe('How many points each player gets.'),
  playerUids: z
    .array(z.string().trim().min(1).max(50))
    .min(1)
    .max(200)
    .optional()
    .describe('Only these players, by uid from get_game or find_players. Leave out for everyone who played.'),
  once: z
    .boolean()
    .describe(
      'true: each player gets the points one time, also if they played in several of these games ("only once"). false: in every one of these games they played. If the owner names several games and did not say, ask.'
    ),
  skipIfAlreadyBonus: z
    .boolean()
    .optional()
    .describe(
      'true: leave out players who already have a bonus, from the game itself or given before (with once: in any of these games). false: give the points on top. Left out, it is the same as once. Bonuses earned in the game, such as a bounty, never count as already having one.'
    ),
});

const request = ({ gameIds, points, playerUids, once, skipIfAlreadyBonus }: z.infer<typeof bonusInput>): BonusRequest => ({
  gameIds: [...new Set(gameIds)],
  points,
  ...(playerUids && { playerUids: [...new Set(playerUids)] }),
  once,
  skipIfAlreadyBonus: skipIfAlreadyBonus ?? once,
});

/** A rule that refuses a proposal is something the assistant can explain or fix. */
async function notProposedIfRulesSayNo<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ServiceError) throw new ChangeInputError(`Not proposed. ${error.message}`);
    throw error;
  }
}

const points = (n: number) => plural(n, 'bonus point');
const nameOf = ({ name, nickname }: Person) => `${name}${nickname ? ` ("${nickname}")` : ''}`;
const MAX_NAMES = 10;
const names = (people: Person[]) =>
  people.length > MAX_NAMES
    ? `${people.slice(0, MAX_NAMES).map(nameOf).join(', ')} and ${people.length - MAX_NAMES} more`
    : people.map(nameOf).join(', ');

/** "9 players who already have 5 bonus points from ...", one part for each game and amount. */
function already(bonuses: { person: Person; game: BonusGame; has: number }[], wanted: number) {
  const groups = new Map<string, typeof bonuses>();
  for (const bonus of bonuses) {
    const key = `${bonus.game.id} ${bonus.has}`;
    groups.set(key, [...(groups.get(key) ?? []), bonus]);
  }
  return [...groups.values()]
    .map(([first, ...rest]) => {
      const people = [first, ...rest].map((bonus) => bonus.person);
      const less = first.has < wanted ? `, which is less than ${wanted}` : '';
      return `${plural(people.length, 'player')} with ${points(first.has)} in the game of ${gameLabel(first.game)}${less} (${names(people)})`;
    })
    .join('; ');
}

const seasonsOf = (games: BonusGame[], leagueId: number) => [
  ...new Set(
    games.flatMap((game) =>
      game.game_periods.map((p) => p.competition_periods).filter((s) => s.league_id === leagueId).map((s) => s.name)
    )
  ),
];

function whatItAffects(games: BonusGame[], leagueId: number) {
  const seasons = seasonsOf(games, leagueId);
  return `Players' totals change on the game pages and in their stats, and places can change in the rankings${
    seasons.length ? `, including ${seasons.map(quoted).join(', ')}` : ''
  }.`;
}

export async function proposeBonus(context: ChangeContext, input: z.infer<typeof bonusInput>) {
  const { league } = context;
  const payload = request(input);
  const plan = await notProposedIfRulesSayNo(() => planBonus(league.id, payload));
  const games = plan.games.filter(({ players }) => players.length > 0);
  const skipped = plan.skipped.length > 0 && already(plan.skipped, payload.points);
  if (games.length === 0) {
    throw new ChangeInputError(
      skipped
        ? `Not proposed. Nobody is left: all of them already have a bonus: ${skipped}. If the owner wants to give the points on top, use skipIfAlreadyBonus false.`
        : 'Not proposed. Nobody played in these games.'
    );
  }

  const count = games.reduce((total, { players }) => total + players.length, 0);
  const people = new Set(games.flatMap(({ players }) => players.map((p) => p.uid))).size;
  const several = payload.gameIds.length > 1;
  const affects = whatItAffects(games.map(({ game }) => game), league.id);
  return waitForOwner(context, GAME_BONUS_KIND, payload, 'medium', {
    summary: [
      `Give ${points(payload.points)} to ${plural(people, 'player')}${several ? (payload.once ? ', once each' : ', for each of these games they played') : ''}. That is ${plural(count * payload.points, 'point')} in total.`,
      `${games.map(({ game, players }) => `In the game of ${gameLabel(game)}: ${plural(players.length, 'player')} (${names(players)})`).join('; ')}.`,
      plan.inSeveral.length > 0 &&
        `Played in more than one of these games and get the points only in the newest: ${names(plan.inSeveral)}.`,
      skipped && `Left out, because they already have a bonus: ${skipped}.`,
      plan.onTop.length > 0 && `Careful: these points come on top of a bonus that is already there: ${already(plan.onTop, 0)}.`,
      affects,
      'They show on the game page as "Bonus points", and stay if the game is reopened and finalized again. They can be taken back here in the chat.',
      RISK_TEXT.medium,
    ]
      .filter(Boolean)
      .join(' '),
    games: games.map(({ game, players }) => ({ gameId: game.id, game: gameLabel(game), players: players.map(nameOf) })),
    leftOut: plan.skipped.map(({ person, game, has }) => ({ player: nameOf(person), has, game: gameLabel(game) })),
    affects,
    risk: 'medium',
  });
}

registerChangeKind<BonusRequest>(GAME_BONUS_KIND, {
  // Exactly who gets what, and the bonuses they have now, as the owner saw it
  async currentValues({ league }, payload) {
    try {
      const plan = await planBonus(league.id, payload);
      const bonuses = (list: typeof plan.skipped) => list.map(({ person, game, has }) => [person.uid, game.id, has]);
      return {
        games: plan.games.map(({ game, players }) => [game.id, gameLabel(game), seasonsOf([game], league.id), players]),
        skipped: bonuses(plan.skipped),
        onTop: bonuses(plan.onTop),
      };
    } catch (error) {
      if (error instanceof ServiceError) return null; // such as a game that was reopened meanwhile
      throw error;
    }
  },

  async apply(context, payload, changeId) {
    const plan = await refusedIfRulesSayNo(() => giveBonus(context.league.id, payload, assistantActor(context, changeId)));
    return {
      given: plan.games
        .filter(({ players }) => players.length > 0)
        .map(({ game, players }) => ({ gameId: game.id, game: gameLabel(game), points: payload.points, players: players.length })),
      nextStep:
        'Tell the owner the points were given, and that the rankings now follow. To take them back, use propose_bonus_points_undo with this changeId, which list_recent_changes also shows.',
    };
  },
});

// ---------------------------------------------------------------- taking back

const UNDO_KIND = 'game_bonus_undo';

export const bonusUndoInput = z.object({
  changeId: z
    .string()
    .trim()
    .min(1)
    .max(36)
    .describe('The changeId of the change that gave the points, from list_recent_changes.'),
});
type Undo = z.infer<typeof bonusUndoInput>;

export async function proposeBonusUndo(context: ChangeContext, { changeId }: Undo) {
  const { league } = context;
  const { games, gone } = await notProposedIfRulesSayNo(() => planTakeBack(league.id, changeId));
  const people = new Set(games.flatMap(({ awards }) => awards.map((a) => a.person.uid))).size;
  const affects = whatItAffects(games.map(({ game }) => game), league.id);
  const payload: Undo = { changeId };
  return waitForOwner(context, UNDO_KIND, payload, 'medium', {
    summary: [
      `Take back ${points(games[0].given.points)} from ${plural(people, 'player')}.`,
      `${games.map(({ game, awards }) => `In the game of ${gameLabel(game)}: ${plural(awards.length, 'player')} (${names(awards.map((a) => a.person))})`).join('; ')}.`,
      gone > 0 && `${gone} of the bonuses given then ${gone === 1 ? 'is' : 'are'} no longer there, for example because a result was deleted.`,
      'Other bonuses stay.',
      affects,
      RISK_TEXT.medium,
    ]
      .filter(Boolean)
      .join(' '),
    games: games.map(({ game, awards }) => ({
      gameId: game.id,
      game: gameLabel(game),
      players: awards.map(({ person }) => nameOf(person)),
    })),
    affects,
    risk: 'medium',
  });
}

registerChangeKind<Undo>(UNDO_KIND, {
  async currentValues({ league }, { changeId }) {
    try {
      const { games } = await planTakeBack(league.id, changeId);
      return games.map(({ game, awards }) => [game.id, gameLabel(game), awards.map(({ person }) => person)]);
    } catch (error) {
      if (error instanceof ServiceError) return null;
      throw error;
    }
  },

  async apply(context, payload, changeId) {
    const { games } = await refusedIfRulesSayNo(() =>
      takeBackBonus(context.league.id, payload.changeId, assistantActor(context, changeId))
    );
    return {
      takenBack: games.map(({ game, given, awards }) => ({ gameId: game.id, game: gameLabel(game), points: given.points, players: awards.length })),
      nextStep: 'Tell the owner the points were taken back, and that the rankings now follow.',
    };
  },
});
