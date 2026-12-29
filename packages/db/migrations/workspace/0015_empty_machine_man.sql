CREATE TABLE `redmine_links` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `redmine_links_id_unique` ON `redmine_links` (`id`);--> statement-breakpoint
CREATE TABLE `redmine_settings` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `redmine_settings_id_unique` ON `redmine_settings` (`id`);