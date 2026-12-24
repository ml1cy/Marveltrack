import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import type { ChatEvent } from "../src/shared/api.ts";
import app from "../src/worker/app.ts";
import {
	audience,
	groupReactions,
	parseRef,
	preview,
	threadRef,
} from "../src/worker/chat/rules.ts";
import type { Fixture } from "./helpers.ts";
import { accept, call, invite, seedCatalog, twoMembers, userIdByName } from "./helpers.ts";

describe("chat rules", () => {
	it("turns refs into threads and back", () => {
		expect(parseRef("crew", 3, 1)).toEqual({ kind: "crew", thread: "crew:1", groupId: 1 });
		expect(parseRef("crew", 3, null)).toBeNull();
		expect(parseRef("title:12", 3, 2)).toEqual({
			kind: "item",
			thread: "title:2:12",
			groupId: 2,
			key: "title:12",
			targetType: "title",
			targetId: 12,
		});
		expect(parseRef("title:12", 3, null)).toBeNull();
		expect(parseRef("dm:7", 3, 1)).toEqual({ kind: "dm", thread: "dm:3:7", otherId: 7 });
		expect(parseRef("dm:2", 3, null)).toEqual({ kind: "dm", thread: "dm:2:3", otherId: 2 });
		for (const bad of [
			"dm:3",
			"episode:4",
			"title:0",
			"title:01",
			"title:1:2",
			"title:",
			"x",
			"dm:-1",
		]) {
			expect(parseRef(bad, 3, 1)).toBeNull();
		}
		expect(threadRef("dm:2:3", 3, [])).toEqual({
			kind: "dm",
			ref: "dm:2",
			otherId: 2,
			groupId: null,
			key: null,
		});
		expect(threadRef("dm:2:4", 3, [1])).toBeNull();
		expect(threadRef("season:1:5", 3, [1])).toEqual({
			kind: "item",
			ref: "season:5",
			otherId: null,
			groupId: 1,
			key: "season:5",
		});
		// Another group's threads aren't yours.
		expect(threadRef("season:2:5", 3, [1])).toBeNull();
		expect(threadRef("crew:2", 3, [1])).toBeNull();
		expect(threadRef("crew:2", 3, [1, 2])?.ref).toBe("crew");
		expect(audience("dm:2:3")).toEqual({ users: [2, 3] });
		expect(audience("crew:4")).toEqual({ group: 4 });
		expect(audience("title:4:9")).toEqual({ group: 4 });
	});

	it("hides previews that would spoil", () => {
		const m = {
			body: "  Tony   dies\nat the end ",
			spoiler: false,
			deleted: false,
			hasItem: false,
		};
		expect(preview(m, true)).toBe("Tony dies at the end");
		expect(preview(m, false)).toBeNull();
		expect(preview({ ...m, spoiler: true }, true)).toBeNull();
		expect(preview({ ...m, deleted: true }, false)).toBe("Message deleted");
		expect(preview({ ...m, body: "", hasItem: true }, true)).toBe("Shared a pick");
		expect(preview({ ...m, body: "x".repeat(200) }, true)).toHaveLength(80);
	});

	it("groups reactions by emoji in first-use order", () => {
		expect(
			groupReactions([
				{ emoji: "🔥", userId: 2 },
				{ emoji: "👍", userId: 1 },
				{ emoji: "🔥", userId: 1 },
			]),
		).toEqual([
			{ emoji: "🔥", userIds: [2, 1] },
			{ emoji: "👍", userIds: [1] },
		]);
	});
});

type Socket = { ws: WebSocket; events: Array<ChatEvent> };
const open: Array<WebSocket> = [];

async function connect(cookie: string, origin = "https://tracker.example") {
	const res = await app.request(
		"https://tracker.example/api/chat/ws",
		{ headers: { Upgrade: "websocket", cookie, origin } },
		env,
	);
	const ws = res.webSocket;
	if (!ws) {
		return { status: res.status, socket: null };
	}
	ws.accept();
	open.push(ws);
	const socket: Socket = { ws, events: [] };
	ws.addEventListener("message", (e) => socket.events.push(JSON.parse(String(e.data))));
	return { status: res.status, socket };
}

const sleep = (ms: number) =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, ms);
	});

async function until(socket: Socket, check: (e: ChatEvent) => boolean): Promise<ChatEvent> {
	for (let i = 0; i < 200; i++) {
		const found = socket.events.find(check);
		if (found) {
			return found;
		}
		await sleep(10);
	}
	throw new Error(`no matching event; got ${JSON.stringify(socket.events)}`);
}

