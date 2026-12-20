CREATE TABLE `tmdb_matches` (
	`title_id` integer PRIMARY KEY NOT NULL,
	`candidates` text NOT NULL,
	`note` text,
	`checked_at` integer NOT NULL,
	FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `titles` ADD `synced_at` integer;--> statement-breakpoint
ALTER TABLE `titles` ADD `sync_error` text;