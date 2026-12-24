import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import {
	findTwin,
	hotTake,
	missing,
	mostRewatched,
	onlyYou,
	placeOf,
	ratingYear,
	superlatives,
	yearWatches,
} from "../src/worker/review/rules.ts";
import type { CrewFacts, ReviewLog, ReviewRating } from "../src/worker/review/rules.ts";
import type { Fixture } from "./helpers.ts";
import { call, seedCatalog, twoMembers, userIdByName } from "./helpers.ts";

let nextId = 1;
const log = (p: Partial<ReviewLog>): ReviewLog => ({
	id: nextId++,
	userId: 1,
	targetType: "title",
	targetId: 1,
	dated: false,
	day: null,
	minutes: 100,
	franchise: "MCU",
	...p,
});

describe("yearWatches", () => {
	it("counts a year's watches, first times and rewatches", () => {
		const logs = [
			// Imported history: no year, but it makes later watches of title 1 rewatches.
			log({ targetId: 1 }),
			log({ targetId: 1, day: "2026-03-01", dated: true }),
			log({ targetId: 2, day: "2026-03-09" }),
			log({ targetId: 2, day: "2026-11-02" }),
			log({ targetId: 3, day: "2025-12-31", dated: true }),
			log({
				targetType: "season",
				targetId: 7,
				day: "2026-03-20",
				franchise: "Netflix",
				minutes: 600,
			}),
			log({ targetType: "episode", targetId: 40, day: "2026-05-01", minutes: 45 }),
			log({ targetType: "episode", targetId: 41, day: "2025-05-01", minutes: 45 }),
		];
		const w = yearWatches(logs, 2026);
		expect(w).toMatchObject({
			logged: 4,
			firstTimes: 2,
			rewatches: 2,
			episodes: 1,
			minutes: 100 * 3 + 600 + 45,
			dated: 1,
			busiestMonth: { month: 3, count: 3 },
			franchises: [
				{ franchise: "MCU", count: 3 },
				{ franchise: "Netflix", count: 1 },
			],
		});
		expect(mostRewatched(w.counts)).toEqual({ key: "title:2", count: 2 });
		expect(yearWatches(logs, 2025)).toMatchObject({ logged: 1, firstTimes: 1, episodes: 1 });
		expect(yearWatches([], 2026)).toMatchObject({ logged: 0, busiestMonth: null, franchises: [] });
	});

	it("orders first watches by date, not by when they were logged", () => {
		// Logged in 2026, but dated before an earlier-logged 2026 watch.
		const logs = [log({ targetId: 1, day: "2026-06-01" }), log({ targetId: 1, day: "2024-01-01" })];
		expect(yearWatches(logs, 2026)).toMatchObject({ logged: 1, firstTimes: 0, rewatches: 1 });
	});
});

const rating = (p: Partial<ReviewRating>): ReviewRating => ({
	userId: 1,
	key: "title:1",
	stars: 8,
	reviewed: false,
	updatedAt: Date.UTC(2026, 5, 1),
	...p,
});

describe("ratings", () => {
	it("summarises a year's ratings", () => {
		const r = ratingYear(
			[
				rating({ key: "title:1", stars: 10, reviewed: true }),
				rating({ key: "title:2", stars: 9 }),
				rating({ key: "title:3", stars: 7 }),
				rating({ key: "title:4", stars: 2 }),
				rating({ key: "title:5", stars: 10, updatedAt: Date.UTC(2025, 1, 1) }),
			],
			2026,
		);
		expect(r).toEqual({
			count: 4,
			reviews: 1,
			average: 7,
			top: [
				{ key: "title:1", stars: 10 },
				{ key: "title:2", stars: 9 },
				{ key: "title:3", stars: 7 },
			],
			lowest: { key: "title:4", stars: 2 },
		});
		// Nothing below the favourites to call out.
		expect(ratingYear([rating({})], 2026).lowest).toBeNull();
		expect(ratingYear([], 2026).average).toBeNull();
	});

	it("finds the hottest take", () => {
		const all = [
			rating({ userId: 1, key: "a", stars: 2 }),
			rating({ userId: 2, key: "a", stars: 9 }),
			rating({ userId: 3, key: "a", stars: 8 }),
			// Only one other rater: not enough.
			rating({ userId: 1, key: "b", stars: 1 }),
			rating({ userId: 2, key: "b", stars: 10 }),
			// Too close to call.
			rating({ userId: 1, key: "c", stars: 6 }),
			rating({ userId: 2, key: "c", stars: 8 }),
			rating({ userId: 3, key: "c", stars: 7 }),
		];
		expect(hotTake(1, all)).toEqual({ key: "a", stars: 2, crew: 8.5, raters: 2 });
		expect(hotTake(2, all)).toEqual({ key: "a", stars: 9, crew: 5, raters: 2 });
		expect(hotTake(3, all)).toBeNull();
	});
});

