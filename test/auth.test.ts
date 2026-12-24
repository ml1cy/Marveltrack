import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";
import app from "../src/worker/app.ts";
import { hashPassword, verifyPassword } from "../src/worker/lib/password.ts";
import {
	ADMIN,
	SETUP_CODE,
	accept,
	call,
	invite,
	login,
	setupAdmin,
	tokenFrom,
	userIdByName,
} from "./helpers.ts";

describe("passwords", () => {
	it("hashes with a salt and verifies", async () => {
		const a = await hashPassword("hunter22-hunter22");
		const b = await hashPassword("hunter22-hunter22");
		expect(a).not.toBe(b);
		expect(a).toMatch(/^pbkdf2\$sha256\$\d+\$/);
		expect(await verifyPassword("hunter22-hunter22", a)).toBe(true);
		expect(await verifyPassword("hunter22-hunter23", a)).toBe(false);
		expect(await verifyPassword("anything", null)).toBe(false);
		expect(await verifyPassword("anything", "garbage")).toBe(false);
	});
});

describe("first-run setup", () => {
	it("is available until the admin profile is claimed", async () => {
		expect((await call("GET", "/api/auth/setup")).body).toEqual({ available: true });
		const cookie = await setupAdmin();
		const me = await call("GET", "/api/me", { cookie });
		expect(me.body.user).toMatchObject({
			username: "ijaz",
			displayName: "Ijaz",
			emoji: "🥷🏿",
			role: "admin",
		});
		expect((await call("GET", "/api/auth/setup")).body).toEqual({ available: false });
		const again = await call("POST", "/api/auth/setup", {
			body: { code: SETUP_CODE, username: "someone", password: "password123" },
		});
		expect(again.status).toBe(409);
	});

	it("rejects a wrong setup code", async () => {
		const res = await call("POST", "/api/auth/setup", {
			body: { code: "nope", username: "ijaz", password: "password123" },
		});
		expect(res.status).toBe(403);
		expect((await call("GET", "/api/auth/setup")).body).toEqual({ available: true });
	});
});

