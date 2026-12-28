-- The site owner: the person who set the site up with /setup (the first admin to claim). Some
-- things (the prank screen) are theirs alone, not every admin's. /setup records it from now on;
-- this fills it in for a site that was set up already.
INSERT OR IGNORE INTO settings (key, value)
	SELECT 'site_owner', CAST(id AS TEXT) FROM users
	WHERE role = 'admin' AND claimed_at IS NOT NULL
	ORDER BY claimed_at, id LIMIT 1;
