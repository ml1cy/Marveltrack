import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ActivityEvent, Member } from "../src/shared/api.ts";
import {
	describeEvent,
	escapeMarkdown,
	flushDiscord,
	sendPartyReminders,
	starsText,
} from "../src/worker/social/discord.ts";
import type { BadgeFacts } from "../src/worker/social/rules.ts";
import {
	earnedBadges,
	periodRange,
	rankRatings,
	streaks,
	weekNumber,
} from "../src/worker/social/rules.ts";
import { awardBadges } from "../src/worker/social/service.ts";
import type { Fixture } from "./helpers.ts";
import { call, seedCatalog, twoMembers } from "./helpers.ts";

describe("streaks", () => {
	it("numbers weeks from Monday", () => {
		// 2026-12-14 is a Monday, 2026-12-20 a Sunday.
		expect(weekNumber("2026-12-14")).toBe(weekNumber("2026-12-20"));
		expect(weekNumber("2026-12-21")).toBe(weekNumber("2026-12-20") + 1);
		expect(weekNumber("2026-12-13")).toBe(weekNumber("2026-12-14") - 1);
	});

	it("finds the longest and current runs", () => {
		expect(streaks([], "2026-12-19")).toEqual({ longest: 0, current: 0 });
		const dates = [
			// three weeks in a row in November…
			"2026-11-02",
			"2026-11-10",
			"2026-11-11",
			"2026-11-16",
			// …a gap, then the last two weeks.
			"2026-12-08",
			"2026-12-15",
		];
		expect(streaks(dates, "2026-12-19")).toEqual({ longest: 3, current: 2 });
		// Still alive the week after the last watch; gone the week after that.
		expect(streaks(dates, "2026-12-22").current).toBe(2);
		expect(streaks(dates, "2026-12-29").current).toBe(0);
		// Across a year boundary.
		expect(streaks(["2026-12-28", "2027-01-04", "2027-01-11"], "2027-01-12")).toEqual({
			longest: 3,
			current: 3,
		});
	});
});

describe("badge rules", () => {
	const facts = (over: Partial<BadgeFacts> = {}): BadgeFacts => ({
		watched: new Set(),
		rowUnits: new Map(),
		oneShots: [],
		progress: { watched: 0, total: 10 },
		dayOne: false,
		partiesAttended: 0,
		reviews: 0,
		longestStreak: 0,
		quizWins: 0,
		quizPerfect: false,
		...over,
	});

	it("needs every unit of a collection that's in the catalog", () => {
		const rowUnits = new Map([
			[1, "title:1"],
			[3, "title:3"],
			[8, "title:8"],
		]);
		expect(
			earnedBadges(facts({ rowUnits, watched: new Set(["title:1", "title:3"]) })).has(
				"blade_runner",
			),
		).toBe(false);
		expect(
			earnedBadges(facts({ rowUnits, watched: new Set(["title:1", "title:3", "title:8"]) })).has(
				"blade_runner",
			),
		).toBe(true);
		// A collection with nothing in the catalog can't be earned.
		expect(earnedBadges(facts({ watched: new Set(["title:1"]) })).has("blade_runner")).toBe(false);
		expect(earnedBadges(facts()).has("one_shot_collector")).toBe(false);
		expect(
			earnedBadges(facts({ oneShots: ["title:5"], watched: new Set(["title:5"]) })).has(
				"one_shot_collector",
			),
		).toBe(true);
	});

	it("covers progress, parties, reviews, day one and streaks", () => {
		const half = earnedBadges(facts({ progress: { watched: 5, total: 10 } }));
		expect(half.has("perfectly_balanced")).toBe(true);
		expect(half.has("whatever_it_takes")).toBe(false);
		expect(
			earnedBadges(facts({ progress: { watched: 10, total: 10 } })).has("whatever_it_takes"),
		).toBe(true);
		expect(earnedBadges(facts({ progress: { watched: 0, total: 0 } })).size).toBe(0);
		expect(earnedBadges(facts({ partiesAttended: 4 })).has("party_animal")).toBe(false);
		expect(earnedBadges(facts({ partiesAttended: 5 })).has("party_animal")).toBe(true);
		expect(earnedBadges(facts({ reviews: 25 })).has("critic")).toBe(true);
		expect(earnedBadges(facts({ dayOne: true })).has("day_one")).toBe(true);
		const streak = earnedBadges(facts({ longestStreak: 12 }));
		expect([...streak].filter((k) => k.startsWith("streak_")).sort()).toEqual([
			"streak_12",
			"streak_4",
		]);
	});

	it("covers quiz wins and perfect games", () => {
		expect(earnedBadges(facts({ quizWins: 0 })).has("quiz_win")).toBe(false);
		const nine = earnedBadges(facts({ quizWins: 9 }));
		expect(nine.has("quiz_win")).toBe(true);
		expect(nine.has("quiz_master")).toBe(false);
		expect(earnedBadges(facts({ quizWins: 10 })).has("quiz_master")).toBe(true);
		expect(earnedBadges(facts({ quizPerfect: true })).has("quiz_perfect")).toBe(true);
	});
});

