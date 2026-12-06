ALTER TABLE `workspace` ADD `copy` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- Tasks of folders without git have been copies so far.
UPDATE `workspace` SET `copy` = 1 WHERE `project_id` IN (SELECT `id` FROM `project` WHERE `git` = 0);
