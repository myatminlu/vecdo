ALTER TABLE `decision` ADD `account_id` text REFERENCES account(id);--> statement-breakpoint
-- Older decisions get the account that their turn ended with.
UPDATE `decision` SET `account_id` = (SELECT `turn`.`account_id` FROM `turn` WHERE `turn`.`id` = `decision`.`turn_id`);