describe("username and password sign-in", () => {
	it("signs in case-insensitively and rejects wrong passwords with one message", async () => {
		await setupAdmin();
		const ok = await login("  IJAZ ", ADMIN.password);
		expect(ok.status).toBe(200);
		expect(ok.cookie).toMatch(/^mt_session=/);
		const wrong = await login("ijaz", "not-the-password");
		const unknown = await login("nobody", "not-the-password");
		expect(wrong.status).toBe(401);
		expect(unknown.status).toBe(401);
		expect(wrong.body).toEqual(unknown.body);
	});

	it("rate-limits repeated attempts for one username", async () => {
		await setupAdmin();
		const statuses: Array<number> = [];
		for (let i = 0; i < 11; i++) {
			statuses.push((await login("ijaz", "wrong-password")).status);
		}
		expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
		expect(statuses[10]).toBe(429);
	});

	it("logs out by deleting the session", async () => {
		const cookie = await setupAdmin();
		expect((await call("POST", "/api/auth/logout", { cookie })).status).toBe(200);
		expect((await call("GET", "/api/me", { cookie })).status).toBe(401);
	});

	it("changes the password and signs out other devices", async () => {
		const first = await setupAdmin();
		const second = (await login("ijaz", ADMIN.password)).cookie;
		const bad = await call("POST", "/api/auth/password", {
			cookie: second,
			body: { currentPassword: "wrong", newPassword: "new-password-1" },
		});
		expect(bad.status).toBe(400);
		const res = await call("POST", "/api/auth/password", {
			cookie: second,
			body: { currentPassword: ADMIN.password, newPassword: "new-password-1" },
		});
		expect(res.status).toBe(200);
		expect((await call("GET", "/api/me", { cookie: first })).status).toBe(401);
		expect((await call("GET", "/api/me", { cookie: second })).status).toBe(200);
		expect((await login("ijaz", ADMIN.password)).status).toBe(401);
		expect((await login("ijaz", "new-password-1")).status).toBe(200);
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

describe("invite links", () => {
	it("lets an invitee claim a placeholder profile and its history", async () => {
		const admin = await setupAdmin();
		const lucasId = await userIdByName("Lucas");
		await env.DB.prepare(
			"INSERT INTO watch_logs (user_id, target_type, target_id, source) VALUES (?1, 'title', 1, 'import')",
		)
			.bind(lucasId)
			.run();

		const token = await invite(admin, { userId: lucasId });
		const preview = await call("POST", "/api/auth/invite/preview", { body: { token } });
		expect(preview.body).toEqual({
			kind: "invite",
			displayName: "Lucas",
			emoji: "🥬",
			username: null,
			carriedOver: 1,
			group: null,
		});

		const res = await accept(token, "Lucas_Leaf", "lettuce-is-life");
		expect(res.status).toBe(200);
		expect(res.cookie).toBeTruthy();
		expect(res.body.user).toMatchObject({ id: lucasId, username: "lucas_leaf", role: "member" });

		const logs = await env.DB.prepare("SELECT COUNT(*) AS n FROM watch_logs WHERE user_id = ?1")
			.bind(lucasId)
			.first<{ n: number }>();
		expect(logs?.n).toBe(1);

		// The link is single use; afterwards Lucas signs in with his password.
		expect((await accept(token, "other", "lettuce-is-life")).status).toBe(400);
		expect((await login("lucas_leaf", "lettuce-is-life")).status).toBe(200);
	});

	it("keeps the link usable when the username is taken", async () => {
		const admin = await setupAdmin();
		const token = await invite(admin, { userId: await userIdByName("Chuck") });
		expect((await accept(token, "ijaz", "touchdown-22")).status).toBe(409);
		expect((await accept(token, "chuck", "touchdown-22")).status).toBe(200);
	});

	it("validates usernames and passwords", async () => {
		const admin = await setupAdmin();
		const token = await invite(admin, { userId: await userIdByName("Evan") });
		expect((await accept(token, "e", "long-enough-pw")).status).toBe(400);
		expect((await accept(token, "evan", "short")).status).toBe(400);
		expect((await accept(token, undefined, "long-enough-pw")).status).toBe(400);
		expect((await accept(token, "evan", "long-enough-pw")).status).toBe(200);
	});

	it("creates a new profile for an invite not tied to a placeholder", async () => {
		const admin = await setupAdmin();
		const token = await invite(admin, { displayName: "Sam", emoji: "🕷️" });
		const res = await accept(token, "sam", "web-slinger-1");
		expect(res.body.user).toMatchObject({ displayName: "Sam", emoji: "🕷️", role: "member" });
	});

	it("revokes an older link when a new one is made, and refuses claimed profiles", async () => {
		const admin = await setupAdmin();
		const tylerId = await userIdByName("Tyler");
		const first = await invite(admin, { userId: tylerId });
		await invite(admin, { userId: tylerId });
		expect((await accept(first, "tyler", "chomp-chomp-1")).status).toBe(400);

		const claimed = await call("POST", "/api/admin/invites", {
			cookie: admin,
			body: { userId: await userIdByName("Ijaz") },
		});
		expect(claimed.status).toBe(409);
	});

	it("rejects expired links", async () => {
		const admin = await setupAdmin();
		const token = await invite(admin, { userId: await userIdByName("Lucas") });
		await env.DB.prepare("UPDATE invites SET expires_at = ?1")
			.bind(Date.now() - 1)
			.run();
		expect((await accept(token, "lucas", "lettuce-is-life")).status).toBe(400);
	});
});

describe("password reset links", () => {
	it("sets a new password, keeps the username, and signs out old sessions", async () => {
		const admin = await setupAdmin();
		const lucasId = await userIdByName("Lucas");
		await accept(await invite(admin, { userId: lucasId }), "lucas", "lettuce-is-life");
		const oldSession = (await login("lucas", "lettuce-is-life")).cookie;

		const reset = await call("POST", `/api/admin/users/${lucasId}/reset-link`, { cookie: admin });
		expect(reset.status).toBe(201);
		const token = tokenFrom(reset.body.link);
		const preview = await call("POST", "/api/auth/invite/preview", { body: { token } });
		expect(preview.body).toMatchObject({ kind: "reset", username: "lucas" });

		const res = await accept(token, undefined, "romaine-calm-2");
		expect(res.status).toBe(200);
		expect(res.body.user.username).toBe("lucas");
		expect((await call("GET", "/api/me", { cookie: oldSession })).status).toBe(401);
		expect((await login("lucas", "romaine-calm-2")).status).toBe(200);
	});

	it("can't be made for someone who hasn't joined", async () => {
		const admin = await setupAdmin();
		const res = await call("POST", `/api/admin/users/${await userIdByName("Evan")}/reset-link`, {
			cookie: admin,
		});
		expect(res.status).toBe(409);
	});
});

describe("admin guard", () => {
	it("requires a session and the admin role", async () => {
		expect((await call("GET", "/api/admin/users")).status).toBe(401);
		const admin = await setupAdmin();
		const evan = await accept(
			await invite(admin, { userId: await userIdByName("Evan") }),
			"evan",
			"evergreen-123",
		);
		expect((await call("GET", "/api/admin/users", { cookie: evan.cookie })).status).toBe(403);
		expect((await call("GET", "/api/admin/users", { cookie: admin })).status).toBe(200);
	});

	it("never demotes the last admin, but can promote others", async () => {
		const admin = await setupAdmin();
		const ijazId = await userIdByName("Ijaz");
		const demote = await call("PATCH", `/api/admin/users/${ijazId}/role`, {
			cookie: admin,
			body: { role: "member" },
		});
		expect(demote.status).toBe(409);
		const tylerId = await userIdByName("Tyler");
		const promote = await call("PATCH", `/api/admin/users/${tylerId}/role`, {
			cookie: admin,
			body: { role: "admin" },
		});
		expect(promote.status).toBe(200);
	});
});
