import type { Context } from "hono";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import {
	acceptInviteSchema,
	changePasswordSchema,
	invitePreviewSchema,
	joinGroupSchema,
	loginRequestSchema,
	setupSchema,
} from "../../shared/schemas.ts";
import type { InvitePreview } from "../../shared/api.ts";
import { LIMITS, hit } from "../auth/rate-limit.ts";
import {
	createSession,
	deleteSessions,
	destroySession,
	requireUser,
	currentUser,
} from "../auth/session.ts";
import {
	claimFirstAdmin,
	getMe,
	isUniqueViolation,
	setupAvailable,
	usernameTaken,
} from "../auth/users.ts";
import type { AppEnv } from "../env.ts";
import { checkRoom, joinStatements } from "../groups/service.ts";
import { sha256Hex } from "../lib/crypto.ts";
import { parseBody } from "../lib/http.ts";
import { hashPassword, needsRehash, safeEqualStrings, verifyPassword } from "../lib/password.ts";

type Limit = { limit: number; windowMs: number };

async function limit(c: Context<AppEnv>, key: string, { limit: max, windowMs }: Limit) {
	if (!(await hit(c.env.DB, key, max, windowMs))) {
		throw new HTTPException(429, { message: "Too many attempts. Try again in a few minutes." });
	}
}

const ip = (c: Context<AppEnv>) => c.req.header("CF-Connecting-IP") ?? "unknown";

type InviteRow = {
	id: number;
	kind: "invite" | "reset";
	user_id: number | null;
	display_name: string | null;
	emoji: string | null;
	group_id: number | null;
};

async function findLiveInvite(d1: D1Database, token: string): Promise<InviteRow | null> {
	return d1
		.prepare(
			`SELECT id, kind, user_id, display_name, emoji, group_id FROM invites
			 WHERE token_hash = ?1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?2`,
		)
		.bind(await sha256Hex(token), Date.now())
		.first<InviteRow>();
}

const INVALID_LINK = "This link is invalid, already used, or expired. Ask for a new one.";