describe("leaderboard rules", () => {
	it("computes period ranges", () => {
		expect(periodRange("all", "2026-12-19")).toBeNull();
		expect(periodRange("year", "2026-12-19")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
		expect(periodRange("month", "2026-02-10")).toEqual({ from: "2026-02-01", to: "2026-02-31" });
	});

	it("ranks ratings with a minimum count", () => {
		const r = rankRatings([
			{ key: "a", stars: 10 },
			{ key: "a", stars: 8 },
			{ key: "b", stars: 2 },
			{ key: "b", stars: 10 },
			{ key: "c", stars: 4 },
			{ key: "c", stars: 4 },
			{ key: "solo", stars: 10 },
		]);
		expect(r.highest.map((x) => x.key)).toEqual(["a", "b", "c"]);
		expect(r.highest[0]).toEqual({ key: "a", average: 4.5, spread: 0.5, count: 2 });
		expect(r.lowest.map((x) => x.key)).toEqual(["c", "b", "a"]);
		// c has no spread, so it isn't divisive.
		expect(r.divisive.map((x) => x.key)).toEqual(["b", "a"]);
		expect(r.divisive[0]?.spread).toBe(2);
	});
});

describe("discord formatting", () => {
	const members = new Map<number, Member>([
		[
			1,
			{
				id: 1,
				username: "lucas",
				displayName: "Lucas",
				emoji: "🥬",
				avatarUrl: null,
				role: "member",
				claimed: true,
			},
		],
	]);
	const ctx = { members, siteUrl: "https://tracker.example" };
	const item = {
		targetType: "title" as const,
		targetId: 9,
		slug: "iron-man",
		name: "Iron Man",
		seasonNumber: null,
		posterPath: null,
		franchise: "MCU" as const,
		releaseOrder: 1,
		chronoOrder: 1,
		year: 2008,
	};
	const event = (over: Partial<ActivityEvent>): ActivityEvent => ({
		id: 1,
		type: "watched",
		userId: 1,
		groupId: null,
		createdAt: 0,
		item,
		stars: null,
		watchedOn: null,
		badgeKey: null,
		pollId: null,
		question: null,
		winner: null,
		partyId: null,
		scheduledAt: null,
		attendees: [],
		quiz: null,
		count: null,
		items: [],
		...over,
	});

	it("writes one line per event with links", () => {
		expect(describeEvent(event({}), ctx)).toBe(
			"🥬 **Lucas** watched [Iron Man](https://tracker.example/t/iron-man)",
		);
		expect(describeEvent(event({ type: "released", userId: null }), ctx)).toBe(
			"🎬 [Iron Man](https://tracker.example/t/iron-man) is out now",
		);
		expect(describeEvent(event({ type: "reviewed", stars: 9 }), ctx)).toBe(
			"🥬 **Lucas** reviewed [Iron Man](https://tracker.example/t/iron-man) ★★★★½ (4.5/5)",
		);
		expect(describeEvent(event({ type: "badge", item: null, badgeKey: "critic" }), ctx)).toContain(
			"✍️ **Critic**",
		);
		expect(
			describeEvent(event({ type: "party_scheduled", scheduledAt: 1_800_000_000_000 }), ctx),
		).toContain("<t:1800000000:F>");
		expect(
			describeEvent(
				event({ type: "poll_closed", userId: null, item: null, question: "Next?", winner: item }),
				ctx,
			),
		).toBe("🗳️ Poll closed: **Next?** → [Iron Man](https://tracker.example/t/iron-man) wins");
	});

	it("describes quiz results", () => {
		const m = (id: number, emoji: string): [number, Member] => [
			id,
			{
				id,
				username: null,
				displayName: `M${id}`,
				emoji,
				avatarUrl: null,
				role: "member",
				claimed: false,
			},
		];
		const quizCtx = {
			members: new Map([...members, m(2, "🏈"), m(3, "🌲"), m(4, "🐊")]),
			siteUrl: "",
		};
		const quiz = (over: Partial<NonNullable<ActivityEvent["quiz"]>>) =>
			event({
				type: "quiz_finished",
				item: null,
				quiz: {
					gameId: 1,
					mode: "teams",
					teamScores: [4200, 3100],
					winningTeam: 0,
					winners: [1, 2],
					players: [
						{ userId: 3, team: 1, score: 2000 },
						{ userId: 1, team: 0, score: 3000 },
						{ userId: 2, team: 0, score: 1200 },
						{ userId: 4, team: 1, score: 1100 },
					],
					...over,
				},
			});
		expect(describeEvent(quiz({}), quizCtx)).toBe("🧠 Quiz (2v2): 🥬🏈 beat 🌲🐊 4,200–3,100");
		expect(
			describeEvent(quiz({ teamScores: [3100, 3100], winningTeam: null, winners: [] }), quizCtx),
		).toBe("🧠 Quiz (2v2): 🥬🏈 and 🌲🐊 tied at 3,100");
		expect(
			describeEvent(
				quiz({ mode: "ffa", teamScores: null, winningTeam: null, winners: [1] }),
				quizCtx,
			),
		).toBe("🧠 Quiz (free-for-all): 🥬 **Lucas** won · 🥬 3,000 · 🌲 2,000 · 🏈 1,200 · 🐊 1,100");
	});

	it("escapes user text", () => {
		expect(escapeMarkdown("**@everyone** [x](y)")).toBe(String.raw`\*\*\@everyone\*\* \[x\]\(y\)`);
		expect(
			describeEvent(event({ type: "poll_opened", item: null, question: "Best *ever*?" }), ctx),
		).toContain(String.raw`**Best \*ever\*?**`);
		expect(starsText(10)).toBe("★★★★★ (5/5)");
		expect(starsText(1)).toBe("½ (0.5/5)");
	});
});

// ---------- Through the API ----------

let fx: Fixture;
let admin: string;
let adminId: number;
let lucas: string;
let lucasId: number;

beforeEach(async () => {
	({ admin, adminId, lucas, lucasId } = await twoMembers());
	fx = await seedCatalog();
});

const watch = (cookie: string, targetType: string, targetId: number, watchedOn?: string) =>
	call("POST", "/api/watch", { cookie, body: { targetType, targetId, watchedOn } });
const badgesOf = async (cookie: string, user: string) =>
	(await call("GET", `/api/users/${user}`, { cookie })).body.badges.map((b: any) => b.key).sort();
const activityTypes = async () =>
	(
		await env.DB.prepare("SELECT type FROM activity ORDER BY id").all<{ type: string }>()
	).results.map((r) => r.type);

/** Links two catalog titles to the Spider-Verse rows of the original list. */
async function linkSpiderVerse(first: number, second: number) {
	await env.DB.batch(
		[
			[59, first],
			[86, second],
		].map(([row, titleId]) =>
			env.DB.prepare(
				"INSERT INTO import_rows (row_no, name, kind, franchise, tmdb_type, status, title_id) VALUES (?1, 'x', 'movie', 'Sony', 'movie', 'committed', ?2)",
			).bind(row, titleId),
		),
	);
}

describe("badges", () => {
	it("awards silently the first time, then posts to the feed", async () => {
		// Half of the 3 released units (Iron Man, Daredevil S1, S2) is 1.5: two units earn it.
		await env.DB.prepare(
			"INSERT INTO watch_logs (user_id, target_type, target_id, source) VALUES (?1, 'title', ?2, 'import'), (?1, 'season', ?3, 'import')",
		)
			.bind(lucasId, fx.ironMan, fx.s1)
			.run();
		await awardBadges(env.DB);
		expect(await badgesOf(lucas, "lucas")).toEqual(["perfectly_balanced"]);
		expect(await activityTypes()).not.toContain("badge");

		// Watching the rest (through the API) earns the next one, with a feed event.
		await watch(lucas, "season", fx.s2);
		expect(await badgesOf(lucas, "lucas")).toEqual(["perfectly_balanced", "whatever_it_takes"]);
		expect((await activityTypes()).filter((t) => t === "badge")).toHaveLength(1);

		// Awarded once: nothing new on a rewatch.
		await watch(lucas, "season", fx.s2);
		expect((await activityTypes()).filter((t) => t === "badge")).toHaveLength(1);
	});

	it("awards collections from the original list's rows", async () => {
		await awardBadges(env.DB); // initial silent run
		const second = (
			await env.DB.prepare(
				"INSERT INTO titles (kind, name, slug, franchise, release_order, status) VALUES ('movie', 'Across', 'across', 'Sony', 9, 'released') RETURNING id",
			).first<{ id: number }>()
		)?.id;
		await linkSpiderVerse(fx.ironMan, second ?? 0);
		await watch(admin, "title", fx.ironMan);
		expect(await badgesOf(admin, "ijaz")).not.toContain("spider_verse");
		await watch(admin, "title", second ?? 0);
		expect(await badgesOf(admin, "ijaz")).toContain("spider_verse");
	});

	it("awards Day One and streaks from dated watches", async () => {
		await awardBadges(env.DB);
		// Iron Man's release date in the fixture is 2008-05-02.
		await watch(lucas, "title", fx.ironMan, "2008-05-02");
		expect(await badgesOf(lucas, "lucas")).toContain("day_one");

		for (const date of ["2026-11-23", "2026-11-30", "2026-12-07"]) {
			await watch(admin, "title", fx.ironMan, date);
		}
		expect(await badgesOf(admin, "ijaz")).not.toContain("streak_4");
		await watch(admin, "title", fx.ironMan, "2026-12-14");
		expect(await badgesOf(admin, "ijaz")).toContain("streak_4");
		const profile = (await call("GET", "/api/users/ijaz", { cookie: lucas })).body;
		expect(profile.streak.longest).toBe(4);
	});
});

describe("leaderboards", () => {
	it("ranks watched, hours and ratings", async () => {
		await watch(lucas, "title", fx.ironMan, "2026-12-01");
		await watch(lucas, "season", fx.s1);
		await watch(admin, "title", fx.ironMan);
		await call("PUT", "/api/ratings", {
			cookie: lucas,
			body: { targetType: "title", targetId: fx.ironMan, stars: 10 },
		});
		await call("PUT", "/api/ratings", {
			cookie: admin,
			body: { targetType: "title", targetId: fx.ironMan, stars: 6 },
		});
		await call("PUT", "/api/ratings", {
			cookie: lucas,
			body: { targetType: "season", targetId: fx.s1, stars: 8 },
		});

		const all = (await call("GET", "/api/leaderboards", { cookie: lucas })).body;
		expect(all.watched[0]).toMatchObject({ userId: lucasId, watched: 2, total: 3 });
		expect(all.hours[0]).toMatchObject({ userId: lucasId, minutes: 126 + 165 });
		// Only Iron Man has two ratings.
		expect(all.ratings.highest).toHaveLength(1);
		expect(all.ratings.highest[0]).toMatchObject({ name: "Iron Man", average: 4, count: 2 });
		expect(all.ratings.divisive[0].spread).toBe(1);

		const netflix = (await call("GET", "/api/leaderboards?franchise=Netflix", { cookie: lucas }))
			.body;
		expect(netflix.watched.find((r: any) => r.userId === adminId).watched).toBe(0);

		// Time filters only count dated watches.
		const month = (await call("GET", "/api/leaderboards?period=year", { cookie: lucas })).body;
		const lucasRow = month.watched.find((r: any) => r.userId === lucasId);
		expect(lucasRow.total).toBeNull();
		const dated = await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM watch_logs WHERE watched_on LIKE ?1",
		)
			.bind(`${new Date().getUTCFullYear()}-%`)
			.first<{ n: number }>();
		expect(lucasRow.watched).toBe(dated?.n === 0 ? 0 : 1);

		expect((await call("GET", "/api/leaderboards?period=week", { cookie: lucas })).status).toBe(
			400,
		);
		expect((await call("GET", "/api/leaderboards?franchise=DC", { cookie: lucas })).status).toBe(
			400,
		);
	});
});

