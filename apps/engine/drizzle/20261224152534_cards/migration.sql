CREATE TABLE `bot_card` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`chat_id` text NOT NULL,
	`turn_id` text NOT NULL,
	`about` text NOT NULL,
	`change` text NOT NULL,
	`words` text NOT NULL,
	`outside` text,
	`state` text NOT NULL,
	`choice` text,
	`said` text,
	`result` text,
	`tells` text,
	`at` integer NOT NULL,
	`until` integer NOT NULL,
	`begun_at` integer,
	`ended_at` integer
);
--> statement-breakpoint
CREATE INDEX `bot_card_at` ON `bot_card` (`at`);