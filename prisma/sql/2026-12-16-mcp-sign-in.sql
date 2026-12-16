-- Tables for connecting Claude or ChatGPT to a league (MCP sign-in test).
--
-- NOT RUN AUTOMATICALLY. The deploy workflow does not create tables: run this
-- once against the database before setting MCP_ENABLED_LEAGUES.
--
-- It only creates two new tables. It does not read or change existing ones.
-- player_uid and league_id are deliberately not foreign keys (league_roles does
-- the same): every request re-checks the player, league and owner role instead.
--
-- To undo: DROP TABLE mcp_tokens; DROP TABLE mcp_connections;

CREATE TABLE `mcp_connections` (
    `id` VARCHAR(36) NOT NULL,
    `player_uid` VARCHAR(50) NOT NULL,
    `league_id` INTEGER NOT NULL,
    `client_id` VARCHAR(500) NOT NULL,
    `client_name` VARCHAR(100) NOT NULL,
    `redirect_uri` VARCHAR(500) NOT NULL,
    `scope` VARCHAR(100) NOT NULL,
    `code_hash` CHAR(64) NOT NULL,
    `code_challenge` VARCHAR(128) NOT NULL,
    `code_expires_at` DATETIME(0) NOT NULL,
    `code_used_at` DATETIME(0) NULL,
    `last_used_at` DATETIME(0) NULL,
    `revoked_at` DATETIME(0) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uq_mcp_connections_code_hash`(`code_hash`),
    INDEX `idx_mcp_connections_owner`(`player_uid`, `league_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `mcp_tokens` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `connection_id` VARCHAR(36) NOT NULL,
    `kind` VARCHAR(10) NOT NULL,
    `token_hash` CHAR(64) NOT NULL,
    `expires_at` DATETIME(0) NOT NULL,
    `used_at` DATETIME(0) NULL,
    `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    UNIQUE INDEX `uq_mcp_tokens_token_hash`(`token_hash`),
    INDEX `idx_mcp_tokens_connection`(`connection_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `fk_mcp_tokens_connection` FOREIGN KEY (`connection_id`)
        REFERENCES `mcp_connections`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
