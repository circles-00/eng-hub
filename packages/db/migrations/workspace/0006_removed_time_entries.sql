CREATE TABLE `removed_time_entries` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `removed_time_entries_id_unique` ON `removed_time_entries` (`id`);