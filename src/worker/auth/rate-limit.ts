import { sha256Hex } from "../lib/crypto.ts";

/**
 * Fixed-window counter in D1. Returns true when the request is allowed.
 * Keys are hashed so raw usernames and IPs aren't stored in this table.
 */
export async function hit(
	d1: D1Database,
	key: string,
	limit: number,
	windowMs: number,
	now = Date.now(),
): Promise<boolean> {
	const windowStart = Math.floor(now / windowMs) * windowMs;
	const row = await d1
		.prepare(
			`INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
			 ON CONFLICT(key) DO UPDATE SET
			   count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END,
			   window_start = excluded.window_start
			 RETURNING count`,
		)
		.bind(await sha256Hex(key), windowStart)
		.first<{ count: number }>();
	return (row?.count ?? 1) <= limit;
}

const WINDOW = 15 * 60_000;

export const LIMITS = {
	loginPerUsername: { limit: 10, windowMs: WINDOW },
	loginPerIp: { limit: 30, windowMs: WINDOW },
	setupPerIp: { limit: 10, windowMs: WINDOW },
	invitePerIp: { limit: 30, windowMs: WINDOW },
	// Plenty for a fast conversation; stops a stuck client or script flooding the room.
	chatPerUser: { limit: 30, windowMs: 60_000 },
	// Finding people by exact username and asking them to be friends: enough for real use, too few
	// to guess through usernames.
	friendLookupPerUser: { limit: 30, windowMs: WINDOW },
	friendRequestPerUser: { limit: 20, windowMs: 60 * 60_000 },
	// "Send a test" notification.
	pushTestPerUser: { limit: 10, windowMs: 15 * 60_000 },
} as const;