describe("the crew", () => {
	const watched = new Map([
		[1, new Set(["a", "b", "c", "x"])],
		[2, new Set(["a", "b", "c", "d"])],
		[3, new Set(["a", "d"])],
		[4, new Set(["d", "b"])],
		[5, new Set<string>()],
	]);
	const countable = ["a", "b", "c", "d", "x"];

	it("finds your twin by overlap, with rating agreement", () => {
		const twin = findTwin(1, watched, [
			rating({ userId: 1, key: "a", stars: 8 }),
			rating({ userId: 2, key: "a", stars: 6 }),
			rating({ userId: 1, key: "b", stars: 4 }),
			rating({ userId: 2, key: "b", stars: 4 }),
		]);
		expect(twin).toEqual({ userId: 2, shared: 3, similarity: 0.6, agreement: 0.5 });
		expect(findTwin(5, watched, [])).toBeNull();
		expect(findTwin(3, watched, [])?.agreement).toBeNull();
	});

	it("knows what only you have seen and what you're missing", () => {
		expect(onlyYou(1, watched, countable)).toEqual(["x"]);
		expect(onlyYou(3, watched, countable)).toEqual([]);
		// Three others have watched something; "most" is 2 of them.
		expect(missing(1, watched, countable)).toEqual([{ key: "d", count: 3 }]);
		expect(missing(3, watched, countable)).toEqual([
			{ key: "b", count: 3 },
			{ key: "c", count: 2 },
		]);
	});

	it("shares places on ties", () => {
		expect(placeOf([5, 9, 9, 2], 9)).toBe(1);
		expect(placeOf([5, 9, 9, 2], 5)).toBe(3);
	});

	it("hands out superlatives, ties included, and skips empty ones", () => {
		const fact = (p: Partial<CrewFacts>): CrewFacts => ({
			userId: 1,
			logged: 0,
			minutes: 0,
			rewatches: 0,
			percent: 0,
			ratings: 0,
			ratingAverage: null,
			reviews: 0,
			badges: 0,
			quizWins: 0,
			hosted: 0,
			...p,
		});
		const out = superlatives([
			fact({ userId: 1, logged: 12, minutes: 1500, percent: 80, ratings: 5, ratingAverage: 4.2 }),
			fact({
				userId: 2,
				logged: 12,
				minutes: 30,
				percent: 55.5,
				quizWins: 3,
				ratings: 3,
				ratingAverage: 8,
			}),
			fact({ userId: 3 }),
		]);
		expect(out).toEqual([
			{ key: "logged", label: "Most logged", userIds: [1, 2], value: "12 logged" },
			{ key: "hours", label: "Most screen time", userIds: [1], value: "25 h" },
			{ key: "complete", label: "Completionist", userIds: [1], value: "80% of everything" },
			{ key: "quiz", label: "Quiz champ", userIds: [2], value: "3 wins" },
			{ key: "tough", label: "Toughest critic", userIds: [1], value: "2.1 ★ average" },
			{ key: "easy", label: "Easiest to please", userIds: [2], value: "4 ★ average" },
		]);
		// One qualifying critic is only the toughest.
		expect(superlatives([fact({ ratings: 4, ratingAverage: 6 })]).map((s) => s.key)).toEqual([
			"tough",
		]);
	});
});

