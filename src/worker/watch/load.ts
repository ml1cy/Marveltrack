// D1 loaders that feed the pure rules in ./stats.ts.
import type { Audience } from "../groups/scope.ts";
import { audienceSql } from "../groups/scope.ts";
import { isFranchise, isKind } from "../../shared/api.ts";
import type { EpisodeProgress, StatSeason, StatTitle, UserLogs } from "./stats.ts";
import { emptyLogs } from "./stats.ts";

export type CatalogTitleRecord = StatTitle & {
	slug: string;
	name: string;
	shortName: string | null;
	saga: string | null;
	phase: number | null;
	releaseDate: string | null;
	posterPath: string | null;
	overview: string | null;
	releaseOrder: number;
	chronoOrder: number | null;
	tmdbId: number | null;
	tmdbType: "movie" | "tv" | null;
};

export type CatalogSeasonRecord = StatSeason & {
	number: number;
	name: string | null;
};

const TITLE_COLUMNS = `id, kind, franchise, status, tracked, runtime_min AS runtimeMin, slug, name,
	short_name AS shortName, saga, phase, release_date AS releaseDate, poster_path AS posterPath,
	overview, release_order AS releaseOrder, chrono_order AS chronoOrder, tmdb_id AS tmdbId,
	tmdb_type AS tmdbType`;

type RawTitle = Omit<CatalogTitleRecord, "tracked" | "kind" | "franchise"> & {
	tracked: number;
	kind: string;
	franchise: string;
};

const toTitle = (r: RawTitle): CatalogTitleRecord => ({
	...r,
	// The schema constrains both columns; fall back defensively rather than trust a cast.
	kind: isKind(r.kind) ? r.kind : "movie",
	franchise: isFranchise(r.franchise) ? r.franchise : "Other",
	tracked: r.tracked === 1,
});

// ---------- The catalog, kept in memory ----------
//
// Titles and seasons (with episode totals) are read on most pages but change only when the sync,
// the release flip or an admin touches them. Each Worker instance keeps its last copy and checks
// one row, `catalog_version`, per load instead of re-reading several hundred. Triggers (migration
// 0012) give that row a new random value whenever a column read here changes, so no write path
// can forget to. No row (a wiped test database) means no caching.

class CatalogCache<T extends object> {
	#version: string | null = null;
	#rows: Promise<ReadonlyArray<Readonly<T>>> | null = null;

	constructor(private readonly load: (d1: D1Database) => Promise<Array<T>>) {}

