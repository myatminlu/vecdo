CREATE TABLE `automation_run` (
	`id` text PRIMARY KEY,
	`automation_id` text NOT NULL,
	`due_at` integer,
	`status` text NOT NULL,
	`reason` text,
	`nothing` integer DEFAULT false NOT NULL,
	`workspace_id` text,
	`chat_id` text,
	`turn_id` text,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_automation_run_automation_id_automation_id_fk` FOREIGN KEY (`automation_id`) REFERENCES `automation`(`id`)
);
--> statement-breakpoint
CREATE TABLE `automation` (
	`id` text PRIMARY KEY,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`prompt` text NOT NULL,
	`schedule` text NOT NULL,
	`mode` text DEFAULT 'ask' NOT NULL,
	`from_branch` text,
	`branch` text,
	`repositories` text DEFAULT '[]' NOT NULL,
	`account_id` text NOT NULL,
	`model` text NOT NULL,
	`effort` text,
	`enabled` integer DEFAULT true NOT NULL,
	`stopped` text,
	`since` integer NOT NULL,
	`created_at` integer NOT NULL,
	`removed_at` integer,
	CONSTRAINT `fk_automation_project_id_project_id_fk` FOREIGN KEY (`project_id`) REFERENCES `project`(`id`),
	CONSTRAINT `fk_automation_account_id_account_id_fk` FOREIGN KEY (`account_id`) REFERENCES `account`(`id`)
);
--> statement-breakpoint
ALTER TABLE `workspace` ADD `automation_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `automation_run_due` ON `automation_run` (`automation_id`,`due_at`);--> statement-breakpoint
CREATE INDEX `automation_run_automation` ON `automation_run` (`automation_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `automation_project` ON `automation` (`project_id`);