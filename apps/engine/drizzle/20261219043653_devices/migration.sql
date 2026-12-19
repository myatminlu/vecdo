CREATE TABLE `device` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`public_key` text NOT NULL,
	`state` text NOT NULL,
	`tied` integer DEFAULT false NOT NULL,
	`added_at` integer NOT NULL,
	`added_by` text,
	`introduction` text,
	`seen_at` integer
);
--> statement-breakpoint
CREATE TABLE `granted` (
	`what` text PRIMARY KEY,
	`value` text NOT NULL,
	`proof_id` text NOT NULL,
	CONSTRAINT `fk_granted_proof_id_proof_id_fk` FOREIGN KEY (`proof_id`) REFERENCES `proof`(`id`)
);
--> statement-breakpoint
CREATE TABLE `proof` (
	`id` text PRIMARY KEY,
	`device_id` text NOT NULL,
	`at` integer NOT NULL,
	`method` text NOT NULL,
	`params` text NOT NULL,
	`signature` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `decision` ADD `from_terminal` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `decision` ADD `lasting` text DEFAULT '{}' NOT NULL;