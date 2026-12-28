import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import type { Me } from "../../shared/api.ts";
import type { AppEnv } from "../env.ts";
import { randomToken, sha256Hex } from "../lib/crypto.ts";

export const SESSION_COOKIE = "mt_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
// Sliding expiry: extend at most once a day to avoid a write on every request.
const EXTEND_AFTER_MS = 24 * 60 * 60_000;

type SessionRow = {
	session_id: string;
	expires_at: number;
	id: number;
	username: string | null;
	display_name: string;
	emoji: string;
	avatar_url: string | null;
	role: "admin" | "member";
	owner: number | null;
};

function cookieOptions(c: Context<AppEnv>, maxAgeMs: number) {
	const secure = new URL(c.req.url).protocol === "https:" || c.env.APP_ENV === "production";
	return {
		httpOnly: true,
		secure,
		sameSite: "Lax" as const,
		path: "/",
		maxAge: Math.floor(maxAgeMs / 1000),
	};
}

/** Signs out every other device, e.g. after a password change or reset. */
export async function deleteSessions(
	d1: D1Database,
	userId: number,
	exceptId: string | null = null,
) {
	await d1
		.prepare("DELETE FROM sessions WHERE user_id = ?1 AND id IS NOT ?2")
		.bind(userId, exceptId)
		.run();
}

export async function createSession(c: Context<AppEnv>, userId: number): Promise<void> {
	const raw = randomToken();
	const expiresAt = Date.now() + SESSION_TTL_MS;
	await c.env.DB.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?1, ?2, ?3)")
		.bind(await sha256Hex(raw), userId, expiresAt)
		.run();
	setCookie(c, SESSION_COOKIE, raw, cookieOptions(c, SESSION_TTL_MS));
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
	const raw = getCookie(c, SESSION_COOKIE);
	if (raw) {
		await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?1")
			.bind(await sha256Hex(raw))
			.run();
	}
	deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

/** Loads the signed-in user (or null) into `c.var.user`. */
export const loadSession: MiddlewareHandler<AppEnv> = async (c, next) => {
	c.set("user", null);
	c.set("sessionId", null);
	const raw = getCookie(c, SESSION_COOKIE);
	if (raw) {
		const now = Date.now();
		const id = await sha256Hex(raw);
		const row = await c.env.DB.prepare(
			`SELECT s.id AS session_id, s.expires_at, u.id, u.username, u.display_name, u.emoji, u.avatar_url, u.role,
				(u.id = (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'site_owner')) AS owner
			 FROM sessions s JOIN users u ON u.id = s.user_id
			 WHERE s.id = ?1 AND s.expires_at > ?2`,
		)
			.bind(id, now)
			.first<SessionRow>();
		if (row) {
			c.set("user", toMe(row));
			c.set("sessionId", id);
			if (row.expires_at - now < SESSION_TTL_MS - EXTEND_AFTER_MS) {
				await c.env.DB.prepare("UPDATE sessions SET expires_at = ?1 WHERE id = ?2")
					.bind(now + SESSION_TTL_MS, id)
					.run();
				setCookie(c, SESSION_COOKIE, raw, cookieOptions(c, SESSION_TTL_MS));
			}
		} else {
			deleteCookie(c, SESSION_COOKIE, { path: "/" });
		}
	}
	await next();
};

export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
	if (!c.var.user) {
		throw new HTTPException(401, { message: "Sign in required" });
	}
	await next();
};

/** The signed-in member (401 if nobody is). */
export function currentUser(c: Context<AppEnv>): Me {
	if (!c.var.user) {
		throw new HTTPException(401, { message: "Sign in required" });
	}
	return c.var.user;
}

export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
	if (!c.var.user) {
		throw new HTTPException(401, { message: "Sign in required" });
	}
	if (c.var.user.role !== "admin") {
		throw new HTTPException(403, { message: "Admins only" });
	}
	await next();
};

function toMe(row: SessionRow): Me {
	return {
		id: row.id,
		username: row.username,
		displayName: row.display_name,
		emoji: row.emoji,
		avatarUrl: row.avatar_url,
		role: row.role,
		...(row.owner === 1 ? { owner: true } : null),
	};
}
