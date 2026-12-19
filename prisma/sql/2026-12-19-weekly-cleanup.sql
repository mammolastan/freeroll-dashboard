-- Tables for the weekly cleanup check and its email (phase 3, part 5).
--
-- NOT RUN AUTOMATICALLY. The deploy workflow does not create tables: run this
-- once, best BEFORE deploying the code that uses it. Deploying first does no
-- harm: the site starts and works, only the weekly check and the dashboard's
-- cleanup box stay off until the tables exist. No restart is needed afterwards.
--
-- It only creates two new tables. It does not read or change existing ones, and
-- it sends no email: the email is off for every league until an owner turns it on.
-- league_id is deliberately not a foreign key, like in the other mcp_ tables.
--
-- To undo: DROP TABLE mcp_cleanup_emails; DROP TABLE mcp_cleanup_runs;
-- That loses only the stored findings and the record of which emails were sent.
-- Do it after the weekly email is off or the code is removed. If the tables are
-- created again in the same week, that week's check and email can come twice.

CREATE TABLE `mcp_cleanup_runs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `league_id` INTEGER NOT NULL,
    `week` VARCHAR(10) NOT NULL,
    `status` VARCHAR(20) NOT NULL,
    `attempts` INTEGER NOT NULL DEFAULT 1,
    `claimed_at` DATETIME(0) NOT NULL,
    `checked_at` DATETIME(0) NULL,
    `findings` MEDIUMTEXT NULL,
    `email_result` VARCHAR(20) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uq_mcp_cleanup_runs_week`(`league_id`, `week`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `mcp_cleanup_emails` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `league_id` INTEGER NOT NULL,
    `week` VARCHAR(10) NOT NULL,
    `kind` VARCHAR(10) NOT NULL,
    `player_uid` VARCHAR(50) NOT NULL,
    `status` VARCHAR(20) NOT NULL,
    `attempts` INTEGER NOT NULL DEFAULT 1,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uq_mcp_cleanup_emails_once`(`league_id`, `week`, `kind`, `player_uid`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
