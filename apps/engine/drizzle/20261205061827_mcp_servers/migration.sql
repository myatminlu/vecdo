CREATE TABLE `mcp_server` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL UNIQUE,
	`command` text,
	`url` text,
	`headers` text NOT NULL,
	`created_at` integer NOT NULL
);
