CREATE TABLE IF NOT EXISTS `pause_request` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`at` integer NOT NULL,
	`result` text NOT NULL
);
