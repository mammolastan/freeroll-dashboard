/** What a player can say about a night. Used by the feedback page and the server. */

export const COMMENT_MAX = 250;

/**
 * `key` is what is stored, so never change one. Which wording the player saw
 * follows from the rating: 4 or 5 stars is praise, fewer is a problem.
 */
export const FEEDBACK_TOPICS = [
  { key: 'venue', good: 'Venue', bad: 'Venue problems' },
  { key: 'host', good: 'Host / dealer', bad: 'Host / dealer issues' },
  { key: 'structure', good: 'Structure / blinds', bad: 'Blinds too fast or slow' },
  { key: 'players', good: 'Players', bad: 'Player behavior' },
  { key: 'food', good: 'Food & drink', bad: 'Food & drink problems' },
] as const;

export type FeedbackTopic = (typeof FEEDBACK_TOPICS)[number]['key'];

export const isGoodRating = (rating: number) => rating >= 4;

export const isRating = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5;
