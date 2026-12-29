CREATE TABLE `mcp_connections` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_connections_id_unique` ON `mcp_connections` (`id`);