ALTER TABLE `automation_run` ADD `news` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `automation` ADD `trigger` text DEFAULT '{"kind":"schedule"}' NOT NULL;--> statement-breakpoint
ALTER TABLE `automation` ADD `watch` text;