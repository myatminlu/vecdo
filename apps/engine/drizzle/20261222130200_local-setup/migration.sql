CREATE TABLE `local_thing` (
	`id` text PRIMARY KEY,
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`what` text NOT NULL,
	`where` text NOT NULL,
	`bytes` integer,
	`status` text NOT NULL,
	`made_by` text,
	`made_by_name` text,
	`made_at` integer,
	`reason` text,
	`copy_of` text,
	`uses` text NOT NULL,
	`used_at` integer,
	`seen_at` integer NOT NULL,
	`looked_at` integer NOT NULL,
	`items` text NOT NULL,
	`backup_id` text,
	`removed_by` text,
	`removed_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `local_thing_key` ON `local_thing` (`project_id`,`kind`,`key`);