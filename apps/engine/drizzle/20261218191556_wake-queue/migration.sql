CREATE TABLE `wake` (
	`id` text PRIMARY KEY,
	`chat_id` text NOT NULL,
	`kind` text NOT NULL,
	`about` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`due_at` integer NOT NULL,
	`turn_id` text,
	`created_at` integer NOT NULL,
	`ended_at` integer,
	CONSTRAINT `fk_wake_chat_id_chat_id_fk` FOREIGN KEY (`chat_id`) REFERENCES `chat`(`id`)
);
--> statement-breakpoint
CREATE INDEX `wake_chat` ON `wake` (`chat_id`,`status`);--> statement-breakpoint
CREATE INDEX `wake_turn` ON `wake` (`turn_id`);