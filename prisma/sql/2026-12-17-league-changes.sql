-- Tables for league assistant changes (phase 3, part 1): proposed changes
-- waiting for the owner's yes, and the log of every league settings change.
--
-- NOT RUN AUTOMATICALLY. The deploy workflow does not create tables: run this
-- once against the database BEFORE deploying the code that uses them. Without
-- league_change_log, saving settings on the admin pages fails.
--
-- It only creates two new tables and one foreign key from the new
-- mcp_pending_changes to the existing mcp_connections (a connection's pending
-- changes go when it is deleted). It does not read or change existing rows.
-- league_id and player_uid are deliberately not foreign keys, so the history
-- outlives a deleted player or league (league_roles and mcp_connections do the same).
--
-- To undo: DROP TABLE mcp_pending_changes; DROP TABLE league_change_log;

CREATE TABLE `mcp_pending_changes` (
    `id` VARCHAR(36) NOT NULL,
    `connection_id` VARCHAR(36) NOT NULL,
    `league_id` INTEGER NOT NULL,
    `kind` VARCHAR(50) NOT NULL,
    `payload` MEDIUMTEXT NOT NULL,
    `fingerprint` CHAR(64) NOT NULL,
    `expires_at` DATETIME(0) NOT NULL,
    `applied_at` DATETIME(0) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_mcp_pending_changes_connection`(`connection_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `league_change_log` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `league_id` INTEGER NOT NULL,
    `change_id` VARCHAR(36) NOT NULL,
    `player_uid` VARCHAR(50) NOT NULL,
    `source` VARCHAR(20) NOT NULL,
    `client_name` VARCHAR(100) NULL,
    `kind` VARCHAR(50) NOT NULL,
    `target` VARCHAR(100) NOT NULL,
    `before_value` MEDIUMTEXT NULL,
    `after_value` MEDIUMTEXT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_league_change_log_league`(`league_id`, `created_at`),
    INDEX `idx_league_change_log_change`(`change_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `mcp_pending_changes` ADD CONSTRAINT `fk_mcp_pending_changes_connection` FOREIGN KEY (`connection_id`) REFERENCES `mcp_connections`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

