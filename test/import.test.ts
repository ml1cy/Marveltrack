import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";
import { getDb } from "../src/worker/db/client.ts";
import { runCommitBatch, runMatchBatch } from "../src/worker/import/service.ts";
import { SEED_LIST } from "../src/worker/import/seed-list.ts";
import { Tmdb } from "../src/worker/import/tmdb.ts";
import { ADMIN_EMAIL, call, signIn } from "./helpers.ts";

const TODAY = "2026-12-19";

/** Fake TMDB: search returns one exact hit per query; details return fixed data. */
function fakeTmdb(): Tmdb {
	const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
	const fetcher = (async (input: string | URL | Request) => {
		const url = new URL(input instanceof Request ? input.url : input);
		const p = url.pathname.replace("/3", "");
		if (p.startsWith("/search/")) {
			const query = url.searchParams.get("query")!;
			const year = url.searchParams.get("year") ?? url.searchParams.get("first_air_date_year");
			const id = 1000 + SEED_LIST.findIndex((r) => (r.query ?? r.name) === query);
			const date = `${year ?? "2000"}-05-01`;
			return json({
				results: [
					{
						id,
						title: query,
						name: query,
						release_date: date,
						first_air_date: date,
						poster_path: "/p.jpg",
						overview: "",
					},
				],
			});
		}
		const movie = /^\/movie\/(\d+)$/.exec(p);
		if (movie) {
			return json({
				id: Number(movie[1]),
				title: "x",
				release_date: "2008-05-02",
				runtime: 126,
				poster_path: "/p.jpg",
				overview: "o",
			});
		}
		const season = /^\/tv\/(\d+)\/season\/(\d+)$/.exec(p);
		if (season) {
			const episodes = Array.from({ length: 13 }, (_, i) => ({
				episode_number: i + 1,
				name: `E${i + 1}`,
				air_date: "2015-04-10",
				runtime: 55,
			}));
			return json({ season_number: Number(season[2]), episodes });
		}
		const tv = /^\/tv\/(\d+)$/.exec(p);
		if (tv) {
			return json({
				id: Number(tv[1]),
				name: "x",
				first_air_date: "2015-04-10",
				poster_path: "/p.jpg",
				overview: "o",
				episode_run_time: [55],
				seasons: [
					{ season_number: 0, name: "Specials", air_date: null, episode_count: 2 },
					{ season_number: 1, name: "Season 1", air_date: "2015-04-10", episode_count: 13 },
					{ season_number: 2, name: "Season 2", air_date: "2016-03-18", episode_count: 13 },
				],
			});
		}
		return new Response("not found", { status: 404 });
	}) as typeof fetch;
	return new Tmdb("test-key", fetcher);
}

async function commitAll(cookie: string) {
	for (let i = 0; i < 60; i++) {
		const res = await call("POST", "/api/admin/import/commit", { cookie });
		expect(res.status).toBe(200);
		if (res.body.remaining === 0) {
			return;
		}
	}
	throw new Error("commit never finished");
}

