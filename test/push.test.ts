import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { base64url, fromBase64url } from "../src/worker/lib/crypto.ts";
import { chatPreview } from "../src/worker/push/events.ts";
import {
	deviceLabel,
	flushPush,
	isPushEndpoint,
	notify,
	parsePrefs,
} from "../src/worker/push/service.ts";
import { ecdhWith, encrypt, loadVapidKey, vapidHeader } from "../src/worker/push/webpush.ts";
import { sendPartyReminders } from "../src/worker/social/discord.ts";
import type { Fixture } from "./helpers.ts";
import { call, seedCatalog, twoMembers } from "./helpers.ts";

const enc = new TextEncoder();

// ---------- The browser's side: keys and decryption (RFC 8291) ----------

type Browser = {
	pair: CryptoKeyPair;
	pub: Uint8Array<ArrayBuffer>;
	auth: Uint8Array<ArrayBuffer>;
	p256dh: string;
	authKey: string;
};

async function browser(): Promise<Browser> {
	const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
		"deriveBits",
	])) as CryptoKeyPair;
	const pub = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
	const auth = crypto.getRandomValues(new Uint8Array(16));
	return { pair, pub, auth, p256dh: base64url(pub), authKey: base64url(auth) };
}

async function hkdf(
	salt: Uint8Array<ArrayBuffer>,
	ikm: Uint8Array<ArrayBuffer>,
	info: Uint8Array<ArrayBuffer>,
	bytes: number,
) {
	const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
	return new Uint8Array(
		await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8),
	);
}

const join = (...parts: Array<Uint8Array>) => {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
};

async function decrypt(b: Browser, body: Uint8Array<ArrayBuffer>): Promise<string> {
	const salt = body.slice(0, 16);
	expect(new DataView(body.buffer, body.byteOffset).getUint32(16)).toBe(4096);
	const idlen = body[20]!;
	const asPublic = body.slice(21, 21 + idlen);
	const ciphertext = body.slice(21 + idlen);
	const peer = await crypto.subtle.importKey(
		"raw",
		asPublic,
		{ name: "ECDH", namedCurve: "P-256" },
		false,
		[],
	);
	const shared = new Uint8Array(
		await crypto.subtle.deriveBits(ecdhWith(peer), b.pair.privateKey, 256),
	);
	const ikm = await hkdf(b.auth, shared, join(enc.encode("WebPush: info\0"), b.pub, asPublic), 32);
	const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
	const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
	const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
	const padded = new Uint8Array(
		await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aes, ciphertext),
	);
	let end = padded.length - 1;
	while (padded[end] === 0) {
		end--;
	}
	expect(padded[end]).toBe(2);
	return new TextDecoder().decode(padded.slice(0, end));
}

async function newVapidSecret(): Promise<string> {
	const { privateKey } = (await crypto.subtle.generateKey(
		{ name: "ECDSA", namedCurve: "P-256" },
		true,
		["sign", "verify"],
	)) as CryptoKeyPair;
	return JSON.stringify(await crypto.subtle.exportKey("jwk", privateKey));
}

describe("web push encryption", () => {
	it("encrypts so only the browser can read it", async () => {
		const b = await browser();
		const text = JSON.stringify({ title: "Chuck 🏈", body: "Party at 8 — bring snacks" });
		const body = await encrypt({ p256dh: b.p256dh, auth: b.authKey }, enc.encode(text));
		expect(await decrypt(b, body)).toBe(text);
		// A fresh key and salt every time.
		const again = await encrypt({ p256dh: b.p256dh, auth: b.authKey }, enc.encode(text));
		expect(base64url(again.slice(0, 16))).not.toBe(base64url(body.slice(0, 16)));
		await expect(
			encrypt({ p256dh: b.p256dh.slice(4), auth: b.authKey }, enc.encode(text)),
		).rejects.toThrow();
		await expect(
			encrypt({ p256dh: b.p256dh, auth: b.authKey }, new Uint8Array(4000)),
		).rejects.toThrow("too long");
	});

	it("signs a VAPID token for the push service's origin", async () => {
		expect(await loadVapidKey(undefined, "x")).toBeNull();
		expect(await loadVapidKey("not json", "x")).toBeNull();
		expect(await loadVapidKey(JSON.stringify({ kty: "EC", crv: "P-256" }), "x")).toBeNull();
		const key = (await loadVapidKey(await newVapidSecret(), "https://tracker.example"))!;
		const header = await vapidHeader(key, "https://fcm.googleapis.com/fcm/send/abc", 1_000_000);
		const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
		expect(k).toBe(key.publicKey);
		const [h, c, s] = token!.split(".");
		const claims = JSON.parse(new TextDecoder().decode(fromBase64url(c!)));
		expect(claims).toEqual({
			aud: "https://fcm.googleapis.com",
			exp: 1000 + 12 * 3600,
			sub: "https://tracker.example",
		});
		const pub = await crypto.subtle.importKey(
			"raw",
			fromBase64url(k!),
			{ name: "ECDSA", namedCurve: "P-256" },
			false,
			["verify"],
		);
		expect(
			await crypto.subtle.verify(
				{ name: "ECDSA", hash: "SHA-256" },
				pub,
				fromBase64url(s!),
				enc.encode(`${h}.${c}`),
			),
		).toBe(true);
	});
});

