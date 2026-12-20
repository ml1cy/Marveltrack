// Refreshes linked titles from TMDB: dates, runtimes, posters, overviews, seasons and episodes,
// and US watch providers. Each title costs at most 1 + ceil(seasons / 20) TMDB requests and is
// written in one D1 batch, so a half-done sync never leaves mixed data.

import type { Providers } from "../../shared/api.ts";
import { todayUtc } from "../watch/load.ts";
import { MAX_APPEND, TmdbError } from "../import/tmdb.ts";
import type { Tmdb } from "../import/tmdb.ts";
import {
	REGION,
	chunk,
	mergeTitle,
	parseMovie,
	parseSeasons,
	parseTv,
	readStoredProviders,
} from "./rules.ts";
import type { CastCredit, FetchedEpisode, FetchedSeason } from "./rules.ts";

// Titles per admin request and per cron run. Workers Free allows 50 subrequests per invocation.
export const SYNC_BATCH = 4;
export const CRON_SYNC_BATCH = 6;
// A title is refreshed again once its last sync is this old.
export const SYNC_EVERY_MS = 20 * 3_600_000;

type TitleRow = {
	id: number;
	tmdbId: number;
	tmdbType: "movie" | "tv";
	status: "released" | "upcoming";
	releaseDate: string | null;
	runtimeMin: number | null;
	posterPath: string | null;
	overview: string | null;
};

const TITLE_COLUMNS = `id, tmdb_id AS tmdbId, tmdb_type AS tmdbType, status, release_date AS releaseDate,
	runtime_min AS runtimeMin, poster_path AS posterPath, overview`;

/** Logs a `released` activity row for each title that just came out. */
function releasedActivity(d1: D1Database, titleId: number, now: number) {
	return d1
		.prepare(
			"INSERT INTO activity (user_id, type, target_type, target_id, payload, created_at) VALUES (NULL, 'released', 'title', ?1, '{}', ?2)",
		)
		.bind(titleId, now);
}

/** Flips upcoming titles whose release date has arrived; works for unlinked titles too. */
export async function flipReleased(d1: D1Database, now = Date.now()): Promise<number> {
	const { results } = await d1
		.prepare(
			`UPDATE titles SET status = 'released'
			WHERE status = 'upcoming' AND release_date IS NOT NULL AND release_date <= ?1 RETURNING id`,
		)
		.bind(todayUtc(now))
		.all<{ id: number }>();
	if (results.length > 0) {
		await d1.batch(results.map((r) => releasedActivity(d1, r.id, now)));
	}
	return results.length;
}

function seasonUpsert(d1: D1Database, titleId: number, s: FetchedSeason) {
	// New seasons are listed by number; existing ones keep their list order and chrono order.
	return d1
		.prepare(
			`INSERT INTO seasons (title_id, number, name, release_date, episode_count, list_order)
			VALUES (?1, ?2, ?3, ?4, ?5, ?2)
			ON CONFLICT (title_id, number) DO UPDATE SET
				name = COALESCE(excluded.name, seasons.name),
				release_date = COALESCE(excluded.release_date, seasons.release_date),
				episode_count = COALESCE(excluded.episode_count, seasons.episode_count)`,
		)
		.bind(titleId, s.number, s.name, s.releaseDate, s.episodeCount);
}

function episodeUpsert(d1: D1Database, titleId: number, season: number, e: FetchedEpisode) {
	return d1
		.prepare(
			`INSERT INTO episodes (season_id, number, name, air_date, runtime_min)
			VALUES ((SELECT id FROM seasons WHERE title_id = ?1 AND number = ?2), ?3, ?4, ?5, ?6)
			ON CONFLICT (season_id, number) DO UPDATE SET
				name = COALESCE(excluded.name, episodes.name),
				air_date = COALESCE(excluded.air_date, episodes.air_date),
				runtime_min = COALESCE(excluded.runtime_min, episodes.runtime_min)`,
		)
		.bind(titleId, season, e.number, e.name, e.airDate, e.runtimeMin);
}

function providerUpsert(d1: D1Database, titleId: number, providers: Providers, now: number) {
	return d1
		.prepare(
			`INSERT INTO provider_cache (title_id, region, providers, fetched_at) VALUES (?1, ?2, ?3, ?4)
			ON CONFLICT (title_id, region) DO UPDATE SET providers = excluded.providers, fetched_at = excluded.fetched_at`,
		)
		.bind(titleId, REGION, JSON.stringify(providers), now);
}

/**
 * Syncs one title. Seasons and episodes are added or updated, never deleted (they may carry
 * watches). Returns whether the title just went from upcoming to released.
 */
