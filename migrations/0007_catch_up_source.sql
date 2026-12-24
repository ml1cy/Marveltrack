-- Watches logged through Catch up are things members had already seen, so they're history, like
-- the imported list: source 'catch_up' keeps them out of a year in review. A catch-up writes its
-- logs and its 'caught_up' activity row with the same timestamp, which finds the earlier ones.
UPDATE watch_logs SET source = 'catch_up'
WHERE source = 'manual'
	AND watched_on IS NULL
	AND EXISTS (
		SELECT 1 FROM activity a
		WHERE a.type = 'caught_up' AND a.user_id = watch_logs.user_id AND a.created_at = watch_logs.created_at
	);
