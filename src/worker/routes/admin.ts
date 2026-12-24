import type { Context } from "hono";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { createInviteSchema, updateRoleSchema } from "../../shared/schemas.ts";
import type { AdminUser, CreatedLink, NewMemberInvite } from "../../shared/api.ts";
import { requireAdmin } from "../auth/session.ts";
import { activeGroup } from "../groups/scope.ts";
import type { AppEnv } from "../env.ts";
import { randomToken, sha256Hex } from "../lib/crypto.ts";
import { parseBody, parseId } from "../lib/http.ts";
import { importRoutes } from "./import.ts";
import { catalogAdminRoutes } from "./catalog-admin.ts";
import { quizAdminRoutes } from "./quiz.ts";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60_000;
export const RESET_TTL_MS = 24 * 60 * 60_000;

type UserRow = {
	id: number;
	username: string | null;
	display_name: string;
	emoji: string;
	avatar_url: string | null;
	role: "admin" | "member";
	import_code: string | null;
};

type InviteRow = {
	id: number;
	kind: "invite" | "reset";
	user_id: number | null;
	display_name: string | null;
	emoji: string | null;
	expires_at: number;
};

const PENDING_INVITES = `SELECT id, kind, user_id, display_name, emoji, expires_at FROM invites
	WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > ?1 ORDER BY id DESC`;

/**
 * Creates a single-use link, revoking older live links of the same kind for the same profile.
 * Invites for new people name the group they'll join.
 */
export async function createLink(
	c: Context<AppEnv>,
	opts: {
		kind: "invite" | "reset";
		userId: number | null;
		groupId?: number | null;
		displayName?: string;
		emoji?: string;
		ttlMs: number;
	},
): Promise<CreatedLink> {
	const db = c.env.DB;
	const now = Date.now();
	if (opts.userId !== null) {
		await db
			.prepare(
				`UPDATE invites SET revoked_at = ?1
				 WHERE user_id = ?2 AND kind = ?3 AND used_at IS NULL AND revoked_at IS NULL`,
			)
			.bind(now, opts.userId, opts.kind)
			.run();
	}
	const token = randomToken();
	const expiresAt = now + opts.ttlMs;
	const row = await db
		.prepare(
			`INSERT INTO invites (kind, token_hash, user_id, display_name, emoji, invited_by, expires_at, group_id)
			 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING id`,
		)
		.bind(
			opts.kind,
			await sha256Hex(token),
			opts.userId,
			opts.displayName ?? null,
			opts.emoji ?? null,
			c.var.user?.id ?? null,
			expiresAt,
			opts.groupId ?? null,
		)
		.first<{ id: number }>();
	if (!row) {
		throw new HTTPException(500, { message: "Could not create link" });
	}
	// Only the hash is stored, so this response is the one chance to see the link.
	return { id: row.id, link: `${new URL(c.req.url).origin}/join?token=${token}`, expiresAt };
}

export const adminRoutes = new Hono<AppEnv>()
	.use(requireAdmin)
	.route("/import", importRoutes)
	.route("/catalog", catalogAdminRoutes)
	.route("/quiz", quizAdminRoutes)

	.get("/users", async (c) => {
		const db = c.env.DB;
		const [users, invites] = await Promise.all([
			db.prepare("SELECT * FROM users ORDER BY id").all<UserRow>(),
			db.prepare(PENDING_INVITES).bind(Date.now()).all<InviteRow>(),
		]);
		const result: Array<AdminUser> = users.results.map((u) => {
			const inv = invites.results.find((i) => i.user_id === u.id);
			return {
				id: u.id,
				username: u.username,
				displayName: u.display_name,
				emoji: u.emoji,
				avatarUrl: u.avatar_url,
				role: u.role,
				claimed: u.username !== null,
				importCode: u.import_code,
				pendingInvite: inv ? { id: inv.id, kind: inv.kind, expiresAt: inv.expires_at } : null,
			};
		});
		// Invites for brand-new members (not linked to an existing profile).
		const newMemberInvites: Array<NewMemberInvite> = [];
		for (const i of invites.results) {
			if (i.user_id === null) {
				newMemberInvites.push({
					id: i.id,
					displayName: i.display_name,
					emoji: i.emoji,
					expiresAt: i.expires_at,
				});
			}
		}
		return c.json({ users: result, invites: newMemberInvites });
	})

	.post("/invites", async (c) => {
		const body = await parseBody(c, createInviteSchema);
		if (body.userId !== undefined) {
			const target = await c.env.DB.prepare("SELECT username FROM users WHERE id = ?1")
				.bind(body.userId)
				.first<{ username: string | null }>();
			if (!target) {
				throw new HTTPException(404, { message: "Profile not found" });
			}
			if (target.username) {
				throw new HTTPException(409, { message: "That profile has already been claimed." });
			}
		}
		// New people join the admin's active group; placeholders are already in theirs.
		const groupId = body.userId === undefined ? activeGroup(c).id : null;
		const link = await createLink(c, {
			kind: "invite",
			userId: body.userId ?? null,
			groupId,
			displayName: body.displayName,
			emoji: body.emoji,
			ttlMs: INVITE_TTL_MS,
		});
		return c.json(link, 201);
	})

	.post("/users/:id/reset-link", async (c) => {
		const id = parseId(c.req.param("id"));
		const target = await c.env.DB.prepare("SELECT username FROM users WHERE id = ?1")
			.bind(id)
			.first<{ username: string | null }>();
		if (!target) {
			throw new HTTPException(404, { message: "User not found" });
		}
		if (!target.username) {
			throw new HTTPException(409, { message: "They haven't joined yet. Send an invite instead." });
		}
		return c.json(await createLink(c, { kind: "reset", userId: id, ttlMs: RESET_TTL_MS }), 201);
	})

	.post("/invites/:id/revoke", async (c) => {
		const id = parseId(c.req.param("id"));
		await c.env.DB.prepare(
			"UPDATE invites SET revoked_at = ?1 WHERE id = ?2 AND used_at IS NULL AND revoked_at IS NULL",
		)
			.bind(Date.now(), id)
			.run();
		return c.json({ ok: true });
	})

	.patch("/users/:id/role", async (c) => {
		const id = parseId(c.req.param("id"));
		const { role } = await parseBody(c, updateRoleSchema);
		if (role === "member") {
			const admins = await c.env.DB.prepare(
				"SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND id != ?1",
			)
				.bind(id)
				.first<{ n: number }>();
			if (!admins || admins.n === 0) {
				throw new HTTPException(409, { message: "There must be at least one admin." });
			}
		}
		const updated = await c.env.DB.prepare("UPDATE users SET role = ?1 WHERE id = ?2 RETURNING id")
			.bind(role, id)
			.first();
		if (!updated) {
			throw new HTTPException(404, { message: "User not found" });
		}
		return c.json({ ok: true });
	});