export async function syncTitle(
	d1: D1Database,
	tmdb: Tmdb,
	t: TitleRow,
	now = Date.now(),
): Promise<{ released: boolean }> {
	const today = todayUtc(now);
	const statements: Array<D1PreparedStatement> = [];
	let fetched;
	let providers: Providers | null;
	let cast: Array<CastCredit> | null;

	if (t.tmdbType === "movie") {
		({ fields: fetched, providers, cast } = parseMovie(await tmdb.movieWithProviders(t.tmdbId)));
	} else {
		const tv = parseTv(await tmdb.tvWithProviders(t.tmdbId));
		fetched = tv.fields;
		providers = tv.providers;
		cast = tv.cast;
		const numbers = tv.seasons.map((s) => s.number);
		const episodes = new Map<number, Array<FetchedEpisode>>();
		for (const part of chunk(numbers, MAX_APPEND)) {
			const raw = await tmdb.tvSeasons(t.tmdbId, part);
			for (const [n, list] of parseSeasons(raw, part, tv.fallbackRuntime)) {
				episodes.set(n, list);
			}
		}
		for (const s of tv.seasons) {
			const list = episodes.get(s.number) ?? [];
			statements.push(
				seasonUpsert(d1, t.id, { ...s, episodeCount: s.episodeCount ?? (list.length || null) }),
			);
			for (const e of list) {
				statements.push(episodeUpsert(d1, t.id, s.number, e));
			}
		}
	}

	// Once someone has logged a title it stays released, even if TMDB moves its date.
	const logged =
		t.status === "released" &&
		(await d1
			.prepare(
				`SELECT 1 FROM watch_logs WHERE (target_type = 'title' AND target_id = ?1)
				OR (target_type = 'season' AND target_id IN (SELECT id FROM seasons WHERE title_id = ?1))
				OR (target_type = 'episode' AND target_id IN
					(SELECT e.id FROM episodes e JOIN seasons s ON s.id = e.season_id WHERE s.title_id = ?1))
				LIMIT 1`,
			)
			.bind(t.id)
			.first()) !== null;
	const merged = mergeTitle(t, fetched, today);
	const next = logged ? { ...merged, status: "released" as const } : merged;
	const released = t.status === "upcoming" && next.status === "released";
	statements.unshift(
		d1
			.prepare(
				`UPDATE titles SET release_date = ?2, runtime_min = ?3, poster_path = ?4, overview = ?5,
					status = ?6, synced_at = ?7, sync_error = NULL, "cast" = COALESCE(?8, "cast") WHERE id = ?1`,
			)
			.bind(
				t.id,
				next.releaseDate,
				next.runtimeMin,
				next.posterPath,
				next.overview,
				next.status,
				now,
				// An empty credit list keeps what's stored, like every other field.
				cast && cast.length > 0 ? JSON.stringify(cast) : null,
			),
	);
	if (providers) {
		statements.push(providerUpsert(d1, t.id, providers, now));
	}
	if (released) {
		statements.push(releasedActivity(d1, t.id, now));
	}
	await d1.batch(statements);
	return { released };
}

/** Loads one linked title for syncing. */
export async function loadSyncTitle(d1: D1Database, id: number): Promise<TitleRow | null> {
	return d1
		.prepare(`SELECT ${TITLE_COLUMNS} FROM titles WHERE id = ?1 AND tmdb_id IS NOT NULL`)
		.bind(id)
		.first<TitleRow>();
}

/** Records a failed sync so the title isn't retried until it's due again. No PII in the note. */
async function markFailed(d1: D1Database, id: number, error: unknown, now: number) {
	const note =
		error instanceof TmdbError
			? error.status === 404
				? "TMDB has no entry with this id"
				: error.status === 0
					? "Couldn't reach TMDB"
					: `TMDB error ${error.status}`
			: "Couldn't read TMDB's response";
	await d1
		.prepare("UPDATE titles SET synced_at = ?2, sync_error = ?3 WHERE id = ?1")
		.bind(id, now, note)
		.run();
}

/**
 * Syncs up to `limit` titles that are due (never synced first, then the stalest). Stops early if
 * TMDB rate-limits us. `remaining` counts titles still due afterwards.
 */
export async function syncDue(
	d1: D1Database,
	tmdb: Tmdb,
	opts: { limit: number; now?: number },
): Promise<{ processed: number; failed: number; remaining: number }> {
	const now = opts.now ?? Date.now();
	const cutoff = now - SYNC_EVERY_MS;
	const { results } = await d1
		.prepare(
			`SELECT ${TITLE_COLUMNS} FROM titles
			WHERE tmdb_id IS NOT NULL AND (synced_at IS NULL OR synced_at < ?1)
			ORDER BY synced_at IS NOT NULL, synced_at, release_order LIMIT ?2`,
		)
		.bind(cutoff, opts.limit)
		.all<TitleRow>();
	let processed = 0;
	let failed = 0;
	for (const t of results) {
		try {
			await syncTitle(d1, tmdb, t, now);
		} catch (error) {
			// Rate limited or unreachable: stop and try again later, without marking anything failed.
			if (error instanceof TmdbError && (error.status === 429 || error.status === 0)) {
				break;
			}
			console.warn("tmdb sync failed", t.id, error instanceof Error ? error.message : "unknown");
			await markFailed(d1, t.id, error, now);
			failed++;
		}
		processed++;
	}
	const due = await d1
		.prepare(
			"SELECT COUNT(*) AS n FROM titles WHERE tmdb_id IS NOT NULL AND (synced_at IS NULL OR synced_at < ?1)",
		)
		.bind(cutoff)
		.first<{ n: number }>();
	return { processed, failed, remaining: due?.n ?? 0 };
}

/** Marks every linked title as due, for "Refresh everything". */
export async function markAllDue(d1: D1Database): Promise<void> {
	await d1.prepare("UPDATE titles SET synced_at = NULL WHERE tmdb_id IS NOT NULL").run();
}

/** The cached US providers for a title, if it has been synced. */
export async function loadProviders(
	d1: D1Database,
	titleId: number,
): Promise<{ providers: Providers | null; fetchedAt: number | null }> {
	const row = await d1
		.prepare(
			"SELECT providers, fetched_at AS fetchedAt FROM provider_cache WHERE title_id = ?1 AND region = ?2",
		)
		.bind(titleId, REGION)
		.first<{ providers: string; fetchedAt: number }>();
	return row
		? { providers: readStoredProviders(row.providers), fetchedAt: row.fetchedAt }
		: { providers: null, fetchedAt: null };
}
