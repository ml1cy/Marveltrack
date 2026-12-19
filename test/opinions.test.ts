import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import type { Fixture } from "./helpers.ts";
import { call, seedCatalog, twoMembers } from "./helpers.ts";

let fx: Fixture;
let admin: string;
let adminId: number;
let lucas: string;
let lucasId: number;

beforeEach(async () => {
	({ admin, adminId, lucas, lucasId } = await twoMembers());
	fx = await seedCatalog();
});

const watch = (cookie: string, targetType: string, targetId: number) =>
	call("POST", "/api/watch", { cookie, body: { targetType, targetId } });
type RateBody = {
	targetType: string;
	targetId: number;
	stars: number;
	review?: string;
	hasSpoilers?: boolean;
};
const rate = (cookie: string, body: RateBody) => call("PUT", "/api/ratings", { cookie, body });
const detail = async (cookie: string, slug: string) =>
	(await call("GET", `/api/titles/${slug}`, { cookie })).body;
type Entry = { targetType: string; targetId: number; tier: string };
const saveTiers = (cookie: string, entries: Array<Entry>) =>
	call("PUT", "/api/tiers", { cookie, body: { entries } });

describe("ratings", () => {
	it("needs a watch first, and shows are rated by season", async () => {
		expect(
			(await rate(lucas, { targetType: "title", targetId: fx.ironMan, stars: 8 })).status,
		).toBe(400);
		expect(
			(await rate(lucas, { targetType: "title", targetId: fx.daredevil, stars: 8 })).status,
		).toBe(400);
		await watch(lucas, "title", fx.ironMan);
		expect(
			(await rate(lucas, { targetType: "title", targetId: fx.ironMan, stars: 8 })).status,
		).toBe(200);
	});

	it("validates half-star steps", async () => {
		await watch(lucas, "title", fx.ironMan);
		expect(
			(await rate(lucas, { targetType: "title", targetId: fx.ironMan, stars: 0 })).status,
		).toBe(400);
		expect(
			(await rate(lucas, { targetType: "title", targetId: fx.ironMan, stars: 11 })).status,
		).toBe(400);
		expect(
			(await rate(lucas, { targetType: "title", targetId: fx.ironMan, stars: 7.5 })).status,
		).toBe(400);
	});

	it("creates, updates and summarises ratings", async () => {
		await watch(lucas, "title", fx.ironMan);
		await watch(admin, "title", fx.ironMan);
		await rate(lucas, { targetType: "title", targetId: fx.ironMan, stars: 7 });
		await rate(admin, {
			targetType: "title",
			targetId: fx.ironMan,
			stars: 10,
			review: "  The one that started it all.  ",
			hasSpoilers: true,
		});
		// Changing a rating replaces it.
		await rate(lucas, {
			targetType: "title",
			targetId: fx.ironMan,
			stars: 9,
			review: "",
			hasSpoilers: true,
		});

		const { rating } = await detail(lucas, "iron-man");
		expect(rating.average).toBe(4.75);
		expect(rating.count).toBe(2);
		expect(rating.viewerWatched).toBe(true);
		// An empty review is no review, and can't be flagged as spoilers.
		expect(rating.mine).toMatchObject({
			userId: lucasId,
			stars: 9,
			review: null,
			hasSpoilers: false,
		});
		expect(rating.reviews.find((r: { userId: number }) => r.userId === adminId)).toMatchObject({
			stars: 10,
			review: "The one that started it all.",
			hasSpoilers: true,
		});
	});

	it("tells viewers who haven't watched it, so reviews can be blurred", async () => {
		await watch(admin, "title", fx.ironMan);
		await rate(admin, { targetType: "title", targetId: fx.ironMan, stars: 10, review: "Tony!" });
		const { rating } = await detail(lucas, "iron-man");
		expect(rating.viewerWatched).toBe(false);
		expect(rating.reviews[0].review).toBe("Tony!");
	});

	it("rates seasons", async () => {
		await watch(lucas, "season", fx.s1);
		expect((await rate(lucas, { targetType: "season", targetId: fx.s2, stars: 6 })).status).toBe(
			400,
		);
		expect((await rate(lucas, { targetType: "season", targetId: fx.s1, stars: 6 })).status).toBe(
			200,
		);
		const d = await detail(admin, "daredevil");
		expect(d.rating).toBeNull();
		expect(d.seasons[0].rating).toMatchObject({ average: 3, count: 1, viewerWatched: false });
		expect(d.seasons[1].rating.count).toBe(0);
	});

	it("posts rated and reviewed to the feed without the review text", async () => {
		await watch(lucas, "title", fx.ironMan);
		await rate(lucas, { targetType: "title", targetId: fx.ironMan, stars: 6 });
		await rate(lucas, {
			targetType: "title",
			targetId: fx.ironMan,
			stars: 7,
			review: "Secret ending!",
		});
		await rate(lucas, { targetType: "title", targetId: fx.ironMan, stars: 8, review: "Edited" });
		const { results } = await env.DB.prepare(
			"SELECT type, payload FROM activity WHERE user_id = ?1 AND type IN ('rated', 'reviewed') ORDER BY id",
		)
			.bind(lucasId)
			.all<{ type: string; payload: string }>();
		expect(results.map((r) => r.type)).toEqual(["rated", "reviewed"]);
		expect(results.some((r) => r.payload.includes("Secret"))).toBe(false);
	});

	it("removes a rating", async () => {
		await watch(lucas, "title", fx.ironMan);
		await rate(lucas, { targetType: "title", targetId: fx.ironMan, stars: 6 });
		const res = await call("POST", "/api/ratings/remove", {
			cookie: lucas,
			body: { targetType: "title", targetId: fx.ironMan },
		});
		expect(res.body.removed).toBe(true);
		expect((await detail(lucas, "iron-man")).rating.count).toBe(0);
	});
});

