ALTER TABLE `parties` ADD `poll_id` integer REFERENCES polls(id);--> statement-breakpoint
ALTER TABLE `parties` ADD `completed_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `list_items_target_idx` ON `list_items` (`list_id`,`target_type`,`target_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `lists_personal_owner_idx` ON `lists` (`owner_id`) WHERE kind = 'personal';