	async get(d1: D1Database): Promise<Array<T>> {
		const row = await d1
			.prepare("SELECT value FROM settings WHERE key = 'catalog_version'")
			.first<{ value: string }>();
		if (!row) {
			return this.load(d1);
		}
		if (this.#rows === null || this.#version !== row.value) {
			// Frozen, so a caller that tried to change a shared record would fail loudly in tests.
			const rows = this.load(d1).then((list) => Object.freeze(list.map((r) => Object.freeze(r))));
			this.#version = row.value;
			this.#rows = rows;
			rows.catch(() => {
				if (this.#rows === rows) {
					this.#rows = null;
				}
			});
		}
		// A fresh array each time: callers may sort or filter their own copy.
		return [...(await this.#rows)];
	}
}

const titlesCache = new CatalogCache(async (d1) => {
	const { results } = await d1
		.prepare(`SELECT ${TITLE_COLUMNS} FROM titles ORDER BY release_order`)
		.all<RawTitle>();
	return results.map(toTitle);
});

/** Every title in release order (shared, read-only records). */
export function loadTitles(d1: D1Database): Promise<Array<CatalogTitleRecord>> {
	return titlesCache.get(d1);
}

export async function loadTitleBySlug(
	d1: D1Database,
	slug: string,
): Promise<CatalogTitleRecord | null> {
	const row = await d1
		.prepare(`SELECT ${TITLE_COLUMNS} FROM titles WHERE slug = ?1`)
		.bind(slug)
		.first<RawTitle>();
	return row ? toTitle(row) : null;
}

const SEASON_SELECT = `SELECT s.id, s.title_id AS titleId, s.number, s.name, s.release_date AS releaseDate,
	COUNT(e.id) AS episodes, COALESCE(SUM(e.runtime_min), 0) AS minutes
	FROM seasons s LEFT JOIN episodes e ON e.season_id = s.id`;

const seasonsCache = new CatalogCache(
	async (d1) =>
		(
			await d1
				.prepare(`${SEASON_SELECT} GROUP BY s.id ORDER BY s.title_id, s.number`)
				.all<CatalogSeasonRecord>()
		).results,
);

/** Every season (or one title's) by title and number, with episode totals (shared, read-only). */
export async function loadSeasons(
	d1: D1Database,
	titleId?: number,
): Promise<Array<CatalogSeasonRecord>> {
	const all = await seasonsCache.get(d1);
	return titleId === undefined ? all : all.filter((s) => s.titleId === titleId);
}

/**
 * Watch logs aggregated for the rules in ./stats.ts: one user's, an audience's (a group or a
 * circle), or everyone's. Optionally restricted to one title's targets.
 */
export async function loadLogs(
	d1: D1Database,
	opts: { userId?: number; titleId?: number; audience?: Audience } = {},
): Promise<Map<number, UserLogs>> {
	// Placeholders are numbered as they're added, so exactly as many values are bound as used.
	const binds: Array<number> = [];
	const userFilter: Array<string> = [];
	if (opts.userId !== undefined) {
		binds.push(opts.userId);
		userFilter.push(`w.user_id = ?${binds.length}`);
	}
	if (opts.audience) {
		const a = audienceSql(opts.audience, binds.length + 1);
		binds.push(...a.binds);
		userFilter.push(`w.user_id IN ${a.sql}`);
	}
	let titleP = "";
	if (opts.titleId !== undefined) {
		binds.push(opts.titleId);
		titleP = `?${binds.length}`;
	}
	const users = userFilter.map((f) => `AND ${f}`).join(" ");
	const titleFilterDirect = titleP
		? `AND ((w.target_type = 'title' AND w.target_id = ${titleP})
				OR (w.target_type = 'season' AND w.target_id IN (SELECT id FROM seasons WHERE title_id = ${titleP})))`
		: "";
	const titleFilterEpisodes = titleP
		? `AND e.season_id IN (SELECT id FROM seasons WHERE title_id = ${titleP})`
		: "";

	const [direct, episodes] = await Promise.all([
		d1
			.prepare(
				`SELECT w.user_id AS userId, w.target_type AS targetType, w.target_id AS targetId, COUNT(*) AS n
				FROM watch_logs w WHERE w.target_type IN ('title', 'season') ${users} ${titleFilterDirect}
				GROUP BY w.user_id, w.target_type, w.target_id`,
			)
			.bind(...binds)
			.all<{ userId: number; targetType: "title" | "season"; targetId: number; n: number }>(),
		d1
			.prepare(
				`SELECT userId, seasonId, COUNT(*) AS episodes, MIN(n) AS minLogs,
					SUM(n * runtime) AS logMinutes, SUM(runtime) AS distinctMinutes
				FROM (
					SELECT w.user_id AS userId, e.season_id AS seasonId, e.id, COALESCE(e.runtime_min, 0) AS runtime,
						COUNT(*) AS n
					FROM watch_logs w JOIN episodes e ON w.target_type = 'episode' AND e.id = w.target_id
					WHERE 1 = 1 ${users} ${titleFilterEpisodes}
					GROUP BY w.user_id, e.id
				)
				GROUP BY userId, seasonId`,
			)
			.bind(...binds)
			.all<EpisodeProgress & { userId: number; seasonId: number }>(),
	]);

	const byUser = new Map<number, UserLogs>();
	const get = (userId: number) => {
		let logs = byUser.get(userId);
		if (!logs) {
			logs = emptyLogs();
			byUser.set(userId, logs);
		}
		return logs;
	};
	for (const r of direct.results) {
		const logs = get(r.userId);
		(r.targetType === "title" ? logs.titles : logs.seasons).set(r.targetId, r.n);
	}
	for (const { userId, seasonId, ...progress } of episodes.results) {
		get(userId).episodes.set(seasonId, progress);
	}
	return byUser;
}

export type MemberRecord = {
	id: number;
	username: string | null;
	displayName: string;
	emoji: string;
	avatarUrl: string | null;
	role: "admin" | "member";
	claimed: boolean;
};

/** The people in an audience: a group's members, someone's circle, or a list of ids. */
export async function loadMembers(
	d1: D1Database,
	audience: Audience,
): Promise<Array<MemberRecord>> {
	const a = audienceSql(audience, 1);
	const { results } = await d1
		.prepare(
			`SELECT id, username, display_name AS displayName, emoji, avatar_url AS avatarUrl, role
			FROM users WHERE id IN ${a.sql} ORDER BY id`,
		)
		.bind(...a.binds)
		.all<Omit<MemberRecord, "claimed">>();
	return results.map((m) => ({ ...m, claimed: m.username !== null }));
}

/** Finds a member by username, or by id for placeholders nobody has claimed yet. */
export function findMember(members: Array<MemberRecord>, key: string): MemberRecord | undefined {
	const k = key.toLowerCase();
	return (
		members.find((m) => m.username === k) ??
		(/^\d+$/.test(k) ? members.find((m) => m.id === Number(k)) : undefined)
	);
}

export function todayUtc(now = Date.now()): string {
	return new Date(now).toISOString().slice(0, 10);
}