describe("chat API", () => {
	let fx: Fixture;
	let admin: string;
	let adminId: number;
	let lucas: string;
	let lucasId: number;

	beforeEach(async () => {
		({ admin, adminId, lucas, lucasId } = await twoMembers());
		fx = await seedCatalog();
	});

	afterEach(() => {
		for (const ws of open.splice(0)) {
			ws.close(1000, "done");
		}
	});

	const post = (cookie: string, ref: string, body: unknown) =>
		call("POST", `/api/chat/threads/${ref}/messages`, { cookie, body });

	it("runs the crew room: post, page, edit, react, delete", async () => {
		const first = await post(lucas, "crew", { body: "  Movie night Friday?  " });
		expect(first.status).toBe(201);
		expect(first.body.message).toMatchObject({
			thread: "crew:1",
			userId: lucasId,
			body: "Movie night Friday?",
			spoiler: false,
			item: null,
			deleted: false,
		});
		const share = await post(admin, "crew", {
			body: "",
			item: { targetType: "title", targetId: fx.ironMan },
		});
		expect(share.body.message.item).toMatchObject({ name: "Iron Man", targetId: fx.ironMan });
		expect((await post(admin, "crew", { body: "   " })).status).toBe(400);
		expect((await post(admin, "crew", { body: "x".repeat(1001) })).status).toBe(400);
		expect(
			(
				await post(admin, "crew", {
					body: "hi",
					item: { targetType: "title", targetId: fx.daredevil },
				})
			).status,
		).toBe(400);

		const view = await call("GET", "/api/chat/threads/crew", { cookie: admin });
		expect(view.status).toBe(200);
		expect(view.body.messages.map((m: any) => m.body)).toEqual(["Movie night Friday?", ""]);
		expect(view.body).toMatchObject({ kind: "crew", viewerWatched: true, hasMore: false });

		const id = first.body.message.id;
		expect(
			(await call("PATCH", `/api/chat/messages/${id}`, { cookie: admin, body: { body: "no" } }))
				.status,
		).toBe(403);
		const edited = await call("PATCH", `/api/chat/messages/${id}`, {
			cookie: lucas,
			body: { body: "Movie night Saturday?", spoiler: true },
		});
		expect(edited.body.message).toMatchObject({ body: "Movie night Saturday?", spoiler: true });
		expect(edited.body.message.editedAt).toBeTypeOf("number");

		const react = (cookie: string, emoji: string, on: boolean) =>
			call("POST", `/api/chat/messages/${id}/reactions`, { cookie, body: { emoji, on } });
		await react(admin, "🔥", true);
		await react(admin, "🔥", true);
		const both = await react(lucas, "🔥", true);
		expect(both.body.message.reactions).toEqual([{ emoji: "🔥", userIds: [adminId, lucasId] }]);
		expect((await react(lucas, "🦄", true)).status).toBe(400);
		const off = await react(admin, "🔥", false);
		expect(off.body.message.reactions).toEqual([{ emoji: "🔥", userIds: [lucasId] }]);

		// Admins tidy the crew room; members can't delete others' messages.
		const shareId = share.body.message.id;
		expect((await call("DELETE", `/api/chat/messages/${shareId}`, { cookie: lucas })).status).toBe(
			403,
		);
		const gone = await call("DELETE", `/api/chat/messages/${id}`, { cookie: admin });
		expect(gone.body.message).toMatchObject({ deleted: true, body: "", reactions: [] });
		expect((await react(lucas, "👍", true)).status).toBe(409);
		expect((await call("GET", "/api/chat/threads/crew")).status).toBe(401);
	});

	it("pages back through history", async () => {
		const stmts = Array.from({ length: 55 }, (_, i) =>
			env.DB.prepare(
				"INSERT INTO chat_messages (thread, user_id, body) VALUES ('crew:1', ?1, ?2)",
			).bind(lucasId, `m${i}`),
		);
		await env.DB.batch(stmts);
		const page = await call("GET", "/api/chat/threads/crew", { cookie: admin });
		expect(page.body.messages).toHaveLength(50);
		expect(page.body.messages[0].body).toBe("m5");
		expect(page.body.messages.at(-1).body).toBe("m54");
		expect(page.body.hasMore).toBe(true);
		const older = await call("GET", `/api/chat/threads/crew?before=${page.body.messages[0].id}`, {
			cookie: admin,
		});
		expect(older.body.messages.map((m: any) => m.body)).toEqual(["m0", "m1", "m2", "m3", "m4"]);
		expect(older.body.hasMore).toBe(false);
	});

	it("keeps item threads to things you can discuss, and knows who's seen them", async () => {
		expect(
			(await post(lucas, `title:${fx.daredevil}`, { body: "a show, not a season" })).status,
		).toBe(404);
		expect((await post(lucas, "episode:1", { body: "no" })).status).toBe(404);
		expect((await post(lucas, "title:99999", { body: "no" })).status).toBe(404);

		await call("POST", "/api/watch", {
			cookie: lucas,
			body: { targetType: "title", targetId: fx.ironMan },
		});
		const said = await post(lucas, `title:${fx.ironMan}`, { body: "I am Iron Man", spoiler: true });
		expect(said.status).toBe(201);
		// Item threads blur by watch state, so the flag isn't kept.
		expect(said.body.message.spoiler).toBe(false);

		const mine = await call("GET", `/api/chat/threads/title:${fx.ironMan}`, { cookie: lucas });
		expect(mine.body).toMatchObject({
			kind: "item",
			viewerWatched: true,
			item: { name: "Iron Man" },
		});
		const theirs = await call("GET", `/api/chat/threads/title:${fx.ironMan}`, { cookie: admin });
		expect(theirs.body.viewerWatched).toBe(false);
		expect(
			(await call("GET", `/api/chat/threads/season:${fx.s2}`, { cookie: admin })).body.messages,
		).toEqual([]);
	});

	it("keeps DMs between the two of them", async () => {
		const chuckId = await userIdByName("Chuck");
		const tylerId = await userIdByName("Tyler");
		const chuck = (
			await accept(await invite(admin, { userId: chuckId }), "chuck", "touchdown-1234")
		).cookie!;

		expect((await post(lucas, `dm:${lucasId}`, { body: "me" })).status).toBe(404);
		// Tyler hasn't joined yet: a placeholder can't be messaged.
		expect((await post(lucas, `dm:${tylerId}`, { body: "hi" })).status).toBe(404);
		const hi = await post(lucas, `dm:${adminId}`, { body: "psst" });
		expect(hi.status).toBe(201);
		expect(hi.body.message.thread).toBe(
			`dm:${Math.min(lucasId, adminId)}:${Math.max(lucasId, adminId)}`,
		);

		const view = await call("GET", `/api/chat/threads/dm:${lucasId}`, { cookie: admin });
		expect(view.body).toMatchObject({ kind: "dm", ref: `dm:${lucasId}`, other: { id: lucasId } });
		expect(view.body.messages.map((m: any) => m.body)).toEqual(["psst"]);

		// Chuck can't touch it, and can't tell it exists.
		const id = hi.body.message.id;
		expect(
			(
				await call("POST", `/api/chat/messages/${id}/reactions`, {
					cookie: chuck,
					body: { emoji: "👍", on: true },
				})
			).status,
		).toBe(404);
		expect((await call("DELETE", `/api/chat/messages/${id}`, { cookie: chuck })).status).toBe(404);
		// Not even an admin deletes someone else's DM.
		const back = await post(admin, `dm:${lucasId}`, { body: "hey" });
		expect(
			(await call("DELETE", `/api/chat/messages/${back.body.message.id}`, { cookie: lucas }))
				.status,
		).toBe(403);
		const chuckInbox = await call("GET", "/api/chat", { cookie: chuck });
		expect(chuckInbox.body.dms).toEqual([]);
		expect(chuckInbox.body.unread).toBe(0);
	});

	it("counts unread for the crew, DMs and followed threads", async () => {
		await post(admin, "crew", { body: "one" });
		await post(admin, "crew", { body: "two" });
		await post(admin, `dm:${lucasId}`, { body: "dm" });
		const item = await post(admin, `title:${fx.ironMan}`, { body: "spoilery" });

		let inbox = (await call("GET", "/api/chat", { cookie: lucas })).body;
		expect(inbox.crew).toMatchObject({ unread: 2, last: { preview: "two" } });
		expect(inbox.dms).toHaveLength(1);
		expect(inbox.dms[0]).toMatchObject({ ref: `dm:${adminId}`, unread: 1, other: { id: adminId } });
		// Not followed yet, and Lucas hasn't seen Iron Man: no count, no preview.
		expect(inbox.threads[0]).toMatchObject({
			ref: `title:${fx.ironMan}`,
			following: false,
			unread: 0,
			last: { preview: null },
		});
		expect(inbox.unread).toBe(3);

		// Reading an item thread doesn't follow it.
		await call("POST", `/api/chat/threads/title:${fx.ironMan}/read`, {
			cookie: lucas,
			body: { lastId: 1e9 },
		});
		expect(
			(await call("GET", `/api/chat/threads/title:${fx.ironMan}`, { cookie: lucas })).body
				.following,
		).toBe(false);

		const crew = await call("GET", "/api/chat/threads/crew", { cookie: lucas });
		const lastId = crew.body.messages.at(-1).id;
		const read = await call("POST", "/api/chat/threads/crew/read", {
			cookie: lucas,
			body: { lastId: 1e9 },
		});
		expect(read.body).toEqual({ thread: "crew:1", lastReadId: lastId });
		await call("PUT", `/api/chat/threads/title:${fx.ironMan}/follow`, { cookie: lucas });
		await post(admin, `title:${fx.ironMan}`, { body: "more" });

		expect(
			(await call("GET", `/api/chat/threads/title:${fx.ironMan}`, { cookie: lucas })).body
				.following,
		).toBe(true);
		inbox = (await call("GET", "/api/chat", { cookie: lucas })).body;
		expect(inbox.crew.unread).toBe(0);
		expect(inbox.threads[0]).toMatchObject({ following: true, unread: 1 });
		expect(inbox.unread).toBe(2);
		// The author's own messages never count.
		expect((await call("GET", "/api/chat", { cookie: admin })).body.unread).toBe(0);

		// Reading backwards doesn't move the marker back.
		await call("POST", "/api/chat/threads/crew/read", { cookie: lucas, body: { lastId: 1 } });
		const again = await call("GET", "/api/chat/threads/crew", { cookie: lucas });
		expect(again.body.lastReadId).toBe(lastId);
		expect(item.status).toBe(201);
		await call("DELETE", `/api/chat/threads/title:${fx.ironMan}/follow`, { cookie: lucas });
		expect((await call("GET", "/api/chat", { cookie: lucas })).body.unread).toBe(1);
	});

	it("rate-limits a flood", async () => {
		const results = [];
		for (let i = 0; i < 31; i++) {
			results.push((await post(lucas, "crew", { body: `spam ${i}` })).status);
		}
		expect(results.slice(0, 30).every((s) => s === 201)).toBe(true);
		expect(results[30]).toBe(429);
	});

	it("delivers live, and DMs only to the two of them", async () => {
		const chuckId = await userIdByName("Chuck");
		const chuck = (
			await accept(await invite(admin, { userId: chuckId }), "chuck", "touchdown-1234")
		).cookie!;
		expect((await connect(lucas, "https://evil.example")).status).toBe(403);
		const l = (await connect(lucas)).socket!;
		const c = (await connect(chuck)).socket!;
		const a = (await connect(admin)).socket!;

		await post(admin, "crew", { body: "everyone" });
		for (const s of [l, c, a]) {
			const e = await until(s, (x) => x.type === "message" && x.message.body === "everyone");
			expect(e).toMatchObject({ type: "message", message: { thread: "crew:1", userId: adminId } });
		}

		const dm = await post(admin, `dm:${lucasId}`, { body: "just you" });
		await until(l, (x) => x.type === "message" && x.message.body === "just you");
		await until(a, (x) => x.type === "message" && x.message.body === "just you");
		await call("POST", `/api/chat/messages/${dm.body.message.id}/reactions`, {
			cookie: lucas,
			body: { emoji: "❤️", on: true },
		});
		const update = await until(l, (x) => x.type === "update");
		expect(update).toMatchObject({ message: { reactions: [{ emoji: "❤️", userIds: [lucasId] }] } });

		await call("POST", `/api/chat/threads/dm:${adminId}/read`, {
			cookie: lucas,
			body: { lastId: dm.body.message.id },
		});
		await until(l, (x) => x.type === "read");

		// Give stray deliveries a moment, then check Chuck saw nothing private.
		await sleep(50);
		expect(c.events.some((x) => x.type !== "message" || x.message.thread !== "crew:1")).toBe(false);
		expect(a.events.some((x) => x.type === "read")).toBe(false);
	});
});
