import { beforeEach, describe, expect, it } from "vite-plus/test";
import type { CatalogItem } from "../src/shared/api.ts";
import { surprise } from "../src/shared/pick.ts";
import { pickItems } from "../src/worker/together/pick.ts";
import type { PickInput, PickItem } from "../src/worker/together/pick.ts";
import type { Fixture } from "./helpers.ts";
import { accept, call, invite, seedCatalog, twoMembers, userIdByName } from "./helpers.ts";

let order = 0;
const item = (p: Partial<CatalogItem> & { minutes?: number | null }): PickItem => {
	order += 1;
	return {
		targetType: "title",
		targetId: order,
		slug: `t${order}`,
		name: `Title ${order}`,
		seasonNumber: null,
		posterPath: null,
		franchise: "MCU",
		releaseOrder: order,
		chronoOrder: order,
		year: 2010,
		kind: "movie",
		released: true,
		seenBy: [],
		minutes: 120,
		...p,
	};
};

const input = (p: Partial<PickInput>): PickInput => ({
	items: [],
	present: [1, 2],
	ratings: [],
	queue: new Set(),
	lists: new Map(),
	mode: "fresh",
	kind: "movies",
	franchise: null,
	maxMinutes: null,
	...p,
});

const names = (r: ReturnType<typeof pickItems>) => r.map((x) => x.item.name);

describe("pickItems", () => {
	beforeEach(() => {
		order = 0;
	});

	it("puts things neither of you has seen first, then the crew's favourites", () => {
		const items = [
			item({ name: "Both seen", seenBy: [1, 2] }),
			item({ name: "One seen", seenBy: [1] }),
			item({ name: "Nobody, unrated" }),
			item({ name: "Nobody, loved", seenBy: [3] }),
			item({ name: "Upcoming", released: false }),
		];
		const r = pickItems(
			input({
				items,
				ratings: [
					// Absent member 3 loved it; member 1 was lukewarm on another.
					{ userId: 3, key: "title:4", stars: 10 },
					{ userId: 3, key: "title:4", stars: 10 },
					{ userId: 1, key: "title:2", stars: 4 },
				],
			}),
		);
		expect(names(r)).toEqual(["Nobody, loved", "Nobody, unrated", "One seen"]);
		expect(r[0]).toMatchObject({
			seenBy: [],
			unseenBy: [1, 2],
			rating: { average: 10, count: 2 },
			theirRating: null,
			topRater: { userId: 3, stars: 10 },
		});
		expect(r[2]).toMatchObject({
			seenBy: [1],
			unseenBy: [2],
			theirRating: { average: 4, count: 1 },
		});
	});

	it("filters by kind, franchise and length", () => {
		const items = [
			item({ name: "Long", minutes: 181 }),
			item({ name: "Unknown length", minutes: null }),
			item({ name: "Fox", franchise: "Fox" }),
			item({ name: "Show S1", targetType: "season", kind: "show", seasonNumber: 1, slug: "show" }),
		];
		expect(names(pickItems(input({ items, maxMinutes: 150 })))).toEqual(["Unknown length", "Fox"]);
		expect(names(pickItems(input({ items, kind: "seasons" })))).toEqual(["Show S1"]);
		expect(names(pickItems(input({ items, kind: "any", franchise: "Fox" })))).toEqual(["Fox"]);
		expect(pickItems(input({ items, kind: "any" }))).toHaveLength(4);
	});

	it("nudges the queue and your own lists", () => {
		const items = [item({ name: "Plain" }), item({ name: "Queued" }), item({ name: "Listed" })];
		const r = pickItems(
			input({ items, queue: new Set(["title:2"]), lists: new Map([[2, new Set(["title:3"])]]) }),
		);
		expect(names(r)).toEqual(["Queued", "Listed", "Plain"]);
		expect(r[1]).toMatchObject({ onQueue: false, listedBy: [2] });
	});

	it("knows when a season follows on, and when some of you would be lost", () => {
		const season = (n: number, seenBy: Array<number>) =>
			item({
				name: `S${n}`,
				targetType: "season",
				kind: "show",
				slug: "loki",
				seasonNumber: n,
				seenBy,
			});
		const items = [season(1, [1, 2]), season(2, [1]), season(3, [])];
		const r = pickItems(input({ items, kind: "seasons" }));
		const s2 = r.find((x) => x.item.name === "S2");
		const s3 = r.find((x) => x.item.name === "S3");
		expect(s2).toMatchObject({ nextSeason: true, needsEarlier: [] });
		// Member 2 hasn't seen S2, so S3 would lose them.
		expect(s3).toMatchObject({ nextSeason: false, needsEarlier: [2] });
		expect(names(r)).toEqual(["S2", "S3"]);
	});

	it("rewatch mode ranks what all of you have seen by your own ratings", () => {
		const items = [
			item({ name: "Meh", seenBy: [1, 2] }),
			item({ name: "Loved", seenBy: [1, 2, 3] }),
			item({ name: "Only one", seenBy: [1] }),
		];
		const r = pickItems(
			input({
				items,
				mode: "rewatch",
				ratings: [
					{ userId: 1, key: "title:2", stars: 10 },
					{ userId: 2, key: "title:2", stars: 9 },
					{ userId: 1, key: "title:1", stars: 4 },
					// Absent member's rave doesn't outweigh theirs.
					{ userId: 3, key: "title:1", stars: 10 },
				],
			}),
		);
		expect(names(r)).toEqual(["Loved", "Meh"]);
		expect(r[0]?.theirRating).toEqual({ average: 9.5, count: 2 });
	});
});

