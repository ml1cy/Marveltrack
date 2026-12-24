import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import type { Fixture } from "./helpers.ts";
import { call, seedCatalog, twoMembers } from "./helpers.ts";

let fx: Fixture;
let admin: string;
let lucas: string;
let lucasId: number;

beforeEach(async () => {
	({ admin, lucas, lucasId } = await twoMembers());
	fx = await seedCatalog();
});

const catchUp = (cookie: string, targets: Array<{ targetType: string; targetId: number }>) =>
	call("POST", "/api/watch/catch-up", { cookie, body: { targets } });

const feed = async (cookie: string) =>
	(await call("GET", "/api/activity", { cookie })).body.events.filter(
		(e: any) => e.type === "caught_up",
	);

describe("catch-up", () => {
	it("logs everything new at once, with one feed post", async () => {
		await call("POST", "/api/watch", {
			cookie: lucas,
			body: { targetType: "season", targetId: fx.s1 },
		});
		const res = await catchUp(lucas, [
			{ targetType: "title", targetId: fx.ironMan },
			// Already watched: skipped, not logged twice.
			{ targetType: "season", targetId: fx.s1 },
			{ targetType: "season", targetId: fx.s2 },
		]);
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ added: 2 });

		const logs = await env.DB.prepare(
			"SELECT target_type AS t, watched_on AS d, source FROM watch_logs WHERE user_id = ?1 ORDER BY id",
		)
			.bind(lucasId)
			.all();
		expect(logs.results).toEqual([
			{ t: "season", d: null, source: "manual" },
			// Catch-ups are history, marked so they don't count toward a year in review.
			{ t: "title", d: null, source: "catch_up" },
			{ t: "season", d: null, source: "catch_up" },
		]);
		const events = await feed(admin);
		expect(events).toHaveLength(1);
		expect(events[0].count).toBe(2);
		expect(events[0].items.map((i: any) => i.name)).toEqual(["Iron Man", "Daredevil"]);
		// No per-item watched posts.
		const watched = (await call("GET", "/api/activity", { cookie: admin })).body.events.filter(
			(e: any) => e.type === "watched",
		);
		expect(watched).toHaveLength(1);

		// Doing it again adds nothing and posts nothing.
		expect((await catchUp(lucas, [{ targetType: "title", targetId: fx.ironMan }])).body).toEqual({
			added: 0,
		});
		expect(await feed(admin)).toHaveLength(1);
	});

	it("rejects unreleased, unknown and duplicate picks", async () => {
		expect((await catchUp(lucas, [{ targetType: "title", targetId: fx.secretWars }])).status).toBe(
			400,
		);
		// Shows go by season.
		expect((await catchUp(lucas, [{ targetType: "title", targetId: fx.daredevil }])).status).toBe(
			400,
		);
		expect((await catchUp(lucas, [{ targetType: "title", targetId: 99_999 }])).status).toBe(400);
		expect(
			(
				await catchUp(lucas, [
					{ targetType: "title", targetId: fx.ironMan },
					{ targetType: "title", targetId: fx.ironMan },
				])
			).status,
		).toBe(400);
		expect((await catchUp(lucas, [])).status).toBe(400);
		expect((await call("POST", "/api/watch/catch-up", { body: { targets: [] } })).status).toBe(401);
		const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM watch_logs").first<{ n: number }>();
		expect(n?.n).toBe(0);
	});
});

describe("get started", () => {
	const onboarding = async (cookie: string) =>
		(await call("GET", "/api/onboarding", { cookie })).body;

	it("ticks itself off and can be hidden", async () => {
		expect(await onboarding(lucas)).toEqual({
			hidden: false,
			rated: 0,
			done: { catch_up: false, rate: false, tiers: false, list: false, quiz: false },
		});
		await catchUp(lucas, [
			{ targetType: "title", targetId: fx.ironMan },
			{ targetType: "season", targetId: fx.s1 },
		]);
		for (const target of [
			{ targetType: "title", targetId: fx.ironMan },
			{ targetType: "season", targetId: fx.s1 },
		]) {
			await call("PUT", "/api/ratings", { cookie: lucas, body: { ...target, stars: 8 } });
		}
		await call("PUT", "/api/tiers", {
			cookie: lucas,
			body: { entries: [{ targetType: "title", targetId: fx.ironMan, tier: "S" }] },
		});
		await call("POST", "/api/lists/items", {
			cookie: lucas,
			body: { list: "mine", targetType: "season", targetId: fx.s2 },
		});
		const now = await onboarding(lucas);
		expect(now.rated).toBe(2);
		expect(now.done).toEqual({
			catch_up: true,
			rate: false,
			tiers: true,
			list: true,
			quiz: false,
		});
		// The home summary carries it too.
		expect((await call("GET", "/api/home", { cookie: lucas })).body.onboarding).toEqual(now);

		const hidden = await call("PUT", "/api/onboarding", { cookie: lucas, body: { hidden: true } });
		expect(hidden.body.hidden).toBe(true);
		expect((await onboarding(lucas)).hidden).toBe(true);
		expect((await onboarding(admin)).hidden).toBe(false);
	});
});

describe("home", () => {
	it("lists what's left to watch and what's coming", async () => {
		await call("POST", "/api/watch", {
			cookie: lucas,
			body: { targetType: "season", targetId: fx.s1 },
		});
		const home = (await call("GET", "/api/home", { cookie: lucas })).body;
		expect(home.unseen.map((i: any) => [i.name, i.seasonNumber])).toEqual([
			["Iron Man", null],
			["Daredevil", 2],
		]);
		expect(home.unseen[0]).toMatchObject({ year: 2008, chronoOrder: 1 });
		expect(home.upcoming).toMatchObject({
			name: "Avengers: Secret Wars",
			releaseDate: "2008-05-02",
		});
	});
});

describe("profile", () => {
	it("lets members change their own name and emoji", async () => {
		const res = await call("PATCH", "/api/me", {
			cookie: lucas,
			body: { displayName: "Lucas B", emoji: "🥦" },
		});
		expect(res.status).toBe(200);
		expect(res.body.user).toMatchObject({ displayName: "Lucas B", emoji: "🥦" });
		expect((await call("GET", "/api/me", { cookie: lucas })).body.user).toMatchObject({
			displayName: "Lucas B",
			emoji: "🥦",
		});
		// Flags and joined emoji are fine; words aren't.
		expect((await call("PATCH", "/api/me", { cookie: lucas, body: { emoji: "🇬🇧" } })).status).toBe(
			200,
		);
		expect((await call("PATCH", "/api/me", { cookie: lucas, body: { emoji: "🧑🏽‍🚀" } })).status).toBe(
			200,
		);
		expect((await call("PATCH", "/api/me", { cookie: lucas, body: { emoji: "lol" } })).status).toBe(
			400,
		);
		expect((await call("PATCH", "/api/me", { cookie: lucas, body: { emoji: "12" } })).status).toBe(
			400,
		);
		expect((await call("PATCH", "/api/me", { cookie: lucas, body: {} })).status).toBe(400);
		// Someone else's emoji is taken.
		const taken = await call("PATCH", "/api/me", { cookie: lucas, body: { emoji: "🥷🏿" } });
		expect(taken.status).toBe(409);
		expect(taken.body.error).toBe("Ijaz already uses 🥷🏿");
		expect((await call("PATCH", "/api/me", { body: { emoji: "🥦" } })).status).toBe(401);
	});
});