describe("activity feed", () => {
	it("pages newest first and filters by member", async () => {
		await watch(lucas, "title", fx.ironMan);
		await watch(lucas, "title", fx.ironMan);
		await watch(admin, "season", fx.s1);
		const first = (await call("GET", "/api/activity?limit=2", { cookie: lucas })).body;
		expect(first.events.map((e: any) => e.type)).toEqual(["watched", "rewatched"]);
		expect(first.events[0].item).toMatchObject({ name: "Daredevil", seasonNumber: 1 });
		expect(first.nextBefore).toBe(first.events[1].id);
		const rest = (
			await call("GET", `/api/activity?limit=2&before=${first.nextBefore}`, { cookie: lucas })
		).body;
		// The older events: Lucas's first watch and the two "joined" events.
		expect(rest.events.map((e: any) => e.type)).toEqual(["watched", "joined"]);

		const own = (await call("GET", "/api/activity?user=ijaz", { cookie: lucas })).body;
		expect(own.events.every((e: any) => e.userId === adminId)).toBe(true);
		expect((await call("GET", "/api/activity?user=nobody", { cookie: lucas })).status).toBe(404);
		expect((await call("GET", "/api/activity")).status).toBe(401);
	});

	it("never carries review text", async () => {
		await watch(lucas, "title", fx.ironMan);
		await call("PUT", "/api/ratings", {
			cookie: lucas,
			body: {
				targetType: "title",
				targetId: fx.ironMan,
				stars: 9,
				review: "Tony builds it in a cave",
				hasSpoilers: true,
			},
		});
		const feed = JSON.stringify((await call("GET", "/api/activity", { cookie: lucas })).body);
		expect(feed).toContain("reviewed");
		expect(feed).not.toContain("cave");
	});
});

