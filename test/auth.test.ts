import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";
import app from "../src/worker/app.ts";
import { devOutbox } from "../src/worker/auth/email.ts";
import { sha256Hex } from "../src/worker/lib/crypto.ts";
import { ADMIN_EMAIL, call, lastLinkFor, signIn, tokenFrom, userIdByName } from "./helpers.ts";

describe("magic-link sign-in", () => {
	it("gives the same answer for unknown emails and sends nothing", async () => {
		const res = await call("POST", "/api/auth/request", { body: { email: "nobody@example.test" } });
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ ok: true });
		expect(devOutbox).toHaveLength(0);
	});

	it("rejects malformed emails", async () => {
		const res = await call("POST", "/api/auth/request", { body: { email: "not-an-email" } });
		expect(res.status).toBe(400);
	});

	it("lets the bootstrap email claim the admin placeholder (Ijaz)", async () => {
		// Emails are matched case-insensitively.
		await call("POST", "/api/auth/request", { body: { email: ` ${ADMIN_EMAIL.toUpperCase()} ` } });
		const verify = await call("POST", "/api/auth/verify", {
			body: { token: tokenFrom(lastLinkFor(ADMIN_EMAIL)!) },
		});
		const cookie = verify.cookie;
		const me = await call("GET", "/api/me", { cookie });
		expect(me.status).toBe(200);
		expect(me.body.user).toMatchObject({ displayName: "Ijaz", emoji: "🥷🏿", role: "admin" });
	});

	it("treats tokens as single use and stores only hashes", async () => {
		await call("POST", "/api/auth/request", { body: { email: ADMIN_EMAIL } });
		const token = tokenFrom(lastLinkFor(ADMIN_EMAIL)!);
		const stored = await env.DB.prepare("SELECT token_hash FROM login_tokens").all<{
			token_hash: string;
		}>();
		expect(stored.results.map((r) => r.token_hash)).toContain(await sha256Hex(token));
		expect(stored.results.map((r) => r.token_hash)).not.toContain(token);

		expect((await call("POST", "/api/auth/verify", { body: { token } })).status).toBe(200);
		expect((await call("POST", "/api/auth/verify", { body: { token } })).status).toBe(400);
	});

	it("rejects expired login tokens", async () => {
		await call("POST", "/api/auth/request", { body: { email: ADMIN_EMAIL } });
		const token = tokenFrom(lastLinkFor(ADMIN_EMAIL)!);
		await env.DB.prepare("UPDATE login_tokens SET expires_at = ?1")
			.bind(Date.now() - 1)
			.run();
		expect((await call("POST", "/api/auth/verify", { body: { token } })).status).toBe(400);
	});

	it("rate-limits repeated requests for one email", async () => {
		const statuses: Array<number> = [];
		for (let i = 0; i < 6; i++) {
			statuses.push(
				(await call("POST", "/api/auth/request", { body: { email: "x@example.test" } })).status,
			);
		}
		expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
		expect(statuses[5]).toBe(429);
	});

	it("logs out by deleting the session", async () => {
		const cookie = await signIn(ADMIN_EMAIL);
		expect((await call("POST", "/api/auth/logout", { cookie })).status).toBe(200);
		expect((await call("GET", "/api/me", { cookie })).status).toBe(401);
	});

	it("blocks cross-site form posts (CSRF)", async () => {
		const res = await app.request(
			"https://tracker.example/api/auth/logout",
			{ method: "POST", headers: { origin: "https://evil.example", "content-type": "text/plain" } },
			env,
		);
		expect(res.status).toBe(403);
	});

	it("ignores a forged session cookie", async () => {
		expect((await call("GET", "/api/me", { cookie: "mt_session=forged" })).status).toBe(401);
	});
});

