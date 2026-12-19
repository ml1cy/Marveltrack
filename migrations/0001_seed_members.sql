-- Placeholder profiles for the original group. Nobody has an account yet: each person claims
-- their profile through an invite link linked to it (Ijaz claims via /setup and SETUP_CODE).
INSERT INTO `users` (`display_name`, `emoji`, `role`, `import_code`) VALUES
	('Lucas', '🥬', 'member', 'L'),
	('Chuck', '🏈', 'member', 'C'),
	('Ijaz', '🥷🏿', 'admin', 'I'),
	('Evan', '🌲', 'member', 'E'),
	('Tyler', '🐊', 'member', 'T');
--> statement-breakpoint
INSERT INTO `lists` (`kind`, `owner_id`, `name`) VALUES ('group', NULL, 'Group queue');
