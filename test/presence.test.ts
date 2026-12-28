import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import type { ChatEvent, PresenceSnapshot } from "../src/shared/api.ts";
import app from "../src/worker/app.ts";
import { AWAY_GRACE_MS, chatHub } from "../src/worker/chat/hub.ts";
import { ANNOUNCE_AFTER_MS, presenceMessages } from "../src/worker/presence/service.ts";
import { noticeBadges } from "../src/worker/push/events.ts";
import { accept, call, invite, tokenFrom, twoMembers, userIdByName } from "./helpers.ts";

describe("presence rules", () => {
	const audience = [
		{ id: 2, wantsOnline: true },
		{ id: 3, wantsOnline: false },
	];
	const at = 10 * ANNOUNCE_AFTER_MS;

	it("sends nothing about someone who hides their status", () => {
		expect(presenceMessages(1, true, at, { hidden: true, lastSeenAt: null }, audience)).toEqual([]);
	});

	it("asks for an 'is online' pop-up only after a while away, and only from those who want it", () => {
		const back = presenceMessages(1, true, at, { hidden: false, lastSeenAt: 0 }, audience);
		expect(back).toEqual([
			{ event: { type: "presence", id: 1, online: true, at, announce: true }, to: [2] },
			{ event: { type: "presence", id: 1, online: true, at }, to: [3] },
		]);
		const soon = presenceMessages(
			1,
			true,
			at,
			{ hidden: false, lastSeenAt: at - ANNOUNCE_AFTER_MS + 1 },
			audience,
		);
		expect(soon).toEqual([{ event: { type: "presence", id: 1, online: true, at }, to: [2, 3] }]);
		const gone = presenceMessages(1, false, at, { hidden: false, lastSeenAt: 0 }, audience);
		expect(gone).toEqual([{ event: { type: "presence", id: 1, online: false, at }, to: [2, 3] }]);
	});
});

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
	return socket;
}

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

/** Waits a moment and checks nothing matching arrived. */
async function none(socket: Socket, check: (e: ChatEvent) => boolean) {
	await sleep(150);
	expect(socket.events.filter(check)).toEqual([]);
}

const presence = (cookie: string) =>
	call("GET", "/api/presence", { cookie }) as Promise<{ status: number; body: PresenceSnapshot }>;

const about = (id: number) => (e: ChatEvent) => e.type === "presence" && e.id === id;

/** Leaves every grace period behind (a later clock), so nobody is left half-online. */
const settleAll = () => chatHub().settle(Date.now() + 10 * 60_000);

describe("online status", () => {
	let admin: string;
	let adminId: number;
	let lucas: string;
	let lucasId: number;

	beforeEach(async () => {
		({ admin, adminId, lucas, lucasId } = await twoMembers());
		await settleAll();
	});

	afterEach(async () => {
		for (const ws of open.splice(0)) {
			ws.close(1000, "done");
		}
		await sleep(50);
		await settleAll();
	});

	it("shows people as online while their app is visible, with a grace period on leaving", async () => {
		const watcher = await connect(admin);
		const phone = await connect(lucas);
		// Connected but not yet visible: not online.
		expect((await presence(admin)).body.people).toEqual([
			{
				id: lucasId,
				username: "lucas",
				displayName: "Lucas",
				emoji: "🥬",
				online: false,
				lastSeenAt: null,
			},
		]);
		phone.ws.send("here");
		const came = await until(watcher, about(lucasId));
		// First time ever: worth announcing.
		expect(came).toMatchObject({ online: true, announce: true });
		expect((await presence(admin)).body.people[0]).toMatchObject({ id: lucasId, online: true });

		// Switching away and straight back doesn't show them leaving.
		watcher.events.length = 0;
		phone.ws.send("away");
		await sleep(50);
		phone.ws.send("here");
		await none(watcher, about(lucasId));

		// Gone for good: offline once the grace period is over, with when they left.
		phone.ws.close(1000, "bye");
		await sleep(50);
		expect((await presence(admin)).body.people[0]?.online).toBe(true);
		await chatHub().settle(Date.now() + AWAY_GRACE_MS + 1000);
		const left = await until(watcher, about(lucasId));
		expect(left).toMatchObject({ online: false });
		const snapshot = (await presence(admin)).body.people[0];
		expect(snapshot?.online).toBe(false);
		expect(snapshot?.lastSeenAt).toBeGreaterThan(Date.now() - 60_000);

		// Back within half an hour: online again, but no pop-up.
		watcher.events.length = 0;
		const again = await connect(lucas);
		again.ws.send("here");
		const back = await until(watcher, about(lucasId));
		expect(back).toMatchObject({ online: true });
		expect("announce" in back).toBe(false);
	});

	it("leaves out the 'is online' pop-up for people who turned it off", async () => {
		await call("PUT", "/api/push/prefs", { cookie: admin, body: { online: false } });
		const watcher = await connect(admin);
		const phone = await connect(lucas);
		phone.ws.send("here");
		const came = await until(watcher, about(lucasId));
		expect(came).toMatchObject({ online: true });
		expect("announce" in came).toBe(false);
	});

	it("closes sockets that stop answering", async () => {
		const watcher = await connect(admin);
		const phone = await connect(lucas);
		phone.ws.send("here");
		await until(watcher, about(lucasId));
		watcher.events.length = 0;
		// Two minutes with no pings, then the grace period.
		await chatHub().settle(Date.now() + 120_000);
		await chatHub().settle(Date.now() + 120_000 + AWAY_GRACE_MS + 1000);
		expect(await until(watcher, about(lucasId))).toMatchObject({ online: false });
	});

	it("hides your status, and everyone else's from you, when you ask", async () => {
		const watcher = await connect(admin);
		const phone = await connect(lucas);
		phone.ws.send("here");
		await until(watcher, about(lucasId));
		watcher.events.length = 0;

		const hide = await call("PUT", "/api/presence", { cookie: lucas, body: { hidden: true } });
		expect(hide.status).toBe(200);
		expect(hide.body).toEqual({ hidden: true, people: [] });
		expect(await until(watcher, about(lucasId))).toMatchObject({ online: false, at: null });
		expect((await presence(admin)).body.people).toEqual([]);

		// While hidden, they don't hear about others either, and coming and going says nothing.
		const lucasSocket = await connect(lucas);
		const adminPhone = await connect(admin);
		adminPhone.ws.send("here");
		await none(lucasSocket, about(adminId));
		watcher.events.length = 0;
		phone.ws.close(1000, "bye");
		await sleep(50);
		await chatHub().settle(Date.now() + AWAY_GRACE_MS + 1000);
		await none(watcher, about(lucasId));

		// Showing it again tells the circle how they are now.
		lucasSocket.ws.send("here");
		await call("PUT", "/api/presence", { cookie: lucas, body: { hidden: false } });
		expect(await until(watcher, about(lucasId))).toMatchObject({ online: true });
	});

	it("is only shared within your circle", async () => {
		// Sam joins a group of Lucas's that the admin isn't in.
		const group = await call("POST", "/api/groups", {
			cookie: lucas,
			body: { name: "Side crew", emoji: "🎬" },
		});
		const link = await call("POST", `/api/groups/${group.body.id}/invites`, {
			cookie: lucas,
			body: {},
		});
		const sam = await accept(tokenFrom(link.body.link), "sam", "brand-new-pass-1");
		const samId = sam.body.user.id as number;
		const watcher = await connect(admin);
		const samPhone = await connect(sam.cookie ?? "");
		samPhone.ws.send("here");
		await none(watcher, about(samId));
		expect((await presence(admin)).body.people.map((p) => p.id)).toEqual([lucasId]);
		expect(
			(await presence(sam.cookie ?? "")).body.people.map((p) => p.id).toSorted((a, b) => a - b),
		).toEqual([lucasId]);
	});

	it("leaves out people who haven't joined", async () => {
		const chuck = await userIdByName("Chuck");
		expect((await presence(admin)).body.people.map((p) => p.id)).not.toContain(chuck);
	});
});

