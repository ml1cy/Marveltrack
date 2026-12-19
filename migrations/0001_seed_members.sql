-- Placeholder profiles for the original group. No emails: each person claims
-- their profile by accepting an invite linked to it (Ijaz claims via BOOTSTRAP_ADMIN_EMAIL).
INSERT INTO `users` (`display_name`, `emoji`, `role`, `import_code`) VALUES
	('Lucas', '🥬', 'member', 'L'),
	('Chuck', '🏈', 'member', 'C'),
	('Ijaz', '🥷🏿', 'admin', 'I'),
	('Evan', '🌲', 'member', 'E'),
	('Tyler', '🐊', 'member', 'T');
--> statement-breakpoint
INSERT INTO `lists` (`kind`, `owner_id`, `name`) VALUES ('group', NULL, 'Group queue');
