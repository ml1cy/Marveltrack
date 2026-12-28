import type { Me } from "../../shared/api.ts";

type UserRow = {
	id: number;
	username: string | null;
	display_name: string;
	emoji: string;
	avatar_url: string | null;
	role: "admin" | "member";
	owner: number | null;
};

export async function getMe(d1: D1Database, id: number): Promise<Me | null> {
	const row = await d1
		.prepare(
			`SELECT id, username, display_name, emoji, avatar_url, role,
				(id = (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'site_owner')) AS owner
			FROM users WHERE id = ?1`,
		)
		.bind(id)
		.first<UserRow>();
	return row
		? {
				id: row.id,
				username: row.username,
				displayName: row.display_name,
				emoji: row.emoji,
				avatarUrl: row.avatar_url,
				role: row.role,
				...(row.owner === 1 ? { owner: true as const } : null),
			}
		: null;
}

export async function usernameTaken(d1: D1Database, username: string): Promise<boolean> {
	const row = await d1
		.prepare("SELECT 1 AS x FROM users WHERE username = ?1")
		.bind(username)
		.first();
	return row !== null;
}

export function isUniqueViolation(err: unknown): boolean {
	return err instanceof Error && /UNIQUE constraint failed/i.test(err.message);
}

/** Whether /setup can still claim the first admin: a code is configured and no admin has an account. */
export async function setupAvailable(env: Env): Promise<boolean> {
	if (!env.SETUP_CODE?.trim()) {
		return false;
	}
	const row = await env.DB.prepare(
		"SELECT 1 AS x FROM users WHERE role = 'admin' AND username IS NOT NULL",
	).first();
	return row === null;
}

/**
 * Claims the first unclaimed admin placeholder (Ijaz), or creates an admin if none exists.
 * Only succeeds while no admin has an account. Returns the user id.
 */
export async function claimFirstAdmin(
	d1: D1Database,
	username: string,
	passwordHash: string,
): Promise<number | null> {
	const id = await claimOrCreateAdmin(d1, username, passwordHash);
	if (id !== null) {
		// Whoever sets the site up owns it (see migration 0013).
		await d1
			.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('site_owner', ?1)")
			.bind(String(id))
			.run();
	}
	return id;
}

async function claimOrCreateAdmin(
	d1: D1Database,
	username: string,
	passwordHash: string,
): Promise<number | null> {
	const now = Date.now();
	const claimed = await d1
		.prepare(
			`UPDATE users SET username = ?1, password_hash = ?2, claimed_at = ?3
			 WHERE id = (SELECT id FROM users WHERE role = 'admin' AND username IS NULL ORDER BY id LIMIT 1)
			   AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin' AND username IS NOT NULL)
			 RETURNING id`,
		)
		.bind(username, passwordHash, now)
		.first<{ id: number }>();
	if (claimed) {
		return claimed.id;
	}
	const created = await d1
		.prepare(
			`INSERT INTO users (username, password_hash, display_name, emoji, role, claimed_at)
			 SELECT ?1, ?2, 'Admin', '🛡️', 'admin', ?3
			 WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')
			 RETURNING id`,
		)
		.bind(username, passwordHash, now)
		.first<{ id: number }>();
	return created?.id ?? null;
}
