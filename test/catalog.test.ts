import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { autoMatchBatch } from "../src/worker/catalog/match.ts";
import {
	mergeTitle,
	parseMovie,
	parseSeasons,
	parseTv,
	readStoredProviders,
} from "../src/worker/catalog/rules.ts";
import { flipReleased, loadSyncTitle, syncDue, syncTitle } from "../src/worker/catalog/sync.ts";
import { Tmdb } from "../src/worker/import/tmdb.ts";
import { call, seedCatalog, twoMembers } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const TODAY = "2026-12-20";

const providers = (us?: unknown) => ({ results: us === undefined ? {} : { US: us, GB: {} } });

const IRON_MAN = {
	id: 1726,
	title: "Iron Man",
	release_date: "2008-04-30",
	runtime: 126,
	poster_path: "/iron.jpg",
	overview: "Tony builds a suit.",
	"watch/providers": providers({
		link: "https://www.themoviedb.org/movie/1726/watch?locale=US",
		flatrate: [
			{ provider_id: 337, provider_name: "Disney Plus", logo_path: "/d.jpg", display_priority: 2 },
			{ provider_id: 15, provider_name: "Hulu", logo_path: "/h.jpg", display_priority: 1 },
		],
		ads: [
			{ provider_id: 300, provider_name: "Pluto TV", logo_path: "/p.jpg", display_priority: 5 },
		],
		free: [
			{ provider_id: 300, provider_name: "Pluto TV", logo_path: "/p.jpg", display_priority: 5 },
		],
		rent: [{ provider_id: 2, provider_name: "Apple TV", logo_path: "/a.jpg", display_priority: 3 }],
		buy: [{ provider_id: 2, provider_name: "Apple TV", logo_path: "/a.jpg", display_priority: 3 }],
	}),
};

const DAREDEVIL = {
	id: 61_889,
	name: "Marvel's Daredevil",
	first_air_date: "2015-04-10",
	poster_path: "/dd.jpg",
	overview: "Hell's Kitchen.",
	episode_run_time: [55],
	seasons: [
		{ season_number: 0, name: "Specials", air_date: null, episode_count: 4 },
		{ season_number: 1, name: "Season 1", air_date: "2015-04-10", episode_count: 3 },
		{ season_number: 2, name: "Season 2", air_date: "2016-03-18", episode_count: 2 },
		{ season_number: 3, name: "Season 3", air_date: "2018-10-19", episode_count: 2 },
		// Announced, nothing known yet: skipped.
		{ season_number: 4, name: "Season 4", air_date: null, episode_count: 0 },
	],
	"watch/providers": providers(),
};

const episodes = (n: number, runtimes: Array<number | null>) =>
	runtimes.map((runtime, i) => ({
		episode_number: i + 1,
		name: `S${n}E${i + 1}`,
		air_date: "2015-04-10",
		runtime,
	}));

type FakeSeason = { season_number: number; episodes: ReturnType<typeof episodes> };
const SEASONS: Record<string, FakeSeason> = {
	"season/1": { season_number: 1, episodes: episodes(1, [53, null, 61]) },
	"season/2": { season_number: 2, episodes: episodes(2, [50, 50]) },
	"season/3": { season_number: 3, episodes: episodes(3, [58, 59]) },
};

const SEARCH: Record<string, Array<unknown>> = {
	"Iron Man": [
		{
			id: 1726,
			title: "Iron Man",
			release_date: "2008-04-30",
			poster_path: "/iron.jpg",
			overview: "",
		},
	],
	Daredevil: [
		{
			id: 61_889,
			name: "Marvel's Daredevil",
			first_air_date: "2015-04-10",
			poster_path: null,
			overview: "",
		},
		{
			id: 1,
			name: "Daredevil: Born Again",
			first_air_date: "2025-03-04",
			poster_path: null,
			overview: "",
		},
	],
};

