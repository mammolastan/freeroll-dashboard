-- Table for merging duplicate players through the league assistant (phase 3, part 4).
--
-- NOT RUN AUTOMATICALLY. The deploy workflow does not create tables: run this
-- once against the database BEFORE deploying the code that uses it. Without it,
-- merging fails (and changes nothing) and the assistant's list of recent changes
-- fails. The public site and the admin pages don't use it.
--
-- It only creates one new table. It does not read or change existing ones.
-- league_id and the uids are deliberately not foreign keys: the merged player's
-- row is gone, and the history outlives a deleted player or league.
--
-- restore_record holds private data of the merged player (email, phone, password
-- hash). The site clears it when a merge is undone and 30 days after the merge
-- (daily, in server.mts). To clear it by hand, which also ends the undo:
--   UPDATE mcp_player_merges SET restore_record = NULL WHERE id = '...';
--
-- To undo: DROP TABLE mcp_player_merges;
-- Merges that were made stay made, but can no longer be undone after that.

CREATE TABLE `mcp_player_merges` (
    `id` VARCHAR(36) NOT NULL,
    `league_id` INTEGER NOT NULL,
    `kept_uid` VARCHAR(50) NOT NULL,
    `merged_uid` VARCHAR(50) NOT NULL,
    `kept_name` VARCHAR(255) NOT NULL,
    `merged_name` VARCHAR(255) NOT NULL,
    `restore_record` LONGTEXT NULL,
    `undo_until` DATETIME(0) NOT NULL,
    `undone_at` DATETIME(0) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_mcp_player_merges_league`(`league_id`, `created_at`),
    INDEX `idx_mcp_player_merges_merged`(`merged_uid`),
    INDEX `idx_mcp_player_merges_undo_until`(`undo_until`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
