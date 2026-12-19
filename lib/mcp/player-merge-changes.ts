import { z } from 'zod';
import { ChangeContext, registerChangeKind } from '@/lib/mcp/changes';
import { findLeaguePlayer } from '@/lib/mcp/players';
import { assistantActor, ChangeInputError, plural, quoted, refusedIfRulesSayNo, waitForOwner } from '@/lib/mcp/setup-changes';
import { ServiceError } from '@/lib/services/errors';
import {
  mergePlayers,
  MergePreview,
  MergeSide,
  PLAYER_MERGE_KIND,
  previewMerge,
  previewUndo,
  undoMerge,
  UNDO_DAYS,
} from '@/lib/services/player-merge';

/**
 * Merging two players who are one person, and undoing it. High risk, and the one
 * exception to "high risk is done on the admin pages": no admin page can merge.
 * One pair per proposal, so the owner says yes to exactly that pair.
 *
 * Only names, nicknames, photos, badges, games and whether there is a login come
 * out of the service. Never an email address or phone number.
 */

const uid = (what: string) => z.string().trim().min(1).max(50).describe(what);

export const playerMergeInput = z.object({
  keep_uid: uid('The uid of the player who stays, from find_players or the duplicate players check.'),
  merge_uid: uid('The uid of the duplicate, who is merged into the other one and disappears.'),
});
type MergeInput = z.infer<typeof playerMergeInput>;

export const mergeUndoInput = z.object({
  merge_id: z
    .string()
    .trim()
    .min(1)
    .max(36)
    .describe('The mergeId that apply_change gave for the merge, also in list_recent_changes.'),
});
type UndoInput = z.infer<typeof mergeUndoInput>;

const longDate = (day: string) =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(day));
const list = (items: string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/** A rule that refuses the merge: the assistant gets the reason to tell the owner. */
async function orNotProposed<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ServiceError) throw new ChangeInputError(`Not proposed. ${error.message}`);
    throw error;
  }
}

/** Two players often have the same name, so each is always named with their games. */
const gamesText = (p: MergeSide) =>
  p.games === 0
    ? 'no games'
    : p.games === 1
      ? `1 game, on ${longDate(p.firstGame!)}`
      : `${p.games} games, from ${longDate(p.firstGame!)} to ${longDate(p.lastGame!)}`;
const sideText = (p: MergeSide, hasPhoto: boolean) =>
  `${p.name}, nickname ${quoted(p.nickname)}, ${hasPhoto ? 'with a photo' : 'no photo'}, ${gamesText(p)}, ${plural(p.badges.length, 'badge')}, ${p.hasLogin ? 'has a login' : 'no login'}`;

function droppedText({ droppedBadges, droppedReviews, droppedReactions }: MergePreview): string[] {
  const { aboutThemselves, alreadyReviewed } = droppedReviews;
  return [
    ...droppedBadges.map((b) => `the badge "${b.name}" earned on ${longDate(b.earnedOn)} (${b.because})`),
    ...(aboutThemselves ? [`${plural(aboutThemselves, 'review')} the two wrote about each other`] : []),
    ...(alreadyReviewed
      ? [`${plural(alreadyReviewed, 'review')} where the same person reviewed both, or both reviewed the same person`]
      : []),
    ...(droppedReactions ? [`${plural(droppedReactions, 'feed reaction')} both gave to the same message`] : []),
  ];
}

export async function proposePlayerMerge(context: ChangeContext, { keep_uid, merge_uid }: MergeInput) {
  const { league } = context;
  const preview = await orNotProposed(() => previewMerge(league.id, keep_uid, merge_uid));
  const { keep, merge, suggestion } = preview;
  const [keepPhoto, mergePhoto] = (
    await Promise.all([findLeaguePlayer(league, keep_uid), findLeaguePlayer(league, merge_uid)])
  ).map((player) => player?.photoUrl ?? null);

  const dropped = droppedText(preview);
  const suggestsOther = suggestion.uid !== keep.uid;
  const logins = merge.hasLogin
    ? `Both have a login: the duplicate's login stops working at once, also on devices where they are signed in. The kept player signs in as before.`
    : keep.hasLogin
      ? 'The kept player signs in as before.'
      : 'Neither has a login.';
  const filled = preview.fills.map((field) =>
    field === 'name' ? `name (it becomes ${quoted(preview.nameAfter)})` : field
  );
  const points =
    'Points already earned do not change. The points and games of both are added together in the rankings, so places can shift, also in past seasons.';
  const howToUndo = `It can be undone here in the chat for ${UNDO_DAYS} days (propose_merge_undo). After that it is permanent.`;

  return waitForOwner(
    context,
    PLAYER_MERGE_KIND,
    { keep_uid, merge_uid, fingerprint: preview.fingerprint },
    'high',
    {
      summary: [
        `Merge two players of ${league.name} into one.`,
        `KEEP: ${sideText(keep, !!keepPhoto)}.`,
        `MERGE AND REMOVE: ${sideText(merge, !!mergePhoto)}.`,
        preview.moves.length
          ? `Moves to the kept player: ${list(preview.moves)}.`
          : 'The duplicate has nothing to move.',
        dropped.length ? `Dropped, because the kept player cannot have it twice: ${list(dropped)}.` : 'Nothing is dropped.',
        filled.length
          ? `Filled in on the kept player from the duplicate, because it is empty there: ${list(filled)}.`
          : "The kept player's name, nickname and photo stay as they are.",
        "The kept player's email, password, phone number and text message choice stay exactly as they are. Those of the duplicate are not copied.",
        logins,
        points,
        howToUndo,
        suggestsOther
          ? `Suggestion: keep the other one instead. ${suggestion.reason}`
          : `Keeping this one is also the suggestion. ${suggestion.reason}`,
        'High risk: it moves the whole history of a player. Say yes only if you are sure these two are the same person.',
      ].join(' '),
      keep: { ...keep, photoUrl: keepPhoto },
      merge: { ...merge, photoUrl: mergePhoto },
      moves: preview.moves,
      dropped,
      filledIn: filled,
      suggestedToKeep: {
        ...suggestion,
        ...(suggestsOther && {
          note: 'Tell the owner. If they agree, propose again with keep_uid and merge_uid swapped.',
        }),
      },
      howToUndo,
      risk: 'high',
    }
  );
}

