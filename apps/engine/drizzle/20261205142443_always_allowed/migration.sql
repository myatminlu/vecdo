CREATE TABLE `allowed_command` (
	`id` text PRIMARY KEY,
	`project_id` text NOT NULL,
	`category` text NOT NULL,
	`title` text NOT NULL,
	`detail` text,
	`decision_id` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_allowed_command_project_id_project_id_fk` FOREIGN KEY (`project_id`) REFERENCES `project`(`id`),
	CONSTRAINT `fk_allowed_command_decision_id_decision_id_fk` FOREIGN KEY (`decision_id`) REFERENCES `decision`(`id`)
);
--> statement-breakpoint
CREATE INDEX `allowed_command_project` ON `allowed_command` (`project_id`);