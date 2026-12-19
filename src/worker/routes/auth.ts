import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { loginRequestSchema, verifyRequestSchema } from "../../shared/api.ts";
import { sendLinkEmail } from "../auth/email.ts";
import { MAGIC_LINK_LIMITS, hit } from "../auth/rate-limit.ts";
import { createSession, destroySession } from "../auth/session.ts";
import { claimBootstrapAdmin, findUserIdByEmail, getMe } from "../auth/users.ts";
import type { AppEnv } from "../env.ts";
import { background } from "../lib/background.ts";
import { randomToken, sha256Hex } from "../lib/crypto.ts";
import { parseBody } from "../lib/http.ts";

export const LOGIN_TOKEN_TTL_MS = 15 * 60_000;

export const authRoutes = new Hono<AppEnv>()
	.post("/request", async (c) => {
		const { email } = await parseBody(c, loginRequestSchema);
		const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
		const { perEmail, perIp } = MAGIC_LINK_LIMITS;
		const ipOk = await hit(c.env.DB, `ip:${ip}`, perIp.limit, perIp.windowMs);
		const emailOk = await hit(c.env.DB, `email:${email}`, perEmail.limit, perEmail.windowMs);
		if (!ipOk || !emailOk) {
			throw new HTTPException(429, { message: "Too many requests. Try again in a few minutes." });
		}

		const userId =
			(await findUserIdByEmail(c.env.DB, email)) ?? (await claimBootstrapAdmin(c.env, email));
		if (userId) {
			const token = randomToken();
			await c.env.DB.prepare(
				"INSERT INTO login_tokens (user_id, token_hash, expires_at) VALUES (?1, ?2, ?3)",
			)
				.bind(userId, await sha256Hex(token), Date.now() + LOGIN_TOKEN_TTL_MS)
				.run();
			const link = `${new URL(c.req.url).origin}/auth/verify?token=${token}`;
			await background(c, sendLinkEmail(c.env, { to: email, kind: "login", link }));
		}
		// Same answer whether or not the email belongs to a member (no account enumeration).
		return c.json({ ok: true });
	})

	.post("/verify", async (c) => {
		const { token } = await parseBody(c, verifyRequestSchema);
		const hash = await sha256Hex(token);
		const now = Date.now();
		const db = c.env.DB;

		const login = await db
			.prepare(
				`UPDATE login_tokens SET used_at = ?2
				 WHERE token_hash = ?1 AND used_at IS NULL AND expires_at > ?2
				 RETURNING user_id`,
			)
			.bind(hash, now)
			.first<{ user_id: number }>();
		if (login) {
			await createSession(c, login.user_id);
			return c.json({ user: await getMe(db, login.user_id) });
		}

		const invite = await db
			.prepare(
				`UPDATE invites SET used_at = ?2
				 WHERE token_hash = ?1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?2
				 RETURNING id, email, user_id, display_name, emoji`,
			)
			.bind(hash, now)
			.first<{
				id: number;
				email: string;
				user_id: number | null;
				display_name: string | null;
				emoji: string | null;
			}>();
		if (!invite) {
			throw new HTTPException(400, { message: "This link is invalid, already used, or expired." });
		}

		let userId = await findUserIdByEmail(db, invite.email);
		let joined = false;
		if (!userId && invite.user_id) {
			const claimed = await db
				.prepare(
					"UPDATE users SET email = ?1, claimed_at = ?2 WHERE id = ?3 AND email IS NULL RETURNING id",
				)
				.bind(invite.email, now, invite.user_id)
				.first<{ id: number }>();
			if (!claimed) {
				throw new HTTPException(409, { message: "That profile has already been claimed." });
			}
			userId = claimed.id;
			joined = true;
		} else if (!userId) {
			const created = await db
				.prepare(
					`INSERT INTO users (email, display_name, emoji, claimed_at) VALUES (?1, ?2, ?3, ?4)
					 RETURNING id`,
				)
				.bind(invite.email, invite.display_name ?? "New member", invite.emoji ?? "🦸", now)
				.first<{ id: number }>();
			if (!created) {
				throw new HTTPException(500, { message: "Could not create profile" });
			}
			userId = created.id;
			joined = true;
		}

		if (joined) {
			await db
				.prepare("INSERT INTO activity (user_id, type) VALUES (?1, 'joined')")
				.bind(userId)
				.run();
		}
		await createSession(c, userId);
		return c.json({ user: await getMe(db, userId) });
	})

	.post("/logout", async (c) => {
		await destroySession(c);
		return c.json({ ok: true });
	});
