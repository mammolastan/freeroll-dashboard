-- Table for cleanup findings an owner dismissed on the admin dashboard.
--
-- NOT RUN AUTOMATICALLY. The deploy workflow does not create tables: run this
-- once, best BEFORE deploying the code that uses it. Deploying first does no
-- harm: the weekly check, its email and the dashboard box work as before, only
-- without Dismiss buttons until the table exists. No restart is needed afterwards.
--
-- It only creates one new table. It does not read or change existing ones.
-- league_id is deliberately not a foreign key, like in the other mcp_ tables.
--
-- To undo: DROP TABLE mcp_cleanup_dismissals;
-- That loses only the dismissals: the findings show again.

CREATE TABLE `mcp_cleanup_dismissals` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `league_id` INTEGER NOT NULL,
    `check_name` VARCHAR(40) NOT NULL,
    `item_key` VARCHAR(100) NOT NULL,
    `dismissed_by` VARCHAR(50) NOT NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uq_mcp_cleanup_dismissals_item`(`league_id`, `check_name`, `item_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
