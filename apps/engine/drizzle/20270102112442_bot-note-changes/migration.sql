CREATE TABLE `bot_note_changes` (
	`id` text PRIMARY KEY,
	`at` integer NOT NULL,
	`note` text NOT NULL,
	`under` text NOT NULL,
	`was` text,
	`now` text,
	`turn_id` text,
	`about` text
);
--> statement-breakpoint
CREATE INDEX `bot_note_changes_at` ON `bot_note_changes` (`at`);