describe("import of the original list", () => {
	it("loads 105 pending rows and blocks commit until every row is resolved", async () => {
		const admin = await signIn(ADMIN_EMAIL);
		const summary = await call("GET", "/api/admin/import", { cookie: admin });
		expect(summary.body.rows).toHaveLength(105);
		expect(summary.body.counts.pending).toBe(105);
		expect(summary.body.tmdbConfigured).toBe(false);
		expect((await call("POST", "/api/admin/import/match", { cookie: admin })).status).toBe(400);
		expect((await call("POST", "/api/admin/import/commit", { cookie: admin })).status).toBe(409);
	});

	it("imports without TMDB: titles, Season 1 for shows, and undated history", async () => {
		const admin = await signIn(ADMIN_EMAIL);
		await call("GET", "/api/admin/import", { cookie: admin });
		expect((await call("POST", "/api/admin/import/skip-matching", { cookie: admin })).status).toBe(
			200,
		);
		await commitAll(admin);

		const titles = await env.DB.prepare("SELECT * FROM titles ORDER BY release_order").all<any>();
		expect(titles.results).toHaveLength(105);
		expect(titles.results[0]).toMatchObject({
			name: "Blade",
			slug: "blade",
			release_order: 1,
			chrono_order: 1,
		});
		expect(titles.results.find((t) => t.name === "Avengers: Secret Wars").status).toBe("upcoming");
		expect(titles.results.filter((t) => t.status === "upcoming")).toHaveLength(1);

		const ddNetflix = titles.results.find((t) => t.name === "Daredevil (Netflix)");
		expect(ddNetflix).toMatchObject({
			kind: "show",
			franchise: "Netflix",
			slug: "daredevil-netflix",
		});
		const shows = SEED_LIST.filter((r) => r.kind === "show").length;
		const seasons = await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM seasons WHERE number = 1",
		).first<{ n: number }>();
		expect(seasons?.n).toBe(shows);

		// Every letter in "Seen by" became exactly one undated import log.
		for (const [code, name] of [
			["L", "Lucas"],
			["C", "Chuck"],
			["I", "Ijaz"],
			["E", "Evan"],
			["T", "Tyler"],
		] as const) {
			const expected = SEED_LIST.filter((r) => r.seen.includes(code)).length;
			const row = await env.DB.prepare(
				`SELECT COUNT(*) AS n, SUM(watched_on IS NULL) AS undated, SUM(source = 'import') AS imported
				 FROM watch_logs w JOIN users u ON u.id = w.user_id WHERE u.display_name = ?1`,
			)
				.bind(name)
				.first<{ n: number; undated: number; imported: number }>();
			expect(row).toEqual({ n: expected, undated: expected, imported: expected });
		}

		// Show history attaches to Season 1, everything else to the title.
		const showLogs = await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM watch_logs WHERE target_type = 'season'",
		).first<{ n: number }>();
		const expectedShowLogs = SEED_LIST.filter((r) => r.kind === "show").reduce(
			(n, r) => n + r.seen.length,
			0,
		);
		expect(showLogs?.n).toBe(expectedShowLogs);

		// Re-running commit is a no-op.
		const again = await call("POST", "/api/admin/import/commit", { cookie: admin });
		expect(again.body).toEqual({ processed: 0, remaining: 0 });
	});

	it("matches with TMDB, keeps ambiguous rows for review, and pulls seasons and episodes", async () => {
		const admin = await signIn(ADMIN_EMAIL);
		await call("GET", "/api/admin/import", { cookie: admin });
		const db = getDb(env.DB);
		const tmdb = fakeTmdb();
		let remaining = 1;
		while (remaining > 0) {
			remaining = (await runMatchBatch(db, tmdb)).remaining;
		}

		const rows = (await call("GET", "/api/admin/import", { cookie: admin })).body
			.rows as Array<any>;
		const byName = (n: string) => rows.find((r) => r.name === n);
		expect(byName("Iron Man")).toMatchObject({ status: "matched", tmdbId: 1013 });
		expect(byName("One-Shot: Item 47").status).toBe("needs_review");
		expect(byName("Werewolf by Night").status).toBe("needs_review");
		expect(byName("Avengers: Doomsday").status).toBe("needs_review");

		// Admin confirms every flagged row as suggested, sets a chrono order, and commits.
		for (const r of rows.filter((r) => r.status === "needs_review")) {
			const res = await call("PATCH", `/api/admin/import/rows/${r.rowNo}`, {
				cookie: admin,
				body: { action: "confirm", chronoOrder: r.rowNo },
			});
			expect(res.status).toBe(200);
		}
		await call("PATCH", "/api/admin/import/rows/21", {
			cookie: admin,
			body: { action: "confirm", chronoOrder: 1 },
		});
		let left = 1;
		while (left > 0) {
			left = (await runCommitBatch(db, tmdb, TODAY)).remaining;
		}

		const cap = await env.DB.prepare(
			"SELECT tmdb_id, runtime_min, chrono_order, phase, saga FROM titles WHERE release_order = 21",
		).first();
		expect(cap).toEqual({
			tmdb_id: 1020,
			runtime_min: 126,
			chrono_order: 1,
			phase: 1,
			saga: "Infinity Saga",
		});

		// Daredevil (Netflix): specials skipped, two seasons of 13 episodes.
		const dd = await env.DB.prepare(
			`SELECT s.number, COUNT(e.id) AS eps, SUM(e.runtime_min) AS mins FROM seasons s
			 JOIN titles t ON t.id = s.title_id LEFT JOIN episodes e ON e.season_id = s.id
			 WHERE t.slug = 'daredevil-netflix' GROUP BY s.number ORDER BY s.number`,
		).all();
		expect(dd.results).toEqual([
			{ number: 1, eps: 13, mins: 715 },
			{ number: 2, eps: 13, mins: 715 },
		]);
	});
});