describe("discord", () => {
	const HOOK = "https://discord.com/api/webhooks/123456/abc-DEF_789";
	let posts: Array<{ url: string; body: any }>;

	beforeEach(() => {
		posts = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			posts.push({ url: String(input), body: JSON.parse(String(init?.body)) });
			return new Response(null, { status: 204 });
		});
	});
	afterEach(() => {
		vi.restoreAllMocks();
	});

	type DiscordBody = { webhookUrl?: string; events: Array<string> };
	const save = (cookie: string, body: DiscordBody) =>
		call("PUT", "/api/groups/1/discord", { cookie, body });

	it("is admin-only and validates the webhook", async () => {
		expect((await save(lucas, { webhookUrl: HOOK, events: [] })).status).toBe(403);
		expect((await save(admin, { webhookUrl: "https://evil.example/x", events: [] })).status).toBe(
			400,
		);
		const res = await save(admin, { webhookUrl: HOOK, events: ["watched"] });
		expect(res.status).toBe(200);
		// The token is never sent back.
		expect(res.body).toEqual({ configured: true, webhookId: "123456", events: ["watched"] });
		expect(
			JSON.stringify((await call("GET", "/api/groups/1/discord", { cookie: admin })).body),
		).not.toContain("abc-DEF");
	});

	it("posts new activity once, only enabled types, never history", async () => {
		await watch(lucas, "title", fx.ironMan); // before the webhook: not posted
		await save(admin, { webhookUrl: HOOK, events: ["watched", "rated"] });
		expect(posts).toHaveLength(0);

		await watch(admin, "title", fx.ironMan);
		expect(posts).toHaveLength(1);
		expect(posts[0]?.url).toBe(HOOK);
		expect(posts[0]?.body.allowed_mentions).toEqual({ parse: [] });
		expect(posts[0]?.body.embeds[0].description).toContain(
			"**Ijaz** watched [Iron Man](https://tracker.example/t/iron-man)",
		);

		// Rewatches are off: the event is skipped (and not posted later either).
		await watch(admin, "title", fx.ironMan);
		expect(posts).toHaveLength(1);
		expect(await flushDiscord(env.DB)).toBe(0);

		// A review with spoilers posts the stars only.
		await call("PUT", "/api/ratings", {
			cookie: lucas,
			body: {
				targetType: "title",
				targetId: fx.ironMan,
				stars: 8,
				review: "Jarvis rules",
				hasSpoilers: true,
			},
		});
		await save(admin, { events: ["reviewed"] });
		await call("PUT", "/api/ratings", {
			cookie: admin,
			body: {
				targetType: "title",
				targetId: fx.ironMan,
				stars: 8,
				review: "Big twist at the end",
				hasSpoilers: true,
			},
		});
		const all = JSON.stringify(posts);
		expect(all).not.toContain("Jarvis");
		expect(all).not.toContain("twist");
		expect(posts.at(-1)?.body.embeds[0].description).toContain("reviewed");
	});

	it("reminds about parties starting soon, once", async () => {
		await save(admin, { webhookUrl: HOOK, events: ["party_reminder"] });
		const now = Date.now();
		await call("POST", "/api/parties", {
			cookie: admin,
			body: {
				targetType: "title",
				targetId: fx.ironMan,
				scheduledAt: now + 3_600_000,
				location: "Ijaz's",
			},
		});
		await call("POST", "/api/parties", {
			cookie: admin,
			body: { targetType: "title", targetId: fx.ironMan, scheduledAt: now + 5 * 3_600_000 },
		});
		expect(posts).toHaveLength(0); // party_scheduled is off
		expect(await sendPartyReminders(env.DB, now)).toBe(1);
		expect(posts[0]?.body.embeds[0].description).toMatch(/starts <t:\d+:R> at Ijaz's\. Going: 🥷🏿/);
		expect(await sendPartyReminders(env.DB, now + 60_000)).toBe(0);
	});

	it("sends a test message", async () => {
		expect((await call("POST", "/api/groups/1/discord/test", { cookie: admin })).status).toBe(502);
		await save(admin, { webhookUrl: HOOK, events: [] });
		expect((await call("POST", "/api/groups/1/discord/test", { cookie: admin })).status).toBe(200);
		expect(posts[0]?.body.content).toContain("connected");
	});

	it("survives Discord being unreachable", async () => {
		await save(admin, { webhookUrl: HOOK, events: ["watched"] });
		vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Network connection failed"));
		const res = await call("POST", "/api/groups/1/discord/test", { cookie: admin });
		expect(res.status).toBe(502);
		expect(res.body.error).toContain("Discord");
		// A watch still succeeds; the failed post is dropped, not retried.
		expect((await watch(lucas, "title", fx.ironMan)).status).toBe(201);
		expect(await flushDiscord(env.DB)).toBe(0);
	});
});
