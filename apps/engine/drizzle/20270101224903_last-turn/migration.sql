DROP INDEX `turn_chat`;--> statement-breakpoint
CREATE INDEX `turn_chat` ON `turn` (`chat_id`,`created_at`);