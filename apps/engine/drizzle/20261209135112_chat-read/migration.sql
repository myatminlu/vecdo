ALTER TABLE `chat` ADD `read_seq` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- What the chats said before counts as seen, so that they do not all show as new at once.
UPDATE `chat` SET `read_seq` = (SELECT coalesce(max(`seq`), 0) FROM `event` WHERE `event`.`chat_id` = `chat`.`id`);
