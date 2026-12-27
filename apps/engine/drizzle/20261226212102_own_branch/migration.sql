CREATE TABLE `own_branch` (
	`workspace_id` text NOT NULL,
	`path` text NOT NULL,
	`branch` text NOT NULL,
	`since` integer NOT NULL,
	CONSTRAINT `own_branch_pk` PRIMARY KEY(`workspace_id`, `path`, `branch`),
	CONSTRAINT `fk_own_branch_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`)
);
