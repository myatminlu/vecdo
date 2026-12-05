CREATE TABLE `key_allowance` (
	`id` text PRIMARY KEY,
	`chat_id` text NOT NULL,
	`account_id` text NOT NULL,
	`usd` real NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_key_allowance_chat_id_chat_id_fk` FOREIGN KEY (`chat_id`) REFERENCES `chat`(`id`),
	CONSTRAINT `fk_key_allowance_account_id_account_id_fk` FOREIGN KEY (`account_id`) REFERENCES `account`(`id`)
);
--> statement-breakpoint
CREATE INDEX `key_allowance_chat` ON `key_allowance` (`chat_id`,`account_id`);