describe("pop-ups", () => {
	let admin: string;
	let lucas: string;
	let lucasId: number;

	beforeEach(async () => {
		({ admin, lucas, lucasId } = await twoMembers());
	});

	afterEach(async () => {
		for (const ws of open.splice(0)) {
			ws.close(1000, "done");
		}
		await sleep(50);
		await settleAll();
	});

	const notice = (kind: string) => (e: ChatEvent) => e.type === "notice" && e.notice.kind === kind;

	it("pops up what a push would say, even with no device, unless that kind is off", async () => {
		const phone = await connect(lucas);
		await call("POST", `/api/chat/threads/dm:${lucasId}/messages`, {
			cookie: admin,
			body: { body: "Doomsday Friday?" },
		});
		const got = await until(phone, notice("dms"));
		expect(got).toMatchObject({
			notice: { title: "Ijaz 🥷🏿", body: "Doomsday Friday?", url: "/chat/messages/ijaz" },
		});
		// Nothing was queued for push: Lucas has no device.
		const queued = await env.DB.prepare("SELECT COUNT(*) AS n FROM push_outbox").first<{
			n: number;
		}>();
		expect(queued?.n).toBe(0);

		await call("PUT", "/api/push/prefs", { cookie: lucas, body: { dms: false } });
		phone.events.length = 0;
		await call("POST", `/api/chat/threads/dm:${lucasId}/messages`, {
			cookie: admin,
			body: { body: "Hello?" },
		});
		await until(phone, (e) => e.type === "message");
		await none(phone, notice("dms"));
	});

	it("pops up new badges for the person who earned them", async () => {
		const phone = await connect(lucas);
		await noticeBadges(env.DB, [{ userId: lucasId, key: "critic" }]);
		expect(await until(phone, notice("badges"))).toMatchObject({
			notice: { title: "✍️ Badge earned: Critic", url: "/u/lucas#badges" },
		});
	});

	it("pops up group room messages for members who turned those on", async () => {
		const chuckId = await userIdByName("Chuck");
		const token = await invite(admin, { userId: chuckId });
		const chuck = await accept(token, "chuck", "touchdown-pass-1");
		const phone = await connect(chuck.cookie ?? "");
		// The group room starts off; Chuck turns it on.
		await call("PUT", "/api/push/prefs", { cookie: chuck.cookie ?? "", body: { crew: true } });
		await call("POST", "/api/chat/threads/crew/messages", {
			cookie: lucas,
			body: { body: "Snacks?" },
		});
		expect(await until(phone, notice("crew"))).toMatchObject({
			notice: { body: "Lucas 🥬: Snacks?" },
		});
	});
});
