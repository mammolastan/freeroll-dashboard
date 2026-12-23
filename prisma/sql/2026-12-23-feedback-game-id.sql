-- Feedback belongs to a game, not only to a tournament.
--
-- NOT RUN AUTOMATICALLY. Run this once against the database BEFORE deploying the
-- code that uses it: the new code reads game_id with every feedback row. The code
-- that is live now doesn't notice the change.
--
-- Old rows of tournament_drafts are cleaned up now and then. The game stays, so
-- without this the feedback of that night would no longer be shown.
--
-- game_id is empty while a tournament is reopened: that deletes its game, and
-- finalizing it again makes a new one with another id. That is also why
-- tournament_draft_id stays: it finds the rows again, and keeps a player from
-- getting a second email after a correction.
--
-- To undo, first deploy code that doesn't use it, then:
--   ALTER TABLE feedback_game DROP FOREIGN KEY fk_feedback_game_game, DROP COLUMN game_id;

ALTER TABLE `feedback_game`
    ADD COLUMN `game_id` INTEGER NULL AFTER `league_id`,
    ADD INDEX `idx_feedback_game_game`(`game_id`),
    ADD CONSTRAINT `fk_feedback_game_game` FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- The rows so far. Run this one again after deploying, for emails sent in between.
UPDATE `feedback_game` f
JOIN `games` g ON g.`tournament_draft_id` = f.`tournament_draft_id`
SET f.`game_id` = g.`id`
WHERE f.`game_id` IS NULL;
