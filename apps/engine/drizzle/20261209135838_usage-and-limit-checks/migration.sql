CREATE TABLE `limit_check` (
	`account_id` text NOT NULL,
	`at` integer NOT NULL,
	`period` text NOT NULL,
	`model` text,
	`used_percent` real NOT NULL,
	`resets_at` integer,
	`minutes` integer,
	CONSTRAINT `fk_limit_check_account_id_account_id_fk` FOREIGN KEY (`account_id`) REFERENCES `account`(`id`)
);
--> statement-breakpoint
CREATE TABLE `usage` (
	`turn_id` text NOT NULL,
	`account_id` text NOT NULL,
	`model` text NOT NULL,
	`kind` text NOT NULL,
	`at` integer NOT NULL,
	`input` integer NOT NULL,
	`cache_read` integer NOT NULL,
	`cache_write` integer NOT NULL,
	`output` integer NOT NULL,
	`usd` real,
	CONSTRAINT `fk_usage_turn_id_turn_id_fk` FOREIGN KEY (`turn_id`) REFERENCES `turn`(`id`),
	CONSTRAINT `fk_usage_account_id_account_id_fk` FOREIGN KEY (`account_id`) REFERENCES `account`(`id`)
);
--> statement-breakpoint
CREATE INDEX `limit_check_account` ON `limit_check` (`account_id`,`at`);--> statement-breakpoint
CREATE INDEX `turn_created` ON `turn` (`created_at`);--> statement-breakpoint
CREATE INDEX `usage_at` ON `usage` (`at`);--> statement-breakpoint
CREATE INDEX `usage_turn` ON `usage` (`turn_id`);