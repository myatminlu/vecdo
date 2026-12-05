CREATE TABLE `cost` (
	`account_id` text NOT NULL,
	`turn_id` text NOT NULL,
	`at` integer NOT NULL,
	`usd` real NOT NULL,
	CONSTRAINT `fk_cost_account_id_account_id_fk` FOREIGN KEY (`account_id`) REFERENCES `account`(`id`),
	CONSTRAINT `fk_cost_turn_id_turn_id_fk` FOREIGN KEY (`turn_id`) REFERENCES `turn`(`id`)
);
--> statement-breakpoint
ALTER TABLE `account` ADD `kind` text DEFAULT 'login' NOT NULL;--> statement-breakpoint
ALTER TABLE `account` ADD `budget` real;--> statement-breakpoint
CREATE INDEX `cost_account` ON `cost` (`account_id`,`at`);