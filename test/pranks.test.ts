import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import type { ChatEvent } from "../src/shared/api.ts";
import app from "../src/worker/app.ts";
import { chatHub } from "../src/worker/chat/hub.ts";
import { call, twoMembers } from "./helpers.ts";

type Socket = { ws: WebSocket; events: Array<ChatEvent> };
const open: Array<WebSocket> = [];

const sleep = (ms: number) =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, ms);
	});

async function connect(cookie: string): Promise<Socket> {
	const res = await app.request(
		"https://tracker.example/api/chat/ws",
		{ headers: { Upgrade: "websocket", cookie, origin: "https://tracker.example" } },
		env,
	);
	const ws = res.webSocket;
	if (!ws) {
		throw new Error(`no socket (${res.status})`);
	}
	ws.accept();
	open.push(ws);
	const socket: Socket = { ws, events: [] };
	ws.addEventListener("message", (e) => socket.events.push(JSON.parse(String(e.data))));
	ws.send("here");
	return socket;
}

async function prankOn(socket: Socket) {
	for (let i = 0; i < 200; i++) {
		const found = socket.events.find((e) => e.type === "prank");
		if (found?.type === "prank") {
			return found.prank;
		}
		await sleep(10);
	}
	throw new Error(`no prank; got ${JSON.stringify(socket.events)}`);
}

const settleAll = () => chatHub().settle(Date.now() + 10 * 60_000);

describe("pranks", () => {
	let admin: string;
	let lucas: string;
	let lucasId: number;

	beforeEach(async () => {
		({ admin, lucas, lucasId } = await twoMembers());
		await settleAll();
	});

	afterEach(async () => {
		for (const ws of open.splice(0)) {
			ws.close(1000, "done");
		}
		await sleep(50);
		await settleAll();
	});

	it("are the site owner's alone, not every admin's", async () => {
		const me = await call("GET", "/api/me", { cookie: admin });
		expect(me.body.user.owner).toBe(true);

		await env.DB.prepare("UPDATE users SET role = 'admin' WHERE id = ?1").bind(lucasId).run();
		const lucasMe = await call("GET", "/api/me", { cookie: lucas });
		expect(lucasMe.body.user.role).toBe("admin");
		expect(lucasMe.body.user.owner).toBeUndefined();
		expect((await call("GET", "/api/pranks", { cookie: lucas })).status).toBe(404);
		const sent = await call("POST", "/api/pranks", {
			cookie: lucas,
			body: { to: [1], prank: { kind: "snap" } },
		});
		expect(sent.status).toBe(404);
	});

	it("lists who has the app open and sends to them", async () => {
		const before = await call("GET", "/api/pranks", { cookie: admin });
		expect(before.status).toBe(200);
		// People who've joined, the owner first (to try pranks on themselves).
		expect(before.body.people).toEqual([
			expect.objectContaining({ username: "ijaz", you: true, online: false }),
			expect.objectContaining({
				id: lucasId,
				username: "lucas",
				online: false,
				background: false,
				hidden: false,
				you: false,
			}),
		]);

		const phone = await connect(lucas);
		await sleep(50);
		const after = await call("GET", "/api/pranks", { cookie: admin });
		expect(after.body.people[1].online).toBe(true);

		const res = await call("POST", "/api/pranks", {
			cookie: admin,
			body: {
				to: [lucasId],
				prank: { kind: "ad", preset: "skrulls", custom: null, every: 30, minutes: 5 },
			},
		});
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ delivered: [lucasId], waiting: [], offline: [], unknown: [] });
		expect(await prankOn(phone)).toMatchObject({ kind: "ad", preset: "skrulls", every: 30 });

		// App in the background: it still gets there, and waits for them.
		phone.ws.send("away");
		await sleep(50);
		const list = await call("GET", "/api/pranks", { cookie: admin });
		expect(list.body.people[1]).toMatchObject({ online: false, background: true });
		const snap = await call("POST", "/api/pranks", {
			cookie: admin,
			body: { to: [lucasId], prank: { kind: "snap" } },
		});
		expect(snap.body).toEqual({ delivered: [], waiting: [lucasId], offline: [], unknown: [] });

		// Closed the app a moment ago (still inside the online grace period): not reached.
		phone.ws.close(1000, "bye");
		await sleep(50);
		const gone = await call("POST", "/api/pranks", {
			cookie: admin,
			body: { to: [lucasId], prank: { kind: "snap" } },
		});
		expect(gone.body).toEqual({ delivered: [], waiting: [], offline: [lucasId], unknown: [] });
	});

	it("doesn't reveal whether someone who hides their status is in", async () => {
		await connect(lucas);
		await env.DB.prepare("UPDATE users SET presence_hidden = 1 WHERE id = ?1").bind(lucasId).run();
		const list = await call("GET", "/api/pranks", { cookie: admin });
		expect(list.body.people[1]).toMatchObject({ online: false, background: false, hidden: true });
		const res = await call("POST", "/api/pranks", {
			cookie: admin,
			body: { to: [lucasId], prank: { kind: "flip", seconds: 10 } },
		});
		expect(res.body).toEqual({ delivered: [], waiting: [], offline: [], unknown: [lucasId] });
	});

	it("lets the owner try one on themselves, on every device they have open", async () => {
		const meId = (await call("GET", "/api/me", { cookie: admin })).body.user.id;
		// Hiding your status doesn't hide it from yourself.
		await env.DB.prepare("UPDATE users SET presence_hidden = 1 WHERE id = ?1").bind(meId).run();
		const laptop = await connect(admin);
		const phone = await connect(admin);
		phone.ws.send("away");
		await sleep(50);
		const list = await call("GET", "/api/pranks", { cookie: admin });
		expect(list.body.people[0]).toMatchObject({ id: meId, you: true, online: true, hidden: false });
		const res = await call("POST", "/api/pranks", {
			cookie: admin,
			body: { to: [meId], prank: { kind: "flip", seconds: 10 } },
		});
		expect(res.body).toEqual({ delivered: [meId], waiting: [], offline: [], unknown: [] });
		expect(await prankOn(laptop)).toMatchObject({ kind: "flip" });
		expect(await prankOn(phone)).toMatchObject({ kind: "flip" });
	});

	it("checks what's sent", async () => {
		const send = (prank: unknown, to = [lucasId]) =>
			call("POST", "/api/pranks", { cookie: admin, body: { to, prank } });
		const toast = { kind: "toast", emoji: "🦎", title: "Hi", body: "", url: null };
		expect((await send(toast)).status).toBe(200);
		expect((await send({ ...toast, url: "/catalog?view=matrix" })).status).toBe(200);
		// Links stay inside the app.
		expect((await send({ ...toast, url: "https://example.com" })).status).toBe(400);
		expect((await send({ ...toast, url: "//example.com" })).status).toBe(400);
		// Only the offered timings.
		expect((await send({ kind: "flip", seconds: 999 })).status).toBe(400);
		expect(
			(await send({ kind: "ad", preset: null, custom: null, every: 5, minutes: 5 })).status,
		).toBe(400);
		// Nobody, or nobody who's joined.
		expect((await send({ kind: "snap" }, [])).status).toBe(400);
		expect((await send({ kind: "snap" }, [99_999])).status).toBe(400);
	});
});
