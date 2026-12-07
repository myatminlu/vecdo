CREATE TABLE `decider_lesson` (
	`id` text PRIMARY KEY,
	`project_id` text,
	`text` text NOT NULL,
	`run_id` text,
	`created_at` integer NOT NULL,
	`removed_at` integer,
	CONSTRAINT `fk_decider_lesson_project_id_project_id_fk` FOREIGN KEY (`project_id`) REFERENCES `project`(`id`),
	CONSTRAINT `fk_decider_lesson_run_id_decider_run_id_fk` FOREIGN KEY (`run_id`) REFERENCES `decider_run`(`id`)
);
--> statement-breakpoint
CREATE TABLE `decider_topic` (
	`topic` text PRIMARY KEY,
	`earned_at` integer,
	`paused` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE INDEX `decider_lesson_project` ON `decider_lesson` (`project_id`);