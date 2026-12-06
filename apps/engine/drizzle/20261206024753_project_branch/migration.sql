ALTER TABLE `project` ADD `branch` text;--> statement-breakpoint
ALTER TABLE `project` ADD `used_at` integer;--> statement-breakpoint
-- Older projects get the time of their newest task or message.
UPDATE `project` SET `used_at` = nullif(max(
  coalesce((SELECT max(`workspace`.`created_at`) FROM `workspace` WHERE `workspace`.`project_id` = `project`.`id`), 0),
  coalesce((SELECT max(`turn`.`created_at`) FROM `turn` JOIN `chat` ON `chat`.`id` = `turn`.`chat_id` JOIN `workspace` ON `workspace`.`id` = `chat`.`workspace_id` WHERE `workspace`.`project_id` = `project`.`id`), 0)
), 0);
