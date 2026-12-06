ALTER TABLE `mcp_server` ADD `trusted` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `mcp_server` ADD `folders` text DEFAULT '[]' NOT NULL;