ALTER TABLE `decider_run` ADD `kind` text DEFAULT 'question' NOT NULL;--> statement-breakpoint
ALTER TABLE `decider_run` ADD `items` text;--> statement-breakpoint
ALTER TABLE `turn` ADD `by_decider` integer DEFAULT false NOT NULL;