ALTER TABLE `users` ADD `last_seen_at` integer;--> statement-breakpoint
ALTER TABLE `users` ADD `presence_hidden` integer DEFAULT 0 NOT NULL;