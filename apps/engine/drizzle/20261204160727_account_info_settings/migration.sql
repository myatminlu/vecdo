CREATE TABLE `setting` (
	`key` text PRIMARY KEY,
	`value` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `account` ADD `info` text;--> statement-breakpoint
ALTER TABLE `account` ADD `checked_at` integer;