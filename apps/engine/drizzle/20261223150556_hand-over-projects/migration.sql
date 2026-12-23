ALTER TABLE `project` ADD `handed_at` integer;--> statement-breakpoint
ALTER TABLE `project` ADD `handed_until` integer;--> statement-breakpoint
ALTER TABLE `workspace` ADD `handed_until` integer;--> statement-breakpoint
ALTER TABLE `workspace` ADD `kept_at` integer;