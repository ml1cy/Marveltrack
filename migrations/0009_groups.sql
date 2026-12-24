CREATE TABLE `friendships` (
	`user_low` integer NOT NULL,
	`user_high` integer NOT NULL,
	`requested_by` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`accepted_at` integer,
	PRIMARY KEY(`user_low`, `user_high`),
	FOREIGN KEY (`user_low`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_high`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`requested_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `friendships_high_idx` ON `friendships` (`user_high`);--> statement-breakpoint
CREATE TABLE `group_members` (
	`group_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`role` text DEFAULT 'member' NOT NULL,
	`joined_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	PRIMARY KEY(`group_id`, `user_id`),
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `group_members_user_idx` ON `group_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `group_requests` (
	`group_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`invited_by` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	PRIMARY KEY(`group_id`, `user_id`),
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`invited_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `group_requests_user_idx` ON `group_requests` (`user_id`);--> statement-breakpoint
CREATE TABLE `groups` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`emoji` text DEFAULT '🍿' NOT NULL,
	`created_by` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
ALTER TABLE `activity` ADD `group_id` integer REFERENCES groups(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `invites` ADD `group_id` integer REFERENCES groups(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `lists` ADD `group_id` integer REFERENCES groups(id) ON DELETE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX `lists_group_idx` ON `lists` (`group_id`) WHERE kind = 'group';--> statement-breakpoint
ALTER TABLE `parties` ADD `group_id` integer REFERENCES groups(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `polls` ADD `group_id` integer REFERENCES groups(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `quiz_games` ADD `group_id` integer REFERENCES groups(id) ON DELETE cascade;
--> statement-breakpoint
-- The original crew becomes group 1, with everyone in it and the site admins as its admins.
INSERT INTO `groups` (`id`, `name`, `emoji`, `created_by`)
	VALUES (1, 'The Crew', '🍿', (SELECT `id` FROM `users` WHERE `role` = 'admin' ORDER BY `id` LIMIT 1));
--> statement-breakpoint
INSERT INTO `group_members` (`group_id`, `user_id`, `role`, `joined_at`)
	SELECT 1, `id`, `role`, `created_at` FROM `users`;
--> statement-breakpoint
UPDATE `lists` SET `group_id` = 1 WHERE `kind` = 'group';
--> statement-breakpoint
UPDATE `polls` SET `group_id` = 1;
--> statement-breakpoint
UPDATE `parties` SET `group_id` = 1;
--> statement-breakpoint
UPDATE `quiz_games` SET `group_id` = 1;
--> statement-breakpoint
UPDATE `invites` SET `group_id` = 1 WHERE `kind` = 'invite';
--> statement-breakpoint
UPDATE `activity` SET `group_id` = 1
	WHERE `type` IN ('joined', 'poll_opened', 'poll_closed', 'party_scheduled', 'party_completed', 'quiz_finished');
--> statement-breakpoint
-- Chat threads now name their group: crew → crew:1, title:12 → title:1:12, season:5 → season:1:5.
UPDATE `chat_messages` SET `thread` = 'crew:1' WHERE `thread` = 'crew';
--> statement-breakpoint
UPDATE `chat_messages` SET `thread` = substr(`thread`, 1, instr(`thread`, ':')) || '1:' || substr(`thread`, instr(`thread`, ':') + 1)
	WHERE `thread` LIKE 'title:%' OR `thread` LIKE 'season:%';
--> statement-breakpoint
UPDATE `chat_reads` SET `thread` = 'crew:1' WHERE `thread` = 'crew';
--> statement-breakpoint
UPDATE `chat_reads` SET `thread` = substr(`thread`, 1, instr(`thread`, ':')) || '1:' || substr(`thread`, instr(`thread`, ':') + 1)
	WHERE `thread` LIKE 'title:%' OR `thread` LIKE 'season:%';
--> statement-breakpoint
-- Discord settings belong to a group now.
UPDATE `settings` SET `key` = `key` || ':1'
	WHERE `key` IN ('discord_webhook_url', 'discord_events', 'discord_cursor');