describe("surprise", () => {
	it("draws from the top picks, weighted toward the best", () => {
		const results = [{ score: 3 }, { score: 2 }, { score: 1 }, { score: 0.5 }];
		expect(surprise(results, 0)).toBe(0);
		expect(surprise(results, 0.999)).toBe(3);
		expect(surprise([], 0.5)).toBe(-1);
		// Weights 3, 2, 1, 0.5 (+0.5 each): the top pick wins well over a third of the time.
		const counts = new Map<number, number>();
		for (let i = 0; i < 100; i += 1) {
			const k = surprise(results, i / 100);
			counts.set(k, (counts.get(k) ?? 0) + 1);
		}
		expect(counts.get(0)).toBeGreaterThan(counts.get(1) ?? 0);
		expect(counts.get(3)).toBeGreaterThan(0);
		expect(surprise(results, 0.5, 1)).toBe(0);
	});
});

describe("GET /api/pick", () => {
	let fx: Fixture;
	let admin: string;
	let lucas: string;
	let lucasId: number;

	beforeEach(async () => {
		({ admin, lucas, lucasId } = await twoMembers());
		fx = await seedCatalog();
	});

	it("ranks for the people watching", async () => {
		const ijazId = await userIdByName("Ijaz");
		await call("POST", "/api/watch", {
			cookie: lucas,
			body: { targetType: "season", targetId: fx.s1 },
		});
		await call("POST", "/api/lists/items", {
			cookie: admin,
			body: { list: "group", targetType: "season", targetId: fx.s2 },
		});
		const res = await call("GET", `/api/pick?with=${lucasId},${ijazId}&kind=any`, {
			cookie: lucas,
		});
		expect(res.status).toBe(200);
		expect(res.body.present).toEqual([lucasId, ijazId]);
		const picks = res.body.results.map((r: any) => [r.item.name, r.item.seasonNumber]);
		// Secret Wars isn't out; Iron Man is new to both; S1 only to Ijaz.
		expect(picks).toEqual([
			["Iron Man", null],
			["Daredevil", 1],
			["Daredevil", 2],
		]);
		const s2 = res.body.results[2];
		// Ijaz hasn't seen S1 either, so S2 would lose them; it's on the queue, though.
		expect(s2).toMatchObject({ onQueue: true, needsEarlier: [ijazId], minutes: 100 });
		expect(res.body.results[0].minutes).toBe(126);

		const movies = await call("GET", `/api/pick?with=${lucasId}`, { cookie: lucas });
		expect(movies.body.results.map((r: any) => r.item.name)).toEqual(["Iron Man"]);
	});

	it("validates the query", async () => {
		const q = (s: string) => call("GET", `/api/pick?${s}`, { cookie: lucas });
		expect((await q("")).status).toBe(400);
		expect((await q("with=abc")).status).toBe(400);
		expect((await q("with=99999")).status).toBe(400);
		expect((await q(`with=${lucasId}&mode=binge`)).status).toBe(400);
		expect((await q(`with=${lucasId}&franchise=DC`)).status).toBe(400);
		expect((await q(`with=${lucasId}&max=5`)).status).toBe(400);
		expect((await q(`with=${lucasId},${lucasId}&max=150&franchise=MCU&mode=rewatch`)).status).toBe(
			200,
		);
		expect((await call("GET", `/api/pick?with=${lucasId}`)).status).toBe(401);
	});
});

describe("reserved usernames", () => {
	it("keeps page names out of usernames", async () => {
		const { admin } = await twoMembers();
		const token = await invite(admin, { displayName: "Pat", emoji: "🦊" });
		const res = await accept(token, "polls", "a-good-password");
		expect(res.status).toBe(400);
		expect(res.body.error).toContain("taken by a page");
	});
});
