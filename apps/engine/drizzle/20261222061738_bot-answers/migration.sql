ALTER TABLE `bot_log` ADD `decision_id` text;--> statement-breakpoint
ALTER TABLE `chat` ADD `outside` text;--> statement-breakpoint
ALTER TABLE `decision` ADD `authority` text;--> statement-breakpoint
ALTER TABLE `decision` ADD `by_bot` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `decision` ADD `bot` text;