describe("review API", () => {
	let fx: Fixture;
	let lucas: string;
	let lucasId: number;
	const year = new Date().getUTCFullYear();

	beforeEach(async () => {
		({ lucas, lucasId } = await twoMembers());
		fx = await seedCatalog();
	});

	it("builds a member's year and the crew's", async () => {
		const chuckId = await userIdByName("Chuck");
		const insert = (
			userId: number,
			type: string,
			id: number,
			day: string | null,
			source = "manual",
		) =>
			env.DB.prepare(
				`INSERT INTO watch_logs (user_id, target_type, target_id, watched_on, source, created_at)
				VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
			)
				.bind(userId, type, id, day, source, Date.UTC(year, 0, 15))
				.run();
		// History from the old list: no year.
		await insert(lucasId, "title", fx.ironMan, null, "import");
		// This year: a rewatch (dated), a first watch (undated, logged this year), an episode.
		await insert(lucasId, "title", fx.ironMan, `${year}-02-03`);
		await insert(lucasId, "season", fx.s1, null);
		await insert(lucasId, "episode", fx.s2Episodes[0] ?? 0, `${year}-02-10`);
		// Last year.
		await insert(lucasId, "season", fx.s2, `${year - 1}-07-01`);
		await insert(chuckId, "title", fx.ironMan, `${year}-04-01`);
		await insert(chuckId, "season", fx.s1, null);

		const res = await call("GET", `/api/review/${year}/lucas`, { cookie: lucas });
		expect(res.status).toBe(200);
		const r = res.body;
		expect(r).toMatchObject({
			year,
			inProgress: true,
			logged: 2,
			firstTimes: 1,
			rewatches: 1,
			episodes: 1,
			// Iron Man 126 + Daredevil S1 (50+55+60) + one S2 episode 50.
			minutes: 126 + 165 + 50,
			dated: 1,
			busiestMonth: { month: 1, count: 1 },
			place: 1,
			twin: { userId: chuckId, shared: 2 },
		});
		expect(r.member.displayName).toBe("Lucas");
		expect(r.years).toEqual([year, year - 1]);
		expect(r.totals).toMatchObject({ watched: 3 });
		expect(r.onlyYou.map((i: any) => i.seasonNumber)).toEqual([2]);

		const last = (await call("GET", `/api/review/${year - 1}/lucas`, { cookie: lucas })).body;
		expect(last).toMatchObject({ inProgress: false, logged: 1, firstTimes: 1 });

		const crew = (await call("GET", `/api/review/${year}`, { cookie: lucas })).body;
		expect(crew).toMatchObject({ logged: 4, quizGames: 0 });
		expect(crew.mostWatched.map((i: any) => [i.name, i.count])).toEqual([
			["Iron Man", 2],
			["Daredevil", 2],
		]);
		expect(crew.superlatives[0]).toMatchObject({ key: "logged", userIds: [lucasId, chuckId] });
		expect(crew.people[0].userId).toBe(lucasId);
	});

	it("checks the year and the member", async () => {
		expect((await call("GET", `/api/review/${year + 1}/lucas`, { cookie: lucas })).status).toBe(
			404,
		);
		expect((await call("GET", "/api/review/abc", { cookie: lucas })).status).toBe(404);
		expect((await call("GET", `/api/review/${year}/nobody`, { cookie: lucas })).status).toBe(404);
		expect((await call("GET", `/api/review/${year}`)).status).toBe(401);
	});
});

describe("history", () => {
	it("leaves catch-ups out of the year, and migration 0007 marks old ones", async () => {
		const { lucas, lucasId } = await twoMembers();
		const fx = await seedCatalog();
		const year = new Date().getUTCFullYear();
		await call("POST", "/api/watch/catch-up", {
			cookie: lucas,
			body: { targets: [{ targetType: "title", targetId: fx.ironMan }] },
		});
		const r = (await call("GET", `/api/review/${year}/lucas`, { cookie: lucas })).body;
		expect(r).toMatchObject({ logged: 0, totals: { watched: 1 } });

		// A catch-up from before the source existed, and an ordinary undated watch.
		await env.DB.prepare("UPDATE watch_logs SET source = 'manual' WHERE user_id = ?1")
			.bind(lucasId)
			.run();
		await env.DB.prepare(
			"INSERT INTO watch_logs (user_id, target_type, target_id, source, created_at) VALUES (?1, 'season', ?2, 'manual', 5)",
		)
			.bind(lucasId, fx.s1)
			.run();
		const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0007_"));
		expect(migration).toBeDefined();
		for (const query of migration?.queries ?? []) {
			await env.DB.prepare(query).run();
		}
		const rows = await env.DB.prepare(
			"SELECT target_type AS t, source FROM watch_logs WHERE user_id = ?1 ORDER BY id",
		)
			.bind(lucasId)
			.all();
		expect(rows.results).toEqual([
			{ t: "title", source: "catch_up" },
			{ t: "season", source: "manual" },
		]);
	});
});
