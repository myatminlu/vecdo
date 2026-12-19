CREATE TABLE `follow_up` (
	`id` text PRIMARY KEY,
	`chat_id` text NOT NULL,
	`title` text NOT NULL,
	`prompt` text NOT NULL,
	`due_at` integer NOT NULL,
	`only_reads` integer NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`turn_id` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_follow_up_chat_id_chat_id_fk` FOREIGN KEY (`chat_id`) REFERENCES `chat`(`id`)
);
--> statement-breakpoint
CREATE INDEX `follow_up_chat` ON `follow_up` (`chat_id`);--> statement-breakpoint
CREATE INDEX `follow_up_due` ON `follow_up` (`status`,`due_at`);