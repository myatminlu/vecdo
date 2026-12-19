CREATE TABLE `backup` (
	`id` text PRIMARY KEY,
	`project_id` text NOT NULL,
	`workspace_id` text,
	`chat_id` text,
	`decision_id` text,
	`kind` text NOT NULL,
	`what` text NOT NULL,
	`detail` text NOT NULL,
	`command` text NOT NULL,
	`where` text NOT NULL,
	`bytes` integer NOT NULL,
	`status` text NOT NULL,
	`items` text NOT NULL,
	`undo_of` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`undone_at` integer
);
--> statement-breakpoint
ALTER TABLE `decision` ADD `backup` text;--> statement-breakpoint
CREATE INDEX `backup_decision` ON `backup` (`decision_id`);