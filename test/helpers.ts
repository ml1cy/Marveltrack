import { env } from "cloudflare:workers";
import app from "../src/worker/app.ts";

export const SETUP_CODE = "test-setup-code";
export const ADMIN = { username: "ijaz", password: "infinity-stones-6" };

export type Res = { status: number; body: any; cookie: string | null };

export async function call(
	method: string,
	path: string,
	opts: { body?: unknown; cookie?: string | null; ip?: string } = {},
): Promise<Res> {
	const headers: Record<string, string> = {
		"CF-Connecting-IP": opts.ip ?? "203.0.113.1",
		origin: "https://tracker.example",
	};
	if (opts.body !== undefined) {
		headers["content-type"] = "application/json";
	}
	if (opts.cookie) {
		headers.cookie = opts.cookie;
	}
	const res = await app.request(
		`https://tracker.example${path}`,
		{ method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) },
		env,
	);
	const setCookie = res.headers.get("set-cookie");
	const cookie = setCookie ? setCookie.split(";")[0]! : null;
	const text = await res.text();
	return { status: res.status, body: text ? JSON.parse(text) : null, cookie };
}

export function tokenFrom(link: string): string {
	return new URL(link).searchParams.get("token")!;
}

/** First-run setup: claims the Ijaz admin profile and returns its session cookie. */
export async function setupAdmin(): Promise<string> {
	const res = await call("POST", "/api/auth/setup", { body: { code: SETUP_CODE, ...ADMIN } });
	if (res.status !== 200 || !res.cookie) {
		throw new Error(`setup failed: ${res.status} ${JSON.stringify(res.body)}`);
	}
	return res.cookie;
}

export async function login(username: string, password: string): Promise<Res> {
	return call("POST", "/api/auth/login", { body: { username, password } });
}

/** Admin creates an invite link; returns its token. */
export async function invite(
	adminCookie: string,
	body: { userId?: number; displayName?: string; emoji?: string },
): Promise<string> {
	const res = await call("POST", "/api/admin/invites", { cookie: adminCookie, body });
	if (res.status !== 201) {
		throw new Error(`invite failed: ${res.status} ${JSON.stringify(res.body)}`);
	}
	return tokenFrom(res.body.link);
}

export async function accept(token: string, username: string | undefined, password: string) {
	return call("POST", "/api/auth/invite/accept", { body: { token, username, password } });
}

export async function userIdByName(name: string): Promise<number> {
	const row = await env.DB.prepare("SELECT id FROM users WHERE display_name = ?1")
		.bind(name)
		.first<{ id: number }>();
	return row!.id;
}
