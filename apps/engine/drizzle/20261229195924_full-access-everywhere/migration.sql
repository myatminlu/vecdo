ALTER TABLE `passed` ADD `ended` text;--> statement-breakpoint
ALTER TABLE `project` ADD `kept_guarded` integer DEFAULT false NOT NULL;