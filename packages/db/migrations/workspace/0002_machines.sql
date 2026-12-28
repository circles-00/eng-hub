CREATE TABLE `library` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `library_id_unique` ON `library` (`id`);--> statement-breakpoint
CREATE TABLE `machines` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `machines_id_unique` ON `machines` (`id`);--> statement-breakpoint
CREATE TABLE `shared_items_on` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shared_items_on_id_unique` ON `shared_items_on` (`id`);--> statement-breakpoint
UPDATE `projects` SET `item` = json_set(`item`, '$.jiraKeys', json('[]'), '$.checkouts', json('{}'));