describe("push rules", () => {
	it("accepts only push services' endpoints", () => {
		expect(isPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
		expect(isPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
		expect(isPushEndpoint("https://web.push.apple.com/QGx")).toBe(true);
		expect(isPushEndpoint("https://wns2-par02p.notify.windows.com/w/?token=x")).toBe(true);
		expect(isPushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
		expect(isPushEndpoint("https://fcm.googleapis.com:8443/x")).toBe(false);
		expect(isPushEndpoint("https://evilpush.apple.com.example/x")).toBe(false);
		expect(isPushEndpoint("https://example.com/push.apple.com")).toBe(false);
		expect(isPushEndpoint("nonsense")).toBe(false);
	});

	it("names devices and reads preferences", () => {
		expect(
			deviceLabel(
				"Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Version/18.2 Mobile/15E148 Safari/604.1",
			),
		).toBe("iPhone");
		expect(
			deviceLabel(
				"Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
			),
		).toBe("Chrome on Android");
		expect(deviceLabel(undefined)).toBeNull();
		expect(parsePrefs(null).crew).toBe(false);
		expect(parsePrefs('{"crew":true,"dms":false,"bogus":1}')).toMatchObject({
			crew: true,
			dms: false,
			polls: true,
		});
		expect(parsePrefs("{oops").dms).toBe(true);
	});

	it("previews chat without spoilers", () => {
		expect(chatPreview({ body: "Loki  is\n back", spoiler: false, item: null })).toBe(
			"Loki is back",
		);
		expect(chatPreview({ body: "He dies", spoiler: true, item: null })).toBe("Sent a spoiler");
		expect(chatPreview({ body: "x".repeat(200), spoiler: false, item: null })).toHaveLength(140);
	});
});

// ---------- Delivery, through the API ----------

let admin: string;
let adminId: number;
let lucas: string;
let lucasId: number;
let fx: Fixture;
const devices = new Map<string, Browser>();
let sent: Array<{ endpoint: string; headers: Headers; message: any }>;
let status: (endpoint: string) => number;

async function addDevice(cookie: string, name: string) {
	const b = await browser();
	const endpoint = `https://fcm.googleapis.com/fcm/send/${name}`;
	devices.set(endpoint, b);
	const res = await call("POST", "/api/push/subscriptions", {
		cookie,
		body: { endpoint, keys: { p256dh: b.p256dh, auth: b.authKey } },
	});
	expect(res.status).toBe(201);
	return { endpoint, id: res.body.device.id as number };
}

const to = (endpoint: string) => sent.filter((s) => s.endpoint === endpoint).map((s) => s.message);

beforeEach(async () => {
	({ admin, adminId, lucas, lucasId } = await twoMembers());
	fx = await seedCatalog();
	Object.assign(env, { VAPID_KEY: await newVapidSecret() });
	sent = [];
	status = () => 201;
	devices.clear();
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const req = new Request(input, init);
		const b = devices.get(req.url);
		if (!b) {
			throw new TypeError("unexpected fetch");
		}
		const body = new Uint8Array(await req.arrayBuffer());
		sent.push({
			endpoint: req.url,
			headers: req.headers,
			message: JSON.parse(await decrypt(b, body)),
		});
		return new Response(null, { status: status(req.url) });
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	Object.assign(env, { VAPID_KEY: "" });
});

describe("push settings", () => {
	it("is off until the server has a key", async () => {
		Object.assign(env, { VAPID_KEY: "" });
		const res = await call("GET", "/api/push", { cookie: lucas });
		expect(res.body).toMatchObject({ enabled: false, publicKey: null, devices: [] });
		expect(res.body.prefs).toMatchObject({ dms: true, crew: false });
		expect((await call("POST", "/api/push/test", { cookie: lucas })).status).toBe(503);
	});

	it("saves devices on push services, one row per browser", async () => {
		const settings = await call("GET", "/api/push", { cookie: lucas });
		expect(settings.body.enabled).toBe(true);
		expect(fromBase64url(settings.body.publicKey)).toHaveLength(65);

		const b = await browser();
		const bad = await call("POST", "/api/push/subscriptions", {
			cookie: lucas,
			body: {
				endpoint: "https://example.com/hook",
				keys: { p256dh: b.p256dh, auth: b.authKey },
			},
		});
		expect(bad.status).toBe(400);
		const short = await call("POST", "/api/push/subscriptions", {
			cookie: lucas,
			body: {
				endpoint: "https://fcm.googleapis.com/fcm/send/x",
				keys: { p256dh: b.authKey, auth: b.authKey },
			},
		});
		expect(short.status).toBe(400);

		const phone = await addDevice(lucas, "lucas-phone");
		await addDevice(lucas, "lucas-phone");
		let mine = (await call("GET", "/api/push", { cookie: lucas })).body.devices;
		expect(mine).toHaveLength(1);
		expect(mine[0]).toMatchObject({ id: phone.id, endpoint: phone.endpoint });

		// Someone else signs in on the same browser: it's theirs now.
		await addDevice(admin, "lucas-phone");
		expect((await call("GET", "/api/push", { cookie: lucas })).body.devices).toEqual([]);
		mine = (await call("GET", "/api/push", { cookie: admin })).body.devices;
		expect(mine).toHaveLength(1);

		// Only your own devices can be removed.
		await call("DELETE", `/api/push/subscriptions/${mine[0].id}`, { cookie: lucas });
		expect((await call("GET", "/api/push", { cookie: admin })).body.devices).toHaveLength(1);
		await call("POST", "/api/push/subscriptions/remove", {
			cookie: admin,
			body: { endpoint: phone.endpoint },
		});
		expect((await call("GET", "/api/push", { cookie: admin })).body.devices).toEqual([]);
	});

	it("saves preferences", async () => {
		const res = await call("PUT", "/api/push/prefs", {
			cookie: lucas,
			body: { crew: true, quiz: false },
		});
		expect(res.body.prefs).toMatchObject({ crew: true, quiz: false, dms: true });
		expect((await call("GET", "/api/push", { cookie: lucas })).body.prefs.quiz).toBe(false);
		expect(
			(await call("PUT", "/api/push/prefs", { cookie: lucas, body: { nope: true } })).status,
		).toBe(400);
	});

	it("sends a test to your own devices", async () => {
		const phone = await addDevice(lucas, "lucas-phone");
		const res = await call("POST", "/api/push/test", { cookie: lucas });
		expect(res.body).toEqual({ sent: 1, failed: 0, removed: 0 });
		expect(to(phone.endpoint)).toEqual([
			expect.objectContaining({ kind: "test", title: "🦸 Notifications are on" }),
		]);
		const req = sent[0]!;
		expect(req.headers.get("content-encoding")).toBe("aes128gcm");
		expect(req.headers.get("authorization")).toMatch(/^vapid t=.+, k=.+$/);
		expect(Number(req.headers.get("ttl"))).toBeGreaterThan(0);
	});
});

describe("push delivery", () => {
	it("sends DMs to the other person, hiding spoilers, unless they turned DMs off", async () => {
		const phone = await addDevice(lucas, "lucas-phone");
		const mine = await addDevice(admin, "ijaz-phone");
		await call("POST", `/api/chat/threads/dm:${lucasId}/messages`, {
			cookie: admin,
			body: { body: "Watching Loki tonight?" },
		});
		expect(to(phone.endpoint)).toEqual([
			{
				kind: "dms",
				title: "Ijaz 🥷🏿",
				body: "Watching Loki tonight?",
				url: `/chat/messages/${adminId}`,
				tag: `dm:${Math.min(adminId, lucasId)}:${Math.max(adminId, lucasId)}`,
			},
		]);
		expect(to(mine.endpoint)).toEqual([]);
		expect(sent[0]!.headers.get("urgency")).toBe("high");
		expect(sent[0]!.headers.get("topic")).toMatch(/^dm-\d+-\d+$/);

		await call("POST", `/api/chat/threads/dm:${lucasId}/messages`, {
			cookie: admin,
			body: { body: "Sylvie is a variant", spoiler: true },
		});
		expect(to(phone.endpoint)[1].body).toBe("Sent a spoiler");

		await call("PUT", "/api/push/prefs", { cookie: lucas, body: { dms: false } });
		await call("POST", `/api/chat/threads/dm:${lucasId}/messages`, {
			cookie: admin,
			body: { body: "Hello?" },
		});
		expect(to(phone.endpoint)).toHaveLength(2);
	});

	it("only sends the group room to people who turned it on", async () => {
		const phone = await addDevice(lucas, "lucas-phone");
		await call("POST", "/api/chat/threads/crew/messages", {
			cookie: admin,
			body: { body: "Hi all" },
		});
		expect(to(phone.endpoint)).toEqual([]);
		await call("PUT", "/api/push/prefs", { cookie: lucas, body: { crew: true } });
		await call("POST", "/api/chat/threads/crew/messages", {
			cookie: admin,
			body: { body: "Hi again" },
		});
		expect(to(phone.endpoint)).toEqual([
			expect.objectContaining({ kind: "crew", body: "Ijaz 🥷🏿: Hi again", url: "/chat?g=1" }),
		]);
	});

	it("tells followers of a discussion without quoting it", async () => {
		const phone = await addDevice(lucas, "lucas-phone");
		await call("PUT", `/api/chat/threads/title:${fx.ironMan}/follow`, { cookie: lucas });
		await call("POST", `/api/chat/threads/title:${fx.ironMan}/messages`, {
			cookie: admin,
			body: { body: "Tony dies at the end" },
		});
		expect(to(phone.endpoint)).toEqual([
			expect.objectContaining({
				kind: "threads",
				title: "💬 Iron Man",
				body: "Ijaz 🥷🏿 posted in the discussion",
			}),
		]);
		expect(JSON.stringify(sent)).not.toContain("Tony");
	});

	it("tells the rest of the group about polls and parties from the feed", async () => {
		const phone = await addDevice(lucas, "lucas-phone");
		const mine = await addDevice(admin, "ijaz-phone");
		const poll = await call("POST", "/api/polls", {
			cookie: admin,
			body: {
				question: "Next week?",
				options: [
					{ targetType: "title", targetId: fx.ironMan },
					{ targetType: "season", targetId: fx.s1 },
				],
			},
		});
		expect(poll.status).toBe(201);
		expect(to(phone.endpoint)).toEqual([
			expect.objectContaining({
				kind: "polls",
				title: "🍿 The Crew: Ijaz 🥷🏿 started a poll",
				body: "Next week?",
				url: "/lists/polls?g=1",
			}),
		]);
		expect(to(mine.endpoint)).toEqual([]);

		await call("POST", `/api/polls/${poll.body.id}/close`, { cookie: admin });
		// Everyone hears how it ended, the person who started it too.
		expect(to(mine.endpoint)).toEqual([
			expect.objectContaining({
				title: "🍿 The Crew: poll closed",
				body: "Nobody voted on “Next week?”",
			}),
		]);

		const at = Date.now() + 2 * 86_400_000;
		const party = await call("POST", "/api/parties", {
			cookie: admin,
			body: { targetType: "title", targetId: fx.ironMan, scheduledAt: at },
		});
		const planned = to(phone.endpoint).at(-1);
		expect(planned).toMatchObject({
			kind: "parties",
			title: "🍿 The Crew: Ijaz 🥷🏿 planned a watch party",
			body: "Iron Man, {when}",
			when: at,
			url: `/parties?g=1#party-${party.body.id}`,
		});
	});

	it("reminds the host and everyone going before a party", async () => {
		const phone = await addDevice(lucas, "lucas-phone");
		const mine = await addDevice(admin, "ijaz-phone");
		const now = Date.now();
		const party = await call("POST", "/api/parties", {
			cookie: admin,
			body: {
				targetType: "title",
				targetId: fx.ironMan,
				scheduledAt: now + 3_600_000,
				location: "Ijaz's",
			},
		});
		sent = [];
		await sendPartyReminders(env.DB, now);
		await flushPush(env);
		// Lucas hasn't said he's going.
		expect(to(phone.endpoint)).toEqual([]);
		expect(to(mine.endpoint)).toEqual([
			expect.objectContaining({
				title: "🍿 Watch party soon",
				body: "Iron Man starts {when} at Ijaz's",
				url: `/parties?g=1#party-${party.body.id}`,
			}),
		]);
		// Once only.
		await sendPartyReminders(env.DB, now + 60_000);
		await flushPush(env);
		expect(sent).toHaveLength(1);
	});

	it("invites the group to a quiz lobby", async () => {
		const phone = await addDevice(lucas, "lucas-phone");
		const res = await call("POST", "/api/quiz/games", {
			cookie: admin,
			body: { mode: "ffa", rounds: 5, seconds: 10, sources: ["lore"] },
		});
		expect(res.status).toBe(201);
		expect(to(phone.endpoint)).toEqual([
			expect.objectContaining({
				kind: "quiz",
				title: "🍿 The Crew: Ijaz 🥷🏿 started a quiz",
				body: `Tap to join game ${res.body.code}`,
				url: `/quiz/${res.body.code}?g=1`,
			}),
		]);
	});

	it("forgets devices that are gone and drops what expired", async () => {
		const phone = await addDevice(lucas, "lucas-phone");
		const laptop = await addDevice(lucas, "lucas-laptop");
		status = (endpoint) => (endpoint === laptop.endpoint ? 410 : 201);
		const notice = { title: "Hi", body: "There", url: "/" };
		expect(await notify(env.DB, "releases", [lucasId, adminId], notice, { ttl: 60 })).toBe(1);
		expect(await flushPush(env)).toEqual({ sent: 1, failed: 1, removed: 1 });
		expect(to(phone.endpoint)).toHaveLength(1);
		expect((await call("GET", "/api/push", { cookie: lucas })).body.devices).toHaveLength(1);

		const now = Date.now();
		await notify(env.DB, "releases", [lucasId], notice, { ttl: 60 }, now);
		expect(await flushPush(env, { now: now + 61_000 })).toEqual({ sent: 0, failed: 0, removed: 0 });
		const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM push_outbox").first<{
			n: number;
		}>();
		expect(left?.n).toBe(0);
	});

	it("keeps what doesn't fit the budget for the next flush", async () => {
		const phone = await addDevice(lucas, "lucas-phone");
		for (let i = 0; i < 3; i++) {
			await notify(
				env.DB,
				"releases",
				[lucasId],
				{ title: `#${i}`, body: "", url: "/" },
				{ ttl: 600 },
			);
		}
		expect((await flushPush(env, { budget: 2 })).sent).toBe(2);
		expect((await flushPush(env, { budget: 2 })).sent).toBe(1);
		expect(to(phone.endpoint).map((m) => m.title)).toEqual(["#0", "#1", "#2"]);
	});

	it("tells people about friend requests and answers", async () => {
		const phone = await addDevice(lucas, "lucas-phone");
		const mine = await addDevice(admin, "ijaz-phone");
		await call("DELETE", `/api/friends/${lucasId}`, { cookie: admin });
		const asked = await call("POST", "/api/friends/requests", {
			cookie: admin,
			body: { username: "lucas" },
		});
		expect(asked.body).toEqual({ userId: lucasId, relation: "outgoing" });
		expect(to(phone.endpoint)).toEqual([
			expect.objectContaining({
				kind: "friends",
				title: "Ijaz 🥷🏿 wants to be friends",
				url: "/friends",
			}),
		]);
		// Asking again doesn't ping again.
		await call("POST", "/api/friends/requests", { cookie: admin, body: { username: "lucas" } });
		expect(to(phone.endpoint)).toHaveLength(1);
		await call("POST", `/api/friends/${adminId}/accept`, { cookie: lucas });
		expect(to(mine.endpoint)).toEqual([
			expect.objectContaining({ title: "Lucas 🥬 accepted your friend request", url: "/u/lucas" }),
		]);
	});
});
