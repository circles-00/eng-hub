CREATE TABLE `owed_stops` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `owed_stops_id_unique` ON `owed_stops` (`id`);--> statement-breakpoint
CREATE TABLE `running_timer` (
	`id` integer PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`entry_id` text NOT NULL
);
