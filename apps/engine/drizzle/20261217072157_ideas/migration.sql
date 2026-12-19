CREATE TABLE `idea` (
	`id` text PRIMARY KEY,
	`text` text NOT NULL,
	`chips` text NOT NULL,
	`attachments` text NOT NULL,
	`folders` text NOT NULL,
	`project_id` text,
	`created_at` integer NOT NULL,
	`changed_at` integer NOT NULL,
	`used_at` integer
);