/** Fake TMDB keyed by path; `movies` lets a test change a movie's data. */
type FakeMovie = Omit<typeof IRON_MAN, "watch/providers"> & {
	"watch/providers": ReturnType<typeof providers>;
	credits?: { cast: Array<{ name: string; character: string; order: number }> };
};
function fakeFetch(movies: Record<number, FakeMovie> = { 1726: IRON_MAN }) {
	const calls: Array<string> = [];
	const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
	const fetcher = async (input: string | URL | Request) => {
		const url = new URL(input instanceof Request ? input.url : input);
		const path = url.pathname.replace(/^\/3/, "");
		calls.push(`${path}?${url.searchParams.get("append_to_response") ?? ""}`);
		if (path.startsWith("/search/")) {
			return json({ results: SEARCH[url.searchParams.get("query") ?? ""] ?? [] });
		}
		const movie = /^\/movie\/(\d+)$/.exec(path);
		if (movie && movies[Number(movie[1])]) {
			return json(movies[Number(movie[1])]);
		}
		if (path === "/tv/61889") {
			const append = url.searchParams.get("append_to_response") ?? "";
			if (append.startsWith("season/")) {
				return json(Object.fromEntries(append.split(",").map((k) => [k, SEASONS[k]])));
			}
			return json(DAREDEVIL);
		}
		if (path === "/movie/429") {
			return new Response("slow down", { status: 429 });
		}
		return new Response("not found", { status: 404 });
	};
	return { fetcher, calls };
}

const tmdbWith = (fetcher: ReturnType<typeof fakeFetch>["fetcher"]) =>
	new Tmdb("test-key", fetcher);

describe("sync rules", () => {
	it("parses a movie with US providers, sorted, free and ads merged", () => {
		const { fields, providers: p } = parseMovie(IRON_MAN);
		expect(fields).toEqual({
			releaseDate: "2008-04-30",
			runtimeMin: 126,
			posterPath: "/iron.jpg",
			overview: "Tony builds a suit.",
		});
		expect(p?.stream.map((x) => x.name)).toEqual(["Hulu", "Disney Plus"]);
		expect(p?.free.map((x) => x.name)).toEqual(["Pluto TV"]);
		expect(p?.rent).toEqual([{ id: 2, name: "Apple TV", logoPath: "/a.jpg" }]);
		expect(p?.link).toContain("themoviedb.org");
	});

	it("keeps the top-billed cast with named characters", () => {
		expect(parseMovie(IRON_MAN).cast).toBeNull();
		const { cast } = parseMovie({
			...IRON_MAN,
			credits: {
				cast: [
					{ name: "Gwyneth Paltrow", character: "Pepper Potts", order: 1 },
					{ name: "Robert Downey Jr.", character: "Tony Stark", order: 0 },
					{ name: "Nobody", character: "", order: 2 },
					"junk",
				],
			},
		});
		expect(cast).toEqual([
			{ name: "Robert Downey Jr.", character: "Tony Stark" },
			{ name: "Gwyneth Paltrow", character: "Pepper Potts" },
		]);
		const tv = parseTv({
			...DAREDEVIL,
			aggregate_credits: {
				cast: [
					{
						name: "Charlie Cox",
						order: 0,
						roles: [
							{ character: "Jack Murdock (young)", episode_count: 1 },
							{ character: "Matt Murdock / Daredevil", episode_count: 39 },
						],
					},
				],
			},
		});
		expect(tv.cast).toEqual([{ name: "Charlie Cox", character: "Matt Murdock / Daredevil" }]);
	});

	it("treats blanks as missing and no US entry as no providers", () => {
		const { fields, providers: p } = parseMovie({
			release_date: "",
			runtime: 0,
			poster_path: null,
			overview: "",
			"watch/providers": providers(),
		});
		expect(fields).toEqual({
			releaseDate: null,
			runtimeMin: null,
			posterPath: null,
			overview: null,
		});
		expect(p).toEqual({ link: null, stream: [], free: [], rent: [], buy: [] });
		// No watch/providers block at all: nothing to store.
		expect(parseMovie({ release_date: "2020-01-01" }).providers).toBeNull();
	});

	it("skips specials and empty announced seasons; falls back to the show's runtime", () => {
		const tv = parseTv(DAREDEVIL);
		expect(tv.seasons.map((s) => s.number)).toEqual([1, 2, 3]);
		expect(tv.fallbackRuntime).toBe(55);
		const eps = parseSeasons(SEASONS, [1, 2], tv.fallbackRuntime);
		expect(eps.get(1)?.map((e) => e.runtimeMin)).toEqual([53, 55, 61]);
		expect(eps.get(2)).toHaveLength(2);
		expect(parseSeasons({}, [5], null).has(5)).toBe(false);
	});

	it("never blanks stored data; status follows the date", () => {
		const current = {
			releaseDate: "2027-12-17",
			runtimeMin: 150,
			posterPath: "/old.jpg",
			overview: "Old",
			status: "upcoming" as const,
		};
		const empty = { releaseDate: null, runtimeMin: null, posterPath: null, overview: null };
		expect(mergeTitle(current, empty, TODAY)).toEqual(current);
		expect(mergeTitle(current, { ...empty, releaseDate: "2026-12-18" }, TODAY).status).toBe(
			"released",
		);
		expect(mergeTitle({ ...current, releaseDate: null }, empty, TODAY).status).toBe("upcoming");
	});

	it("reads stored providers back, ignoring junk", () => {
		const p = parseMovie(IRON_MAN).providers;
		expect(readStoredProviders(JSON.stringify(p))).toEqual(p);
		expect(readStoredProviders("{nope")).toBeNull();
		expect(readStoredProviders('{"stream":1}')).toBeNull();
	});
});

