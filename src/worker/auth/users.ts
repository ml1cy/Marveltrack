import type { Me } from "../../shared/api.ts";

type UserRow = {
	id: number;
	display_name: string;
	emoji: string;
	avatar_url: string | null;
	role: "admin" | "member";
};

export async function getMe(d1: D1Database, id: number): Promise<Me | null> {
	const row = await d1
		.prepare("SELECT id, display_name, emoji, avatar_url, role FROM users WHERE id = ?1")
		.bind(id)
		.first<UserRow>();
	return row
		? {
				id: row.id,
				displayName: row.display_name,
				emoji: row.emoji,
				avatarUrl: row.avatar_url,
				role: row.role,
			}
		: null;
}

export async function findUserIdByEmail(d1: D1Database, email: string): Promise<number | null> {
	const row = await d1
		.prepare("SELECT id FROM users WHERE email = ?1")
		.bind(email)
		.first<{ id: number }>();
	return row?.id ?? null;
}

/**
 * First sign-in by BOOTSTRAP_ADMIN_EMAIL claims the unclaimed admin placeholder (Ijaz),
 * but only while no admin has an email yet. Returns the claimed user id.
 */
export async function claimBootstrapAdmin(env: Env, email: string): Promise<number | null> {
	const bootstrap = env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
	if (!bootstrap || bootstrap !== email) {
		return null;
	}
	const now = Date.now();
	const claimed = await env.DB.prepare(
		`UPDATE users SET email = ?1, claimed_at = ?2
		 WHERE id = (SELECT id FROM users WHERE role = 'admin' AND email IS NULL ORDER BY id LIMIT 1)
		   AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin' AND email IS NOT NULL)
		 RETURNING id`,
	)
		.bind(email, now)
		.first<{ id: number }>();
	if (claimed) {
		return claimed.id;
	}

	// No placeholder left and no admin at all: create one.
	const created = await env.DB.prepare(
		`INSERT INTO users (email, display_name, emoji, role, claimed_at)
		 SELECT ?1, 'Admin', '🛡️', 'admin', ?2
		 WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')
		 RETURNING id`,
	)
		.bind(email, now)
		.first<{ id: number }>();
	return created?.id ?? null;
}
