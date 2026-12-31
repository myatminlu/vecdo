ALTER TABLE `workspace` ADD `hidden_at` integer;--> statement-breakpoint
ALTER TABLE `workspace` ADD `hidden_needs` integer DEFAULT false NOT NULL;