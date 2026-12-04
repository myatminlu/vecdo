CREATE TABLE `decision` (
	`id` text PRIMARY KEY,
	`chat_id` text NOT NULL,
	`turn_id` text NOT NULL,
	`category` text NOT NULL,
	`title` text NOT NULL,
	`detail` text,
	`options` text NOT NULL,
	`multiple` integer NOT NULL,
	`status` text NOT NULL,
	`answer` text,
	`created_at` integer NOT NULL,
	`answered_at` integer,
	CONSTRAINT `fk_decision_chat_id_chat_id_fk` FOREIGN KEY (`chat_id`) REFERENCES `chat`(`id`),
	CONSTRAINT `fk_decision_turn_id_turn_id_fk` FOREIGN KEY (`turn_id`) REFERENCES `turn`(`id`)
);
--> statement-breakpoint
CREATE INDEX `decision_status` ON `decision` (`status`);--> statement-breakpoint
CREATE INDEX `decision_chat` ON `decision` (`chat_id`);