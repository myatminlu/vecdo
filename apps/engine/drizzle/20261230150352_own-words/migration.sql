ALTER TABLE `chat` ADD `outside_by_bot` text;--> statement-breakpoint
ALTER TABLE `passed` ADD `words_to` text;--> statement-breakpoint
ALTER TABLE `passed` ADD `ended` text;--> statement-breakpoint
ALTER TABLE `project` ADD `kept_guarded` integer DEFAULT false NOT NULL;