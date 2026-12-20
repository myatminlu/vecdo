CREATE TABLE `bot_log` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	`chat_id` text,
	`at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `decision` ADD `suggestion` text;--> statement-breakpoint
CREATE INDEX `bot_log_at` ON `bot_log` (`at`);