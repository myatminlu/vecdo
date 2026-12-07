CREATE TABLE `decider_run` (
	`id` text PRIMARY KEY,
	`chat_id` text NOT NULL,
	`turn_id` text NOT NULL,
	`decision_id` text,
	`mode` text NOT NULL,
	`status` text NOT NULL,
	`topic` text,
	`answer` text,
	`confidence` integer,
	`reason` text,
	`left_to_user` text,
	`trace` text,
	`user_answer` text,
	`agreed` integer,
	`account_id` text NOT NULL,
	`model` text NOT NULL,
	`created_at` integer NOT NULL,
	`decided_at` integer,
	CONSTRAINT `fk_decider_run_chat_id_chat_id_fk` FOREIGN KEY (`chat_id`) REFERENCES `chat`(`id`),
	CONSTRAINT `fk_decider_run_turn_id_turn_id_fk` FOREIGN KEY (`turn_id`) REFERENCES `turn`(`id`),
	CONSTRAINT `fk_decider_run_decision_id_decision_id_fk` FOREIGN KEY (`decision_id`) REFERENCES `decision`(`id`),
	CONSTRAINT `fk_decider_run_account_id_account_id_fk` FOREIGN KEY (`account_id`) REFERENCES `account`(`id`)
);
--> statement-breakpoint
ALTER TABLE `decision` ADD `by_decider` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `decision` ADD `deciding` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `decider_run_chat` ON `decider_run` (`chat_id`);--> statement-breakpoint
CREATE INDEX `decider_run_decision` ON `decider_run` (`decision_id`);