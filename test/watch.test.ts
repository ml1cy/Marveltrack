import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import type { Fixture } from "./helpers.ts";
import { call, seedCatalog, twoMembers, userIdByName } from "./helpers.ts";

let fx: Fixture;
let admin: string;
let adminId: number;
let lucas: string;
let lucasId: number;

beforeEach(async () => {
	({ admin, adminId, lucas, lucasId } = await twoMembers());
	fx = await seedCatalog();
});

const watch = (cookie: string, targetType: string, targetId: number, watchedOn?: string | null) =>
	call("POST", "/api/watch", { cookie, body: { targetType, targetId, watchedOn } });
const unwatch = (cookie: string, targetType: string, targetId: number) =>
	call("POST", "/api/watch/remove", { cookie, body: { targetType, targetId } });
const detail = async (cookie: string, slug: string) =>
	(await call("GET", `/api/titles/${slug}`, { cookie })).body;
const catalogRow = async (cookie: string, slug: string) =>
	(await call("GET", "/api/catalog", { cookie })).body.titles.find(
		(t: { slug: string }) => t.slug === slug,
	);

async function logRows(userId: number) {
	const { results } = await env.DB.prepare(
		"SELECT target_type AS t, target_id AS id, watched_on AS d FROM watch_logs WHERE user_id = ?1 ORDER BY target_type, target_id",
	)
		.bind(userId)
		.all<{ t: string; id: number; d: string | null }>();
	return results;
}

describe("access", () => {
	it("requires a session", async () => {
		expect((await call("GET", "/api/catalog")).status).toBe(401);
		expect(
			(await call("POST", "/api/watch", { body: { targetType: "title", targetId: fx.ironMan } }))
				.status,
		).toBe(401);
	});

	it("still 404s unknown API paths", async () => {
		expect((await call("GET", "/api/nope")).status).toBe(404);
	});
});

describe("logging titles", () => {
	it("logs a watch and a rewatch as separate rows", async () => {
		expect((await watch(lucas, "title", fx.ironMan)).status).toBe(201);
		const again = await watch(lucas, "title", fx.ironMan, "2026-12-01");
		expect(again.status).toBe(201);
		expect(again.body.rewatch).toBe(true);

		const row = await catalogRow(admin, "iron-man");
		expect(row.seen).toEqual({ [lucasId]: 2 });

		const d = await detail(lucas, "iron-man");
		expect(d.seen).toEqual([{ userId: lucasId, count: 2 }]);
		expect(d.myLogs.map((l: { watchedOn: string | null }) => l.watchedOn)).toEqual([
			null,
			"2026-12-01",
		]);

		const { results } = await env.DB.prepare(
			"SELECT type FROM activity WHERE user_id = ?1 AND type != 'joined' ORDER BY id",
		)
			.bind(lucasId)
			.all<{ type: string }>();
		expect(results.map((r) => r.type)).toEqual(["watched", "rewatched"]);
	});

	it("rejects shows as titles, upcoming titles, future dates and bad dates", async () => {
		expect((await watch(lucas, "title", fx.daredevil)).status).toBe(400);
		expect((await watch(lucas, "title", fx.secretWars)).status).toBe(400);
		expect((await watch(lucas, "title", fx.ironMan, "2999-01-01")).status).toBe(400);
		expect((await watch(lucas, "title", fx.ironMan, "2026-02-30")).status).toBe(400);
		expect((await watch(lucas, "title", 9999)).status).toBe(404);
	});

	it("unchecks a title", async () => {
		await watch(lucas, "title", fx.ironMan);
		await watch(lucas, "title", fx.ironMan);
		expect((await unwatch(lucas, "title", fx.ironMan)).body.removed).toBe(2);
		expect((await catalogRow(lucas, "iron-man")).seen).toEqual({});
	});

	it("edits and deletes only your own watches", async () => {
		const { id } = (await watch(lucas, "title", fx.ironMan)).body;
		expect(
			(
				await call("PATCH", `/api/watch/${id}`, {
					cookie: admin,
					body: { watchedOn: "2026-01-01" },
				})
			).status,
		).toBe(404);
		expect((await call("DELETE", `/api/watch/${id}`, { cookie: admin })).status).toBe(404);

		expect(
			(
				await call("PATCH", `/api/watch/${id}`, {
					cookie: lucas,
					body: { watchedOn: "2026-01-01" },
				})
			).status,
		).toBe(200);
		expect(await logRows(lucasId)).toEqual([{ t: "title", id: fx.ironMan, d: "2026-01-01" }]);
		expect((await call("DELETE", `/api/watch/${id}`, { cookie: lucas })).status).toBe(200);
		expect(await logRows(lucasId)).toEqual([]);
	});
});