/** The fingerprint now, or why the merge is no longer possible: both differ from what was proposed. */
async function nowOrWhyNot(preview: () => Promise<{ fingerprint: string }>) {
  try {
    return (await preview()).fingerprint;
  } catch (error) {
    if (error instanceof ServiceError) return { refused: error.message };
    throw error;
  }
}

registerChangeKind<MergeInput & { fingerprint: string }>(PLAYER_MERGE_KIND, {
  // Only these two players and what hangs on them, so other pairs don't make it stale
  currentValues: ({ league }, { keep_uid, merge_uid }) =>
    nowOrWhyNot(() => previewMerge(league.id, keep_uid, merge_uid)),

  async apply(context, { keep_uid, merge_uid, fingerprint }, changeId) {
    // Checked once more inside the transaction that merges
    const { mergeId, kept, merged, undoUntil } = await refusedIfRulesSayNo(() =>
      mergePlayers(
        context.league.id,
        { keepUid: keep_uid, mergeUid: merge_uid, fingerprint },
        assistantActor(context, changeId)
      )
    );
    return {
      merged: { mergeId, into: { uid: keep_uid, name: kept }, removed: { uid: merge_uid, name: merged } },
      canBeUndoneUntil: undoUntil.toISOString().slice(0, 10),
      nextStep:
        'Tell the owner the two players are now one, and until when it can be undone (propose_merge_undo with this mergeId). It is in the league change log (list_recent_changes). A browser that already had a page open may show the old players until it is refreshed.',
    };
  },
});

// ---------------------------------------------------------------- undoing one

const MERGE_UNDO_KIND = 'player_merge_undo';

export async function proposeMergeUndo(context: ChangeContext, { merge_id }: UndoInput) {
  const { league } = context;
  const preview = await orNotProposed(() => previewUndo(league.id, merge_id));
  const { kept, merged, givesBack, gone, gamesThatStay, empties } = preview;
  const restored = [
    ...(givesBack.badges ? [plural(givesBack.badges, 'badge')] : []),
    ...(givesBack.reviews ? [plural(givesBack.reviews, 'review')] : []),
  ];
  return waitForOwner(context, MERGE_UNDO_KIND, { merge_id, fingerprint: preview.fingerprint }, 'high', {
    summary: [
      `Undo the merge of ${merged.name} into ${kept.name} in ${league.name}.`,
      `${merged.name} comes back as a separate player, exactly as before the merge.`,
      preview.movesBack.length ? `Goes back to them: ${list(preview.movesBack)}.` : 'There is nothing to move back.',
      restored.length ? `They also get back what the merge dropped: ${list(restored)}.` : '',
      `${kept.name} keeps everything else, including anything added after the merge: ${plural(gamesThatStay, 'game')}.`,
      empties.length ? `The ${list(empties)} that came from ${merged.name} is taken off ${kept.name} again.` : '',
      gone
        ? `${plural(gone, 'small item')}, such as a withdrawn review or an old device, no longer exist${gone === 1 ? 's' : ''} and will not come back.`
        : '',
      preview.restoresLogin ? `The login of ${merged.name} works again.` : '',
      'Points already earned do not change; the rankings count the two separately again.',
      'High risk: it moves the history of a player. If it turns out wrong, the two can be merged again.',
    ]
      .filter(Boolean)
      .join(' '),
    kept,
    comesBack: merged,
    movesBack: preview.movesBack,
    risk: 'high',
  });
}

registerChangeKind<UndoInput & { fingerprint: string }>(MERGE_UNDO_KIND, {
  currentValues: ({ league }, { merge_id }) => nowOrWhyNot(() => previewUndo(league.id, merge_id)),

  async apply(context, { merge_id, fingerprint }, changeId) {
    const { kept, merged } = await refusedIfRulesSayNo(() =>
      undoMerge(context.league.id, { mergeId: merge_id, fingerprint }, assistantActor(context, changeId))
    );
    return {
      undone: { mergeId: merge_id, kept, cameBack: merged },
      nextStep:
        'Tell the owner the two are separate players again. It is in the league change log (list_recent_changes).',
    };
  },
});
