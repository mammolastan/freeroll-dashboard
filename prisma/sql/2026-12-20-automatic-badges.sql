-- Automatic badges: which awards the site made itself, and which a person removed.
--
-- NOT RUN AUTOMATICALLY. Run this once against the database BEFORE deploying the
-- code that uses it: without the table no badge is awarded automatically, and
-- removing a badge or merging players fails. The code that is live now doesn't
-- notice it.
--
-- It creates one new, empty table. No existing table or badge is changed. Every
-- award made before has no row here, so the site treats it as given by hand.
--
-- award_id is the row in player_badges. removed_on is the day a person removed
-- the award; from then on only later games can earn that badge again.
-- player_uid and award_id are deliberately not foreign keys: undoing a game
-- deletes new players with their badges, and must not fail on this.
--
-- To undo, first deploy code that doesn't use it, then:
--   DROP TABLE badge_auto_awards;
-- The badges themselves stay, but count as given by hand from then on.

CREATE TABLE `badge_auto_awards` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `player_uid` VARCHAR(50) NOT NULL,
    `badge_id` VARCHAR(36) NOT NULL,
    `award_key` VARCHAR(40) NOT NULL,
    `award_id` INTEGER NULL,
    `removed_on` VARCHAR(10) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uq_badge_auto_awards_once`(`player_uid`, `badge_id`, `award_key`),
    INDEX `idx_badge_auto_awards_award`(`award_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
