import { z } from 'zod';
import { adminPageLink } from '@/lib/mcp/admin-pages';
import { ChangeContext, registerChangeKind } from '@/lib/mcp/changes';
import {
  assistantActor,
  ChangeInputError,
  plural,
  refusedIfRulesSayNo,
  RISK_TEXT,
  waitForOwner,
} from '@/lib/mcp/setup-changes';
import { changeSeasonTags, gameName, readTags, SeasonTag, tagProblems } from '@/lib/services/game-seasons';

/**
 * Games missing a season, fixed through the assistant: adds games the owner chose
 * to seasons that cover their date, or takes out a game it added that way. Moving
 * a game, or taking out any other season, stays on the Tournaments page.
 */

export const SEASON_TAGS_KIND = 'season_tags';
const MAX_TAGS = 50;
const id = z.int().positive().max(2_147_483_647);

export const seasonTagInput = z.object({
  action: z
    .enum(['add', 'remove'])
    .describe('add: put games in a season they are missing. remove: take out a season that was added with this tool.'),
  games: z
    .array(
      z.object({
        gameId: id.describe('The gameId from the missing_season_tags check.'),
        seasonId: id.describe('The id of the season, from missingSeasons of that game.'),
      })
    )
    .min(1)
    .max(MAX_TAGS)
    .describe('Only games the owner saw by date and venue and chose. A game missing two seasons is listed twice, once for each.'),
});
type Input = z.infer<typeof seasonTagInput>;
type Payload = { action: Input['action']; tags: SeasonTag[] };

const list = (names: string[]) => names.map((name) => `"${name}"`).join(', ');

export async function proposeSeasonTags(context: ChangeContext, { action, games: tags }: Input) {
  const { league } = context;
  const found = await readTags(league.id, tags);
  const problems = tagProblems(action, tags, found);
  if (problems.length) {
    throw new ChangeInputError(
      `Not proposed. ${problems.join(' ')} The owner can change any game's seasons on the Tournaments page: ${adminPageLink(league, 'tournaments').url} (search for the game's date, open the game, tick or untick the season under Competition Periods and click Save Changes).`
    );
  }

  // Oldest first, one line per game
  const games = [...found.games.values()].map((game) => {
    const seasons = tags.filter((tag) => tag.gameId === game.id).map((tag) => found.seasons.get(tag.seasonId)!);
    // Overlapping seasons of one type: allowed, but the owner should know
    const sameType = seasons.filter(
      (season) =>
        seasons.some((s) => s.id !== season.id && s.period_type === season.period_type) ||
        game.game_periods.some((p) => p.competition_periods.period_type === season.period_type)
    );
    return { game, seasons, countsTwice: action === 'add' && sameType.length > 0 };
  });
  const seasonNames = list([...found.seasons.values()].map((season) => season.name));
  const twice = games.filter((g) => g.countsTwice);
  const n = games.length;
  const add = action === 'add';

  const affects = add
    ? `The rankings of ${seasonNames} will include ${n === 1 ? 'this game' : 'these games'}, so players' totals and places there can change. The games' own results and points stay as they are.`
    : `The rankings of ${seasonNames} will leave ${n === 1 ? 'this game' : 'these games'} out again, so players' totals and places there can change. The games' own results and points stay as they are. The cleanup report will list ${n === 1 ? 'it' : 'them'} as missing a season again.`;

  const payload: Payload = { action, tags: tags.map(({ gameId, seasonId }) => ({ gameId, seasonId })) };
  return waitForOwner(context, SEASON_TAGS_KIND, payload, 'medium', {
    summary: [
      add ? `Add ${plural(n, 'game')} to the season played in:` : `Take ${plural(n, 'game')} out of a season:`,
      `${games.map(({ game, seasons }) => `${gameName(game)}: ${list(seasons.map((s) => s.name))}`).join('; ')}.`,
      affects,
      twice.length > 0 &&
        `Careful: ${twice.map(({ game }) => gameName(game)).join('; ')} will count in two seasons of the same type, because their dates overlap.`,
      add && 'Only the games listed here are added. If one was left out on purpose, such as a charity game, say so and it stays out.',
      add && 'This can be taken back here in the chat.',
      RISK_TEXT.medium,
    ]
      .filter(Boolean)
      .join(' '),
    games: games.map(({ game, seasons }) => ({
      gameId: game.id,
      game: gameName(game),
      [add ? 'joins' : 'leaves']: seasons.map((s) => ({ id: s.id, name: s.name, type: s.period_type })),
    })),
    affects,
    risk: 'medium',
  });
}

registerChangeKind<Payload>(SEASON_TAGS_KIND, {
  // The games as the owner saw them, all their seasons, and the seasons in question
  async currentValues({ league }, { tags }) {
    const { games, seasons } = await readTags(league.id, tags);
    return {
      games: [...games.values()].map((game) => [
        game.id,
        gameName(game),
        game.game_periods.map((p) => [p.period_id, p.assigned_by]),
      ]),
      seasons: [...seasons.values()],
    };
  },

  async apply(context, { action, tags }, changeId) {
    await refusedIfRulesSayNo(() =>
      changeSeasonTags(context.league.id, action, tags, assistantActor(context, changeId))
    );
    return {
      [action === 'add' ? 'added' : 'removed']: tags,
      nextStep: `Tell the owner ${action === 'add' ? 'which games were added to which season' : 'which games were taken out'}, and that the rankings now follow. The change is in the league change log (list_recent_changes).${
        action === 'add' ? ' To take one back, use propose_season_tag_fix with action remove.' : ''
      }`,
    };
  },
});
