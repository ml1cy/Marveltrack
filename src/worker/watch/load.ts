// D1 loaders that feed the pure rules in ./stats.ts.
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

export async function loadTitles(d1: D1Database): Promise<Array<CatalogTitleRecord>> {
	const { results } = await d1
		.prepare(`SELECT ${TITLE_COLUMNS} FROM titles ORDER BY release_order`)
		.all<RawTitle>();
	return results.map(toTitle);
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

export async function loadSeasons(
	d1: D1Database,
	titleId?: number,
): Promise<Array<CatalogSeasonRecord>> {
	const stmt =
		titleId === undefined
			? d1.prepare(`${SEASON_SELECT} GROUP BY s.id ORDER BY s.title_id, s.number`)
			: d1
					.prepare(`${SEASON_SELECT} WHERE s.title_id = ?1 GROUP BY s.id ORDER BY s.number`)
					.bind(titleId);
	return (await stmt.all<CatalogSeasonRecord>()).results;
}

/**
 * Everyone's (or one user's) watch logs, aggregated for the rules in ./stats.ts.
 * Optionally restricted to one title's targets.
 */
export async function loadLogs(
	d1: D1Database,
	opts: { userId?: number; titleId?: number } = {},
): Promise<Map<number, UserLogs>> {
	const userFilter = opts.userId === undefined ? "" : "AND w.user_id = ?1";
	const titleFilterDirect =
		opts.titleId === undefined
			? ""
			: `AND ((w.target_type = 'title' AND w.target_id = ?2)
				OR (w.target_type = 'season' AND w.target_id IN (SELECT id FROM seasons WHERE title_id = ?2)))`;
	const titleFilterEpisodes =
		opts.titleId === undefined
			? ""
			: "AND e.season_id IN (SELECT id FROM seasons WHERE title_id = ?2)";
	// Bind exactly as many values as the highest placeholder used (?1 user, ?2 title).
	const binds =
		opts.titleId !== undefined
			? [opts.userId ?? null, opts.titleId]
			: opts.userId !== undefined
				? [opts.userId]
				: [];

	const [direct, episodes] = await Promise.all([
		d1
			.prepare(
				`SELECT w.user_id AS userId, w.target_type AS targetType, w.target_id AS targetId, COUNT(*) AS n
				FROM watch_logs w WHERE w.target_type IN ('title', 'season') ${userFilter} ${titleFilterDirect}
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
					WHERE 1 = 1 ${userFilter} ${titleFilterEpisodes}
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

export async function loadMembers(d1: D1Database): Promise<Array<MemberRecord>> {
	const { results } = await d1
		.prepare(
			`SELECT id, username, display_name AS displayName, emoji, avatar_url AS avatarUrl, role
			FROM users ORDER BY id`,
		)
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
