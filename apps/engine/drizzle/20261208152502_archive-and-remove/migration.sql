ALTER TABLE `project` ADD `hidden_at` integer;--> statement-breakpoint
ALTER TABLE `project` ADD `removed_at` integer;--> statement-breakpoint
ALTER TABLE `workspace` ADD `archived_at` integer;--> statement-breakpoint
ALTER TABLE `workspace` ADD `deleted_at` integer;