describe("tier lists", () => {
	it("only places watched items, and lists the rest in the tray", async () => {
		await watch(lucas, "title", fx.ironMan);
		await watch(lucas, "season", fx.s1);
		expect(
			(await saveTiers(lucas, [{ targetType: "season", targetId: fx.s2, tier: "S" }])).status,
		).toBe(400);

		let list = (await call("GET", "/api/tiers/lucas", { cookie: lucas })).body;
		expect(list.placed).toEqual([]);
		expect(
			list.tray.map((i: { name: string; seasonNumber: number | null }) => [i.name, i.seasonNumber]),
		).toEqual([
			["Iron Man", null],
			["Daredevil", 1],
		]);

		expect(
			(
				await saveTiers(lucas, [
					{ targetType: "season", targetId: fx.s1, tier: "A" },
					{ targetType: "title", targetId: fx.ironMan, tier: "S" },
				])
			).status,
		).toBe(200);
		list = (await call("GET", "/api/tiers/lucas", { cookie: lucas })).body;
		expect(
			list.placed.map((i: { tier: string; targetType: string }) => [i.tier, i.targetType]),
		).toEqual([
			["S", "title"],
			["A", "season"],
		]);
		expect(list.tray).toEqual([]);
	});

	it("keeps order within a tier", async () => {
		await watch(lucas, "title", fx.ironMan);
		await watch(lucas, "season", fx.s1);
		await watch(lucas, "season", fx.s2);
		await saveTiers(lucas, [
			{ targetType: "season", targetId: fx.s2, tier: "B" },
			{ targetType: "title", targetId: fx.ironMan, tier: "B" },
			{ targetType: "season", targetId: fx.s1, tier: "B" },
		]);
		const list = (await call("GET", "/api/tiers/lucas", { cookie: lucas })).body;
		expect(list.placed.map((i: { targetId: number }) => i.targetId)).toEqual([
			fx.s2,
			fx.ironMan,
			fx.s1,
		]);
	});

	it("rejects duplicates", async () => {
		await watch(lucas, "title", fx.ironMan);
		const res = await saveTiers(lucas, [
			{ targetType: "title", targetId: fx.ironMan, tier: "S" },
			{ targetType: "title", targetId: fx.ironMan, tier: "A" },
		]);
		expect(res.status).toBe(400);
	});

	it("keeps placed items after their watches are removed", async () => {
		await watch(lucas, "title", fx.ironMan);
		await saveTiers(lucas, [{ targetType: "title", targetId: fx.ironMan, tier: "C" }]);
		await call("POST", "/api/watch/remove", {
			cookie: lucas,
			body: { targetType: "title", targetId: fx.ironMan },
		});
		expect(
			(await saveTiers(lucas, [{ targetType: "title", targetId: fx.ironMan, tier: "D" }])).status,
		).toBe(200);
	});

	it("shows other people's lists without a tray", async () => {
		await watch(lucas, "title", fx.ironMan);
		await watch(lucas, "season", fx.s1);
		await saveTiers(lucas, [{ targetType: "title", targetId: fx.ironMan, tier: "S" }]);
		const list = (await call("GET", `/api/tiers/${lucasId}`, { cookie: admin })).body;
		expect(list.placed).toHaveLength(1);
		expect(list.tray).toEqual([]);
	});

	it("averages the group list over at least two placements", async () => {
		for (const cookie of [lucas, admin]) {
			await watch(cookie, "title", fx.ironMan);
		}
		await watch(lucas, "season", fx.s1);
		await saveTiers(lucas, [
			{ targetType: "title", targetId: fx.ironMan, tier: "S" },
			{ targetType: "season", targetId: fx.s1, tier: "S" },
		]);
		await saveTiers(admin, [{ targetType: "title", targetId: fx.ironMan, tier: "B" }]);

		const group = (await call("GET", "/api/group-tiers", { cookie: lucas })).body;
		expect(group.minPlacements).toBe(2);
		expect(group.items).toHaveLength(1);
		expect(group.items[0]).toMatchObject({ name: "Iron Man", tier: "A", average: 5, spread: 1 });
	});
});

describe("profile reviews", () => {
	it("lists written reviews with the viewer's watch state", async () => {
		await watch(lucas, "title", fx.ironMan);
		await watch(lucas, "season", fx.s1);
		await rate(lucas, { targetType: "title", targetId: fx.ironMan, stars: 8, review: "Great" });
		await rate(lucas, { targetType: "season", targetId: fx.s1, stars: 9 });
		await watch(admin, "title", fx.ironMan);

		const p = (await call("GET", "/api/users/lucas", { cookie: admin })).body;
		expect(p.ratingsCount).toBe(2);
		expect(p.reviews).toHaveLength(1);
		expect(p.reviews[0]).toMatchObject({ name: "Iron Man", review: "Great", viewerWatched: true });
	});
});