export const authRoutes = new Hono<AppEnv>()
	.post("/login", async (c) => {
		const { username, password } = await parseBody(c, loginRequestSchema);
		await limit(c, `login-ip:${ip(c)}`, LIMITS.loginPerIp);
		await limit(c, `login-user:${username}`, LIMITS.loginPerUsername);

		const user = await c.env.DB.prepare("SELECT id, password_hash FROM users WHERE username = ?1")
			.bind(username)
			.first<{ id: number; password_hash: string | null }>();
		// verifyPassword runs even for unknown usernames, so timing doesn't reveal which exist.
		const ok = await verifyPassword(password, user?.password_hash ?? null);
		if (!user || !user.password_hash || !ok) {
			throw new HTTPException(401, { message: "Wrong username or password." });
		}
		if (needsRehash(user.password_hash)) {
			await c.env.DB.prepare("UPDATE users SET password_hash = ?1 WHERE id = ?2")
				.bind(await hashPassword(password), user.id)
				.run();
		}
		await createSession(c, user.id);
		return c.json({ user: await getMe(c.env.DB, user.id) });
	})

	.post("/logout", async (c) => {
		await destroySession(c);
		return c.json({ ok: true });
	})

	.post("/password", requireUser, async (c) => {
		const { currentPassword, newPassword } = await parseBody(c, changePasswordSchema);
		const me = c.var.user;
		if (!me) {
			throw new HTTPException(401, { message: "Sign in required" });
		}
		await limit(c, `password:${me.id}`, LIMITS.loginPerUsername);
		const row = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?1")
			.bind(me.id)
			.first<{ password_hash: string | null }>();
		if (!(await verifyPassword(currentPassword, row?.password_hash ?? null))) {
			throw new HTTPException(400, { message: "Your current password isn't right." });
		}
		await c.env.DB.prepare("UPDATE users SET password_hash = ?1 WHERE id = ?2")
			.bind(await hashPassword(newPassword), me.id)
			.run();
		await deleteSessions(c.env.DB, me.id, c.var.sessionId);
		return c.json({ ok: true });
	})

	// ----- Invite and reset links (/join?token=…) -----

	.post("/invite/preview", async (c) => {
		const { token } = await parseBody(c, invitePreviewSchema);
		await limit(c, `invite-ip:${ip(c)}`, LIMITS.invitePerIp);
		const inv = await findLiveInvite(c.env.DB, token);
		if (!inv) {
			throw new HTTPException(400, { message: INVALID_LINK });
		}
		const target = inv.user_id ? await getMe(c.env.DB, inv.user_id) : null;
		const carried =
			inv.kind === "invite" && inv.user_id
				? await c.env.DB.prepare(
						"SELECT COUNT(*) AS n FROM watch_logs WHERE user_id = ?1 AND target_type <> 'episode'",
					)
						.bind(inv.user_id)
						.first<{ n: number }>()
				: null;
		const group =
			inv.kind === "invite" && inv.group_id !== null
				? await c.env.DB.prepare("SELECT id, name, emoji FROM groups WHERE id = ?1")
						.bind(inv.group_id)
						.first<{ id: number; name: string; emoji: string }>()
				: null;
		const preview: InvitePreview = {
			group,
			kind: inv.kind,
			displayName: target?.displayName ?? inv.display_name ?? "",
			emoji: target?.emoji ?? inv.emoji ?? "🦸",
			username: inv.kind === "reset" ? (target?.username ?? null) : null,
			carriedOver: carried?.n ?? 0,
		};
		return c.json(preview);
	})

	.post("/invite/accept", async (c) => {
		const body = await parseBody(c, acceptInviteSchema);
		await limit(c, `invite-ip:${ip(c)}`, LIMITS.invitePerIp);
		const db = c.env.DB;
		const inv = await findLiveInvite(db, body.token);
		if (!inv) {
			throw new HTTPException(400, { message: INVALID_LINK });
		}
		const passwordHash = await hashPassword(body.password);
		const now = Date.now();

		if (inv.kind === "reset") {
			if (!inv.user_id || !(await consume(db, inv.id, now))) {
				throw new HTTPException(400, { message: INVALID_LINK });
			}
			await db
				.prepare("UPDATE users SET password_hash = ?1 WHERE id = ?2")
				.bind(passwordHash, inv.user_id)
				.run();
			await deleteSessions(db, inv.user_id);
			await createSession(c, inv.user_id);
			return c.json({ user: await getMe(db, inv.user_id) });
		}

		const username = body.username;
		if (!username) {
			throw new HTTPException(400, { message: "username: Pick a username" });
		}
		if (await usernameTaken(db, username)) {
			throw new HTTPException(409, { message: "That username is taken." });
		}
		if (!(await consume(db, inv.id, now))) {
			throw new HTTPException(400, { message: INVALID_LINK });
		}

		let userId: number;
		try {
			if (inv.user_id) {
				const claimed = await db
					.prepare(
						`UPDATE users SET username = ?1, password_hash = ?2, claimed_at = ?3
						 WHERE id = ?4 AND username IS NULL RETURNING id`,
					)
					.bind(username, passwordHash, now, inv.user_id)
					.first<{ id: number }>();
				if (!claimed) {
					throw new HTTPException(409, { message: "That profile has already been claimed." });
				}
				userId = claimed.id;
			} else {
				const created = await db
					.prepare(
						`INSERT INTO users (username, password_hash, display_name, emoji, claimed_at)
						 VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id`,
					)
					.bind(username, passwordHash, inv.display_name ?? username, inv.emoji ?? "🦸", now)
					.first<{ id: number }>();
				if (!created) {
					throw new HTTPException(500, { message: "Could not create your account." });
				}
				userId = created.id;
			}
		} catch (error) {
			if (isUniqueViolation(error)) {
				// Someone took the username in the meantime: give the link back.
				await db.prepare("UPDATE invites SET used_at = NULL WHERE id = ?1").bind(inv.id).run();
				throw new HTTPException(409, { message: "That username is taken." });
			}
			throw error;
		}

		// New people join the link's group (which posts that they joined there); someone claiming
		// a placeholder is already in theirs.
		const group = inv.group_id === null ? null : await groupStillThere(db, inv.group_id);
		await db.batch(
			group && !inv.user_id
				? joinStatements(db, group, userId, "member", now)
				: [db.prepare("INSERT INTO activity (user_id, type) VALUES (?1, 'joined')").bind(userId)],
		);
		await createSession(c, userId);
		return c.json({ user: await getMe(db, userId) });
	})

	// Someone with an account uses a group's invite link to join it.
	.post("/invite/join", requireUser, async (c) => {
		const { token } = await parseBody(c, joinGroupSchema);
		await limit(c, `invite-ip:${ip(c)}`, LIMITS.invitePerIp);
		const db = c.env.DB;
		const me = currentUser(c);
		const inv = await findLiveInvite(db, token);
		const group =
			inv?.kind === "invite" && !inv.user_id && inv.group_id !== null
				? await groupStillThere(db, inv.group_id)
				: null;
		if (!inv || group === null) {
			throw new HTTPException(400, { message: INVALID_LINK });
		}
		await checkRoom(db, group, me.id);
		const now = Date.now();
		if (!(await consume(db, inv.id, now))) {
			throw new HTTPException(400, { message: INVALID_LINK });
		}
		await db.batch(joinStatements(db, group, me.id, "member", now));
		return c.json({ groupId: group });
	})

	// ----- First-run setup for the first admin -----

	.get("/setup", async (c) => c.json({ available: await setupAvailable(c.env) }))

	.post("/setup", async (c) => {
		const body = await parseBody(c, setupSchema);
		await limit(c, `setup-ip:${ip(c)}`, LIMITS.setupPerIp);
		const code = c.env.SETUP_CODE?.trim() ?? "";
		const codeOk = await safeEqualStrings(body.code.trim(), code);
		if (!(await setupAvailable(c.env))) {
			throw new HTTPException(409, { message: "Setup is already done. Sign in instead." });
		}
		if (!code || !codeOk) {
			throw new HTTPException(403, { message: "That setup code isn't right." });
		}
		if (await usernameTaken(c.env.DB, body.username)) {
			throw new HTTPException(409, { message: "That username is taken." });
		}
		const userId = await claimFirstAdmin(
			c.env.DB,
			body.username,
			await hashPassword(body.password),
		);
		if (!userId) {
			throw new HTTPException(409, { message: "Setup is already done. Sign in instead." });
		}
		await createSession(c, userId);
		return c.json({ user: await getMe(c.env.DB, userId) });
	});

/** Marks a link used; false if someone else used it first. */
async function consume(d1: D1Database, inviteId: number, now: number): Promise<boolean> {
	const row = await d1
		.prepare("UPDATE invites SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL RETURNING id")
		.bind(inviteId, now)
		.first();
	return row !== null;
}

async function groupStillThere(d1: D1Database, groupId: number): Promise<number | null> {
	const row = await d1
		.prepare("SELECT id FROM groups WHERE id = ?1")
		.bind(groupId)
		.first<{ id: number }>();
	return row?.id ?? null;
}
