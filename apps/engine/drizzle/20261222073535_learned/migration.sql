CREATE TABLE `learned` (
	`id` text PRIMARY KEY,
	`project_id` text NOT NULL,
	`category` text NOT NULL,
	`title` text NOT NULL,
	`rule` text NOT NULL,
	`covers` text NOT NULL,
	`class` text NOT NULL,
	`status` text NOT NULL,
	`by` text,
	`again` integer DEFAULT false NOT NULL,
	`allowed` text NOT NULL,
	`since` integer,
	`used` integer DEFAULT 0 NOT NULL,
	`last_used_at` integer,
	`changed_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `decision` ADD `teaches` text;--> statement-breakpoint
CREATE UNIQUE INDEX `learned_rule` ON `learned` (`project_id`,`category`,`title`,`rule`,`covers`,`class`);