let fx: Fixture;
let admin: string;
let lucas: string;
let lucasId: number;

beforeEach(async () => {
	({ admin, lucas, lucasId } = await twoMembers());
	fx = await seedCatalog();
});

const link = (id: number, type: "movie" | "tv", tmdbId: number) =>
	env.DB.prepare("UPDATE titles SET tmdb_type = ?2, tmdb_id = ?3 WHERE id = ?1")
		.bind(id, type, tmdbId)
		.run();

async function sync(id: number, fetcher = fakeFetch().fetcher, now = NOW) {
	const t = await loadSyncTitle(env.DB, id);
	return syncTitle(env.DB, tmdbWith(fetcher), t!, now);
}

describe("syncing a title", () => {
	it("updates a movie and caches its providers for the title page", async () => {
		await link(fx.ironMan, "movie", 1726);
		const { fetcher, calls } = fakeFetch();
		await sync(fx.ironMan, fetcher);
		expect(calls).toEqual(["/movie/1726?watch/providers,credits"]);

		const row = await env.DB.prepare(
			"SELECT release_date, poster_path, overview, synced_at, name FROM titles WHERE id = ?1",
		)
			.bind(fx.ironMan)
			.first<any>();
		expect(row).toMatchObject({
			release_date: "2008-04-30",
			poster_path: "/iron.jpg",
			synced_at: NOW,
			// Curated names are kept.
			name: "Iron Man",
		});

		const page = await call("GET", "/api/titles/iron-man", { cookie: lucas });
		expect(page.body.providers.stream.map((p: any) => p.name)).toEqual(["Hulu", "Disney Plus"]);
		expect(page.body.providersFetchedAt).toBe(NOW);
		// Unsynced titles have no providers yet.
		const dd = await call("GET", "/api/titles/daredevil", { cookie: lucas });
		expect(dd.body.providers).toBeNull();
	});

	it("stores cast for quiz questions and never blanks it", async () => {
		await link(fx.ironMan, "movie", 1726);
		const credits = { cast: [{ name: "Robert Downey Jr.", character: "Tony Stark", order: 0 }] };
		await sync(fx.ironMan, fakeFetch({ 1726: { ...IRON_MAN, credits } }).fetcher);
		const stored = () =>
			env.DB.prepare(`SELECT "cast" FROM titles WHERE id = ?1`)
				.bind(fx.ironMan)
				.first<{ cast: string }>();
		expect(JSON.parse((await stored())?.cast ?? "null")).toEqual([
			{ name: "Robert Downey Jr.", character: "Tony Stark" },
		]);
		await sync(fx.ironMan, fakeFetch({ 1726: { ...IRON_MAN, credits: { cast: [] } } }).fetcher);
		expect(JSON.parse((await stored())?.cast ?? "null")).toHaveLength(1);
	});

	it("adds new seasons and episodes to a show without touching existing ones or their watches", async () => {
		await link(fx.daredevil, "tv", 61_889);
		await call("POST", "/api/watch", {
			cookie: lucas,
			body: { targetType: "episode", targetId: fx.s1Episodes[0] },
		});
		const { fetcher, calls } = fakeFetch();
		await sync(fx.daredevil, fetcher);
		// One request for details + providers, one for all seasons.
		expect(calls).toEqual([
			"/tv/61889?watch/providers,aggregate_credits",
			"/tv/61889?season/1,season/2,season/3",
		]);

		const seasons = await env.DB.prepare(
			"SELECT id, number, episode_count AS count FROM seasons WHERE title_id = ?1 ORDER BY number",
		)
			.bind(fx.daredevil)
			.all<any>();
		expect(seasons.results.map((s) => [s.number, s.count])).toEqual([
			[1, 3],
			[2, 2],
			[3, 2],
		]);
		expect(seasons.results[0].id).toBe(fx.s1);
		const s1 = await env.DB.prepare(
			"SELECT id, name, runtime_min AS runtime FROM episodes WHERE season_id = ?1 ORDER BY number",
		)
			.bind(fx.s1)
			.all<any>();
		expect(s1.results.map((e) => e.id)).toEqual(fx.s1Episodes);
		expect(s1.results.map((e) => e.runtime)).toEqual([53, 55, 61]);
		expect(s1.results[0].name).toBe("S1E1");
		const log = await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM watch_logs WHERE user_id = ?1 AND target_type = 'episode' AND target_id = ?2",
		)
			.bind(lucasId, fx.s1Episodes[0])
			.first<{ n: number }>();
		expect(log?.n).toBe(1);

		// Syncing again changes nothing.
		await sync(fx.daredevil);
		const count = await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM episodes e JOIN seasons s ON s.id = e.season_id WHERE s.title_id = ?1",
		)
			.bind(fx.daredevil)
			.first<{ n: number }>();
		expect(count?.n).toBe(7);
	});

	it("releases an upcoming title when its date arrives, once, with a feed event", async () => {
		await link(fx.secretWars, "movie", 999);
		const movies = {
			999: { ...IRON_MAN, id: 999, release_date: "2026-12-18", "watch/providers": providers() },
		};
		expect(await sync(fx.secretWars, fakeFetch(movies).fetcher)).toEqual({ released: true });
		expect(await sync(fx.secretWars, fakeFetch(movies).fetcher)).toEqual({ released: false });
		const feed = await call("GET", "/api/activity", { cookie: lucas });
		const released = feed.body.events.filter((e: any) => e.type === "released");
		expect(released).toHaveLength(1);
		expect(released[0].item.name).toBe("Avengers: Secret Wars");
		expect(released[0].userId).toBeNull();
	});

	it("keeps a logged title released even if TMDB moves its date out", async () => {
		await link(fx.ironMan, "movie", 1726);
		await call("POST", "/api/watch", {
			cookie: lucas,
			body: { targetType: "title", targetId: fx.ironMan },
		});
		const movies = { 1726: { ...IRON_MAN, release_date: "2027-05-01" } };
		await sync(fx.ironMan, fakeFetch(movies).fetcher);
		const row = await env.DB.prepare("SELECT status FROM titles WHERE id = ?1")
			.bind(fx.ironMan)
			.first<any>();
		expect(row.status).toBe("released");
	});

	it("flips unlinked upcoming titles by date", async () => {
		await env.DB.prepare("UPDATE titles SET release_date = '2026-12-20' WHERE id = ?1")
			.bind(fx.secretWars)
			.run();
		expect(await flipReleased(env.DB, Date.parse("2026-12-19T23:00:00Z"))).toBe(0);
		expect(await flipReleased(env.DB, NOW)).toBe(1);
		expect(await flipReleased(env.DB, NOW)).toBe(0);
	});
});

