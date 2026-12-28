CREATE TABLE `change_lists` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `change_lists_id_unique` ON `change_lists` (`id`);--> statement-breakpoint
CREATE TABLE `changes` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `changes_id_unique` ON `changes` (`id`);--> statement-breakpoint
CREATE TABLE `change_details` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL,
	`change_id` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `change_details_id_unique` ON `change_details` (`id`);--> statement-breakpoint
CREATE INDEX `change_details_change` ON `change_details` (`change_id`);--> statement-breakpoint
CREATE TABLE `diffs` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL,
	`change_id` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `diffs_id_unique` ON `diffs` (`id`);--> statement-breakpoint
CREATE INDEX `diffs_change` ON `diffs` (`change_id`);--> statement-breakpoint
CREATE TABLE `projects` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_id_unique` ON `projects` (`id`);--> statement-breakpoint
CREATE TABLE `remarks` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL,
	`change_id` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `remarks_id_unique` ON `remarks` (`id`);--> statement-breakpoint
CREATE INDEX `remarks_change` ON `remarks` (`change_id`);--> statement-breakpoint
CREATE TABLE `submissions` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL,
	`change_id` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `submissions_id_unique` ON `submissions` (`id`);--> statement-breakpoint
CREATE INDEX `submissions_change` ON `submissions` (`change_id`);--> statement-breakpoint
CREATE TABLE `viewed_files` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL,
	`change_id` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `viewed_files_id_unique` ON `viewed_files` (`id`);--> statement-breakpoint
CREATE INDEX `viewed_files_change` ON `viewed_files` (`change_id`);--> statement-breakpoint
ALTER TABLE `connections` ADD `address` text;