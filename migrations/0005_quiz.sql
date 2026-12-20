CREATE TABLE `quiz_games` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`host_id` integer,
	`mode` text NOT NULL,
	`rounds` integer NOT NULL,
	`seconds` integer NOT NULL,
	`sources` text NOT NULL,
	`status` text DEFAULT 'lobby' NOT NULL,
	`question_keys` text,
	`team_scores` text,
	`winning_team` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	FOREIGN KEY (`host_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quiz_games_code_unique` ON `quiz_games` (`code`);--> statement-breakpoint
CREATE INDEX `quiz_games_status_idx` ON `quiz_games` (`status`,`finished_at`);--> statement-breakpoint
CREATE TABLE `quiz_players` (
	`game_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`team` integer,
	`score` integer DEFAULT 0 NOT NULL,
	`correct` integer DEFAULT 0 NOT NULL,
	`place` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	PRIMARY KEY(`game_id`, `user_id`),
	FOREIGN KEY (`game_id`) REFERENCES `quiz_games`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `quiz_players_user_idx` ON `quiz_players` (`user_id`);--> statement-breakpoint
CREATE TABLE `quiz_questions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`prompt` text NOT NULL,
	`choices` text NOT NULL,
	`explanation` text,
	`active` integer DEFAULT true NOT NULL,
	`created_by` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
ALTER TABLE `titles` ADD `cast` text;