describe("syncing due titles", () => {
	it("syncs never-synced titles first, records failures, and isn't retried until due", async () => {
		await link(fx.ironMan, "movie", 1726);
		await link(fx.daredevil, "tv", 61_889);
		await link(fx.secretWars, "movie", 404);
		const tmdb = tmdbWith(fakeFetch().fetcher);
		expect(await syncDue(env.DB, tmdb, { limit: 2, now: NOW })).toEqual({
			processed: 2,
			failed: 0,
			remaining: 1,
		});
		expect(await syncDue(env.DB, tmdb, { limit: 2, now: NOW })).toEqual({
			processed: 1,
			failed: 1,
			remaining: 0,
		});
		const failed = await env.DB.prepare("SELECT sync_error FROM titles WHERE id = ?1")
			.bind(fx.secretWars)
			.first<any>();
		expect(failed.sync_error).toBe("TMDB has no entry with this id");
		// A day later everything is due again.
		const later = await syncDue(env.DB, tmdb, { limit: 1, now: NOW + 21 * 3_600_000 });
		expect(later.remaining).toBe(2);
	});

	it("stops on TMDB rate limiting without marking anything failed", async () => {
		await link(fx.ironMan, "movie", 429);
		const res = await syncDue(env.DB, tmdbWith(fakeFetch().fetcher), { limit: 4, now: NOW });
		expect(res).toEqual({ processed: 0, failed: 0, remaining: 1 });
	});
});

