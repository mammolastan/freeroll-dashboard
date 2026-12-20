-- Result emails with feedback: the players' answers, and who wants no emails.
--
-- NOT RUN AUTOMATICALLY. Run this once against the database BEFORE deploying the
-- code that uses it. The order matters: the new code reads email_contact_status
-- with every player, so without the column, pages that load players fail. The
-- code that is live now doesn't notice either change.
--
-- It creates one new table and adds one empty column to players_v2. No existing
-- value is changed, and no email is sent.
--
-- email_contact_status is about optional emails only, never password resets:
--   NULL   never chose: gets them
--   'in'   chose to get them
--   'out'  unsubscribed: gets none
--
-- tournament_draft_id and player_uid are deliberately not foreign keys: reopening
-- a tournament deletes its game and its new players, and must not fail on this.
--
-- To undo, first deploy code that doesn't use them, then:
--   DROP TABLE feedback_game;
--   ALTER TABLE players_v2 DROP COLUMN email_contact_status;
-- That loses the feedback, and who unsubscribed.

ALTER TABLE `players_v2` ADD COLUMN `email_contact_status` ENUM('in', 'out') NULL;

CREATE TABLE `feedback_game` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `league_id` INTEGER NOT NULL,
    `tournament_draft_id` INTEGER NOT NULL,
    `player_uid` VARCHAR(50) NOT NULL,
    `email_status` VARCHAR(20) NOT NULL DEFAULT 'queued',
    `email_attempts` INTEGER NOT NULL DEFAULT 0,
    `email_due_at` DATETIME(0) NOT NULL,
    `email_claimed_at` DATETIME(0) NULL,
    `answer_until` DATETIME(0) NOT NULL,
    `rating` TINYINT NULL,
    `tags` VARCHAR(200) NULL,
    `comment` VARCHAR(250) NULL,
    `contact_ok` BOOLEAN NOT NULL DEFAULT false,
    `answered_at` DATETIME(0) NULL,
    `changed_at` DATETIME(0) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uq_feedback_game_once`(`tournament_draft_id`, `player_uid`),
    INDEX `idx_feedback_game_player`(`player_uid`),
    INDEX `idx_feedback_game_email`(`email_status`, `email_due_at`),
    INDEX `idx_feedback_game_league`(`league_id`, `answered_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