describe("seasons and episodes", () => {
	it("rolls every watched episode up into a watched season", async () => {
		await watch(lucas, "episode", fx.s1Episodes[0]!);
		await watch(lucas, "episode", fx.s1Episodes[1]!);
		let s1 = (await detail(lucas, "daredevil")).seasons[0];
		expect(s1.seen).toEqual([{ userId: lucasId, count: 0, episodesSeen: 2 }]);
		expect((await catalogRow(lucas, "daredevil")).seen).toEqual({});

		await watch(lucas, "episode", fx.s1Episodes[2]!);
		s1 = (await detail(lucas, "daredevil")).seasons[0];
		expect(s1.seen).toEqual([{ userId: lucasId, count: 1, episodesSeen: 3 }]);
		const row = await catalogRow(lucas, "daredevil");
		expect(row.seen).toEqual({ [lucasId]: 1 });
		expect(row.releasedSeasons).toBe(2);
	});

	it("shows every episode watched when the season is checked, without episode rows", async () => {
		await watch(lucas, "season", fx.s1);
		const s1 = (await detail(lucas, "daredevil")).seasons[0];
		expect(
			s1.episodes.every((e: { watched: boolean; myCount: number }) => e.watched && e.myCount === 0),
		).toBe(true);
		expect(await logRows(lucasId)).toEqual([{ t: "season", id: fx.s1, d: null }]);
		// Other members don't see Lucas's watches as their own.
		const adminView = (await detail(admin, "daredevil")).seasons[0];
		expect(adminView.episodes.some((e: { watched: boolean }) => e.watched)).toBe(false);
		expect(adminView.seen).toEqual([{ userId: lucasId, count: 1, episodesSeen: 3 }]);
	});

	it("unchecking one episode of a season-logged season converts the log to the other episodes", async () => {
		await watch(lucas, "season", fx.s1, "2026-11-05");
		await unwatch(lucas, "episode", fx.s1Episodes[1]!);

		expect(await logRows(lucasId)).toEqual([
			{ t: "episode", id: fx.s1Episodes[0]!, d: "2026-11-05" },
			{ t: "episode", id: fx.s1Episodes[2]!, d: "2026-11-05" },
		]);
		const s1 = (await detail(lucas, "daredevil")).seasons[0];
		expect(s1.episodes.map((e: { watched: boolean }) => e.watched)).toEqual([true, false, true]);
		expect(s1.seen).toEqual([{ userId: lucasId, count: 0, episodesSeen: 2 }]);
	});

	it("keeps rewatch counts when converting several season logs", async () => {
		await watch(lucas, "season", fx.s1);
		await watch(lucas, "season", fx.s1);
		await unwatch(lucas, "episode", fx.s1Episodes[0]!);
		const rows = await logRows(lucasId);
		expect(rows.filter((r) => r.id === fx.s1Episodes[1]).length).toBe(2);
		expect(rows.filter((r) => r.id === fx.s1Episodes[0]).length).toBe(0);
		// Re-checking the missing episode once completes one full pass (its single log is the minimum).
		await watch(lucas, "episode", fx.s1Episodes[0]!);
		expect((await detail(lucas, "daredevil")).seasons[0].seen[0].count).toBe(1);
	});

	it("unchecking a season removes season and episode logs, leaving other seasons alone", async () => {
		await watch(lucas, "season", fx.s1);
		await watch(lucas, "episode", fx.s1Episodes[0]!, "2026-10-01");
		await watch(lucas, "season", fx.s2);
		const before = (await detail(lucas, "daredevil")).seasons[0];
		expect(before.myDatedLogs).toBe(1);

		expect((await unwatch(lucas, "season", fx.s1)).body.removed).toBe(2);
		expect(await logRows(lucasId)).toEqual([{ t: "season", id: fx.s2, d: null }]);
	});

	it("doesn't touch other members' logs", async () => {
		await watch(admin, "season", fx.s1);
		await watch(lucas, "season", fx.s1);
		await unwatch(lucas, "episode", fx.s1Episodes[0]!);
		await unwatch(lucas, "season", fx.s1);
		expect(await logRows(adminId)).toEqual([{ t: "season", id: fx.s1, d: null }]);
	});
});

describe("profiles", () => {
	it("reports progress and hours, by username or id", async () => {
		await watch(lucas, "title", fx.ironMan);
		await watch(lucas, "title", fx.ironMan, "2026-12-02");
		await watch(lucas, "episode", fx.s1Episodes[0]!);

		const byName = await call("GET", "/api/users/lucas", { cookie: admin });
		expect(byName.status).toBe(200);
		const p = byName.body;
		// Units: Iron Man + 2 seasons (Secret Wars is upcoming).
		expect(p.stats).toMatchObject({
			watched: 1,
			total: 3,
			minutes: 126 * 2 + 50,
			firstWatchMinutes: 126 + 50,
		});
		expect(
			p.byFranchise.map((f: { franchise: string; watched: number }) => [f.franchise, f.watched]),
		).toEqual([
			["MCU", 1],
			["Netflix", 0],
		]);
		expect(
			p.recent.map((r: { slug: string; watchedOn: string | null }) => [r.slug, r.watchedOn]),
		).toEqual([
			["iron-man", "2026-12-02"],
			["iron-man", null],
		]);

		const evan = await call("GET", `/api/users/${await userIdByName("Evan")}`, { cookie: lucas });
		expect(evan.status).toBe(200);
		expect(evan.body.member.claimed).toBe(false);
		expect((await call("GET", "/api/users/nobody", { cookie: lucas })).status).toBe(404);
	});
});
