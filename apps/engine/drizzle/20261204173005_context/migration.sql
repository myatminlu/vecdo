ALTER TABLE `turn` ADD `head` text;--> statement-breakpoint
ALTER TABLE `turn` ADD `result` text;--> statement-breakpoint
CREATE INDEX `event_turn` ON `event` (`turn_id`);