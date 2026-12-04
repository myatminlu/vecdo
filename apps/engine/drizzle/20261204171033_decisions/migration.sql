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
ALTER TABLE `native_session` ADD `account_id` text REFERENCES account(id);--> statement-breakpoint
CREATE INDEX `decision_status` ON `decision` (`status`);--> statement-breakpoint
CREATE INDEX `decision_chat` ON `decision` (`chat_id`);--> statement-breakpoint
-- Until now this was the account of the last turn.
UPDATE `native_session` SET `account_id` = (
	SELECT `turn`.`account_id` FROM `turn` JOIN `account` ON `account`.`id` = `turn`.`account_id`
	WHERE `turn`.`chat_id` = `native_session`.`chat_id` AND `account`.`family` = `native_session`.`family`
	ORDER BY `turn`.`created_at` DESC LIMIT 1
);
