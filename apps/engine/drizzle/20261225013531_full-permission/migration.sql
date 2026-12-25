CREATE TABLE `passed` (
	`id` text PRIMARY KEY,
	`at` integer NOT NULL,
	`project_id` text NOT NULL,
	`workspace_id` text NOT NULL,
	`chat_id` text NOT NULL,
	`turn_id` text NOT NULL,
	`account_id` text NOT NULL,
	`category` text NOT NULL,
	`title` text NOT NULL,
	`detail` text,
	`folder` text,
	`by` text NOT NULL,
	`unread` integer DEFAULT false NOT NULL,
	`backup_id` text,
	CONSTRAINT `fk_passed_chat_id_chat_id_fk` FOREIGN KEY (`chat_id`) REFERENCES `chat`(`id`)
);
--> statement-breakpoint
ALTER TABLE `decision` ADD `way` text;--> statement-breakpoint
ALTER TABLE `project` ADD `full_permission` integer;--> statement-breakpoint
CREATE INDEX `passed_at` ON `passed` (`at`);--> statement-breakpoint
CREATE INDEX `passed_chat` ON `passed` (`chat_id`,`at`);--> statement-breakpoint
CREATE INDEX `passed_project` ON `passed` (`project_id`,`at`);