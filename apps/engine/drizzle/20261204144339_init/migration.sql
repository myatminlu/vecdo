CREATE TABLE `chat` (
	`id` text PRIMARY KEY,
	`title` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `event` (
	`chat_id` text NOT NULL,
	`seq` integer NOT NULL,
	`turn_id` text NOT NULL,
	`at` integer NOT NULL,
	`event` text NOT NULL,
	CONSTRAINT `event_pk` PRIMARY KEY(`chat_id`, `seq`),
	CONSTRAINT `fk_event_chat_id_chat_id_fk` FOREIGN KEY (`chat_id`) REFERENCES `chat`(`id`),
	CONSTRAINT `fk_event_turn_id_turn_id_fk` FOREIGN KEY (`turn_id`) REFERENCES `turn`(`id`)
);
--> statement-breakpoint
CREATE TABLE `turn` (
	`id` text PRIMARY KEY,
	`chat_id` text NOT NULL,
	`account_id` text NOT NULL,
	`model` text NOT NULL,
	`text` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`ended_at` integer,
	CONSTRAINT `fk_turn_chat_id_chat_id_fk` FOREIGN KEY (`chat_id`) REFERENCES `chat`(`id`)
);
--> statement-breakpoint
CREATE INDEX `turn_chat` ON `turn` (`chat_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `turn_one_running_per_chat` ON `turn` (`chat_id`) WHERE "turn"."status" = 'running';