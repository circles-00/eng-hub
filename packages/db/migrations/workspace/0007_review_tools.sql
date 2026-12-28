CREATE TABLE `review_settings` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`item` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_settings_id_unique` ON `review_settings` (`id`);--> statement-breakpoint
UPDATE `ai_reviews` SET `item` = json_set(`item`, '$.tool', 'claude', '$.model', NULL, '$.effort', NULL, '$.notGiven', json('[]'));
