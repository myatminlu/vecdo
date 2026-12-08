ALTER TABLE `account` ADD `email` text;--> statement-breakpoint
UPDATE `account` SET `email` = json_extract(`info`, '$.email') WHERE `info` IS NOT NULL AND json_extract(`info`, '$.signedIn') = 1;
