CREATE TABLE `account` (
	`id` text PRIMARY KEY,
	`family` text NOT NULL,
	`label` text NOT NULL,
	`home` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `native_session` (
	`chat_id` text NOT NULL,
	`family` text NOT NULL,
	`session_id` text NOT NULL,
	CONSTRAINT `native_session_pk` PRIMARY KEY(`chat_id`, `family`),
	CONSTRAINT `fk_native_session_chat_id_chat_id_fk` FOREIGN KEY (`chat_id`) REFERENCES `chat`(`id`)
);
--> statement-breakpoint
CREATE TABLE `project` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`path` text NOT NULL UNIQUE,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `workspace` (
	`id` text PRIMARY KEY,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`branch` text NOT NULL,
	`path` text NOT NULL UNIQUE,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_workspace_project_id_project_id_fk` FOREIGN KEY (`project_id`) REFERENCES `project`(`id`)
);
--> statement-breakpoint
ALTER TABLE `chat` ADD `workspace_id` text NOT NULL REFERENCES workspace(id);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_turn` (
	`id` text PRIMARY KEY,
	`chat_id` text NOT NULL,
	`account_id` text NOT NULL,
	`model` text NOT NULL,
	`text` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`ended_at` integer,
	CONSTRAINT `fk_turn_chat_id_chat_id_fk` FOREIGN KEY (`chat_id`) REFERENCES `chat`(`id`),
	CONSTRAINT `fk_turn_account_id_account_id_fk` FOREIGN KEY (`account_id`) REFERENCES `account`(`id`)
);
--> statement-breakpoint
INSERT INTO `__new_turn`(`id`, `chat_id`, `account_id`, `model`, `text`, `status`, `created_at`, `ended_at`) SELECT `id`, `chat_id`, `account_id`, `model`, `text`, `status`, `created_at`, `ended_at` FROM `turn`;--> statement-breakpoint
DROP TABLE `turn`;--> statement-breakpoint
ALTER TABLE `__new_turn` RENAME TO `turn`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `turn_chat` ON `turn` (`chat_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `turn_one_running_per_chat` ON `turn` (`chat_id`) WHERE "turn"."status" = 'running';--> statement-breakpoint
CREATE INDEX `chat_workspace` ON `chat` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `workspace_project` ON `workspace` (`project_id`);