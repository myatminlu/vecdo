CREATE TABLE `preference` (
	`id` text PRIMARY KEY,
	`text` text NOT NULL,
	`status` text NOT NULL,
	`seen` text NOT NULL,
	`by_user` integer NOT NULL,
	`created_at` integer NOT NULL,
	`changed_at` integer NOT NULL
);
