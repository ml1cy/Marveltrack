import { env } from "cloudflare:workers";
import app from "../src/worker/app.ts";
import { devOutbox } from "../src/worker/auth/email.ts";

export const ADMIN_EMAIL = "admin@example.test";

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

export function lastLinkFor(email: string): string | undefined {
	return devOutbox.findLast((m) => m.to === email)?.link;
}

export function tokenFrom(link: string): string {
	return new URL(link).searchParams.get("token")!;
}

/** Request a magic link and verify it; returns the session cookie. */
export async function signIn(email: string): Promise<string> {
	const req = await call("POST", "/api/auth/request", { body: { email } });
	if (req.status !== 200) {
		throw new Error(`request failed: ${req.status}`);
	}
	const link = lastLinkFor(email);
	if (!link) {
		throw new Error(`no link sent to ${email}`);
	}
	const res = await call("POST", "/api/auth/verify", { body: { token: tokenFrom(link) } });
	if (res.status !== 200 || !res.cookie) {
		throw new Error(`verify failed: ${res.status}`);
	}
	return res.cookie;
}

export async function userIdByName(name: string): Promise<number> {
	const row = await env.DB.prepare("SELECT id FROM users WHERE display_name = ?1")
		.bind(name)
		.first<{ id: number }>();
	return row!.id;
}