describe("admin catalog", () => {
	beforeEach(() => {
		Object.assign(env, { TMDB_API_KEY: "test-key" });
		vi.spyOn(globalThis, "fetch").mockImplementation(fakeFetch().fetcher);
	});
	afterEach(() => {
		Object.assign(env, { TMDB_API_KEY: "" });
		vi.restoreAllMocks();
	});

	it("is admin-only", async () => {
		expect((await call("GET", "/api/admin/catalog", { cookie: lucas })).status).toBe(403);
		expect(
			(await call("POST", "/api/admin/catalog/sync", { cookie: lucas, body: {} })).status,
		).toBe(403);
	});

	it("auto-matches confident titles and keeps candidates for the rest", async () => {
		const res = await autoMatchBatch(env.DB, tmdbWith(fakeFetch().fetcher), NOW);
		expect(res).toEqual({ processed: 3, linked: 1, remaining: 0 });
		const list = (await call("GET", "/api/admin/catalog", { cookie: admin })).body;
		expect(list.tmdbConfigured).toBe(true);
		const byName = (n: string) => list.titles.find((t: any) => t.name === n);
		expect(byName("Iron Man")).toMatchObject({ tmdbId: 1726, tmdbType: "movie", match: null });
		// Two close Daredevil results: left for review with both candidates.
		expect(byName("Daredevil").tmdbId).toBeNull();
		expect(byName("Daredevil").match.candidates.map((c: any) => c.id)).toEqual([61_889, 1]);
		expect(byName("Avengers: Secret Wars").match).toEqual({
			candidates: [],
			note: "No TMDB results",
		});
	});

	it("links by hand, syncs right away, and rejects conflicts and wrong types", async () => {
		const put = (id: number, tmdb: unknown) =>
			call("PUT", `/api/admin/catalog/${id}/tmdb`, { cookie: admin, body: { tmdb } });
		expect((await put(fx.daredevil, { type: "movie", id: 1726 })).status).toBe(409);
		const ok = await put(fx.daredevil, { type: "tv", id: 61_889 });
		expect(ok.status).toBe(200);
		expect(ok.body.syncError).toBeNull();
		const list = (await call("GET", "/api/admin/catalog", { cookie: admin })).body;
		const dd = list.titles.find((t: any) => t.id === fx.daredevil);
		expect(dd).toMatchObject({ seasons: 3, episodes: 7, syncError: null });
		expect(dd.syncedAt).toBeGreaterThan(0);

		await put(fx.ironMan, { type: "movie", id: 1726 });
		const clash = await put(fx.secretWars, { type: "movie", id: 1726 });
		expect(clash.status).toBe(409);
		expect(clash.body.error).toContain("Iron Man");

		// Unlinking keeps the data but drops streaming info.
		expect((await put(fx.ironMan, null)).status).toBe(200);
		const page = await call("GET", "/api/titles/iron-man", { cookie: lucas });
		expect(page.body.providers).toBeNull();
		expect(page.body.title.tmdbId).toBeNull();
	});

	it("reports a failed sync without failing the link", async () => {
		const res = await call("PUT", `/api/admin/catalog/${fx.ironMan}/tmdb`, {
			cookie: admin,
			body: { tmdb: { type: "movie", id: 404 } },
		});
		expect(res.status).toBe(200);
		expect(res.body.syncError).toBe("TMDB error 404");
	});

	it("adds a title from TMDB at the end of the list", async () => {
		const res = await call("POST", "/api/admin/catalog", {
			cookie: admin,
			body: {
				tmdbType: "tv",
				tmdbId: 61_889,
				kind: "show",
				franchise: "Netflix",
				name: "Daredevil (again)",
				releaseDate: "2015-04-10",
			},
		});
		// Already linked? No: the fixture's Daredevil isn't linked, so this is a new title.
		expect(res.status).toBe(201);
		expect(res.body.syncError).toBeNull();
		const row = await env.DB.prepare(
			"SELECT release_order AS o, chrono_order AS c, status, slug FROM titles WHERE id = ?1",
		)
			.bind(res.body.id)
			.first<any>();
		expect(row).toEqual({ o: 4, c: 4, status: "released", slug: res.body.slug });
		const again = await call("POST", "/api/admin/catalog", {
			cookie: admin,
			body: {
				tmdbType: "tv",
				tmdbId: 61_889,
				kind: "show",
				franchise: "Netflix",
				name: "Dupe",
				releaseDate: null,
			},
		});
		expect(again.status).toBe(409);
		const titles = await env.DB.prepare("SELECT COUNT(*) AS n FROM titles").first<{ n: number }>();
		expect(titles?.n).toBe(4);
		const wrongKind = await call("POST", "/api/admin/catalog", {
			cookie: admin,
			body: {
				tmdbType: "movie",
				tmdbId: 5,
				kind: "show",
				franchise: "MCU",
				name: "X",
				releaseDate: null,
			},
		});
		expect(wrongKind.status).toBe(400);
	});

	it("edits titles and runs sync batches", async () => {
		const patch = await call("PATCH", `/api/admin/catalog/${fx.secretWars}`, {
			cookie: admin,
			body: { chronoOrder: 99, releaseDate: "2027-12-17", name: "Secret Wars" },
		});
		expect(patch.status).toBe(200);
		const row = await env.DB.prepare(
			"SELECT chrono_order AS c, release_date AS d, name FROM titles WHERE id = ?1",
		)
			.bind(fx.secretWars)
			.first<any>();
		expect(row).toEqual({ c: 99, d: "2027-12-17", name: "Secret Wars" });
		expect(
			(await call("PATCH", `/api/admin/catalog/${fx.secretWars}`, { cookie: admin, body: {} }))
				.status,
		).toBe(400);

		await link(fx.ironMan, "movie", 1726);
		const first = await call("POST", "/api/admin/catalog/sync", { cookie: admin, body: {} });
		expect(first.body).toEqual({ processed: 1, failed: 0, remaining: 0 });
		const idle = await call("POST", "/api/admin/catalog/sync", { cookie: admin, body: {} });
		expect(idle.body.processed).toBe(0);
		const forced = await call("POST", "/api/admin/catalog/sync", {
			cookie: admin,
			body: { force: true },
		});
		expect(forced.body.processed).toBe(1);
	});

	it("explains a missing TMDB key", async () => {
		Object.assign(env, { TMDB_API_KEY: "" });
		const res = await call("POST", "/api/admin/catalog/auto-match", { cookie: admin });
		expect(res.status).toBe(400);
		expect(res.body.error).toContain("TMDB_API_KEY");
		expect((await call("GET", "/api/admin/catalog", { cookie: admin })).body.tmdbConfigured).toBe(
			false,
		);
	});
});
