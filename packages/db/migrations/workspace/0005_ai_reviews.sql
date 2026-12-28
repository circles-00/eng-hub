CREATE TABLE `ai_reviews` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL,
	`change_id` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_reviews_id_unique` ON `ai_reviews` (`id`);--> statement-breakpoint
CREATE INDEX `ai_reviews_change` ON `ai_reviews` (`change_id`);--> statement-breakpoint
CREATE TABLE `follow_ups` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL,
	`change_id` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `follow_ups_id_unique` ON `follow_ups` (`id`);--> statement-breakpoint
CREATE INDEX `follow_ups_change` ON `follow_ups` (`change_id`);