describe("invites", () => {
	it("lets an invitee claim a placeholder profile and its history", async () => {
		const admin = await signIn(ADMIN_EMAIL);
		const lucasId = await userIdByName("Lucas");
		await env.DB.prepare(
			"INSERT INTO watch_logs (user_id, target_type, target_id, source) VALUES (?1, 'title', 1, 'import')",
		)
			.bind(lucasId)
			.run();

		const inv = await call("POST", "/api/admin/invites", {
			cookie: admin,
			body: { email: "lucas@example.test", userId: lucasId },
		});
		expect(inv.status).toBe(201);
		expect(lastLinkFor("lucas@example.test")).toBe(inv.body.link);

		const verify = await call("POST", "/api/auth/verify", {
			body: { token: tokenFrom(inv.body.link) },
		});
		expect(verify.status).toBe(200);
		expect(verify.body.user).toMatchObject({ id: lucasId, displayName: "Lucas", role: "member" });

		const logs = await env.DB.prepare("SELECT COUNT(*) AS n FROM watch_logs WHERE user_id = ?1")
			.bind(lucasId)
			.first<{ n: number }>();
		expect(logs?.n).toBe(1);

		// Afterwards Lucas signs in with a normal magic link.
		const again = await signIn("lucas@example.test");
		expect((await call("GET", "/api/me", { cookie: again })).body.user.id).toBe(lucasId);
	});

	it("creates a new profile for an invite not tied to a placeholder", async () => {
		const admin = await signIn(ADMIN_EMAIL);
		const inv = await call("POST", "/api/admin/invites", {
			cookie: admin,
			body: { email: "new@example.test", displayName: "Sam", emoji: "🕷️" },
		});
		const verify = await call("POST", "/api/auth/verify", {
			body: { token: tokenFrom(inv.body.link) },
		});
		expect(verify.body.user).toMatchObject({ displayName: "Sam", emoji: "🕷️", role: "member" });
	});

	it("revokes an older invite when a new one is sent", async () => {
		const admin = await signIn(ADMIN_EMAIL);
		const chuckId = await userIdByName("Chuck");
		const first = await call("POST", "/api/admin/invites", {
			cookie: admin,
			body: { email: "chuck@example.test", userId: chuckId },
		});
		await call("POST", "/api/admin/invites", {
			cookie: admin,
			body: { email: "chuck@example.test", userId: chuckId },
		});
		const res = await call("POST", "/api/auth/verify", {
			body: { token: tokenFrom(first.body.link) },
		});
		expect(res.status).toBe(400);
	});

	it("refuses invites for claimed profiles or emails already in use", async () => {
		const admin = await signIn(ADMIN_EMAIL);
		const ijazId = await userIdByName("Ijaz");
		const claimed = await call("POST", "/api/admin/invites", {
			cookie: admin,
			body: { email: "other@example.test", userId: ijazId },
		});
		expect(claimed.status).toBe(409);
		const used = await call("POST", "/api/admin/invites", {
			cookie: admin,
			body: { email: ADMIN_EMAIL, displayName: "Dup" },
		});
		expect(used.status).toBe(409);
	});
});

describe("admin guard", () => {
	it("requires a session and the admin role", async () => {
		expect((await call("GET", "/api/admin/users")).status).toBe(401);

		const admin = await signIn(ADMIN_EMAIL);
		const inv = await call("POST", "/api/admin/invites", {
			cookie: admin,
			body: { email: "evan@example.test", userId: await userIdByName("Evan") },
		});
		const evan = await call("POST", "/api/auth/verify", {
			body: { token: tokenFrom(inv.body.link) },
		});
		expect((await call("GET", "/api/admin/users", { cookie: evan.cookie })).status).toBe(403);
		expect((await call("GET", "/api/admin/users", { cookie: admin })).status).toBe(200);
	});

	it("never demotes the last admin", async () => {
		const admin = await signIn(ADMIN_EMAIL);
		const ijazId = await userIdByName("Ijaz");
		const res = await call("PATCH", `/api/admin/users/${ijazId}/role`, {
			cookie: admin,
			body: { role: "member" },
		});
		expect(res.status).toBe(409);
	});

	it("promotes members to admin", async () => {
		const admin = await signIn(ADMIN_EMAIL);
		const tylerId = await userIdByName("Tyler");
		const res = await call("PATCH", `/api/admin/users/${tylerId}/role`, {
			cookie: admin,
			body: { role: "admin" },
		});
		expect(res.status).toBe(200);
		const users = await call("GET", "/api/admin/users", { cookie: admin });
		expect(users.body.users.find((u: { id: number }) => u.id === tylerId).role).toBe("admin");
	});
});
