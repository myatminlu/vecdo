CREATE TABLE `network_host` (
	`workspace_id` text NOT NULL,
	`host` text NOT NULL,
	`port` integer NOT NULL,
	`first_at` integer NOT NULL,
	`last_at` integer NOT NULL,
	`connections` integer NOT NULL,
	`sent` integer NOT NULL,
	`received` integer NOT NULL,
	`refused` integer NOT NULL,
	CONSTRAINT `network_host_pk` PRIMARY KEY(`workspace_id`, `host`, `port`),
	CONSTRAINT `fk_network_host_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`)
);
