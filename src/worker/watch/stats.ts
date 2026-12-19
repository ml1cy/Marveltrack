// Pure watch-logic rules (rollup, watch counts, % complete, hours). No I/O, so they're easy to test.
// The loaders in ./load.ts turn D1 rows into these shapes.

import type { Franchise, Kind, Stats } from "../../shared/api.ts";

export type { Franchise, Kind, Stats };

export type StatTitle = {
	id: number;
	kind: Kind;
	franchise: Franchise;
	status: "released" | "upcoming";
	tracked: boolean;
	runtimeMin: number | null;
};

export type StatSeason = {
	id: number;
	titleId: number;
	releaseDate: string | null;
	// Episode rows in the catalog (not TMDB's advertised count). 0 when the episode list is unknown.
	episodes: number;
	// Sum of the episodes' runtimes.
	minutes: number;
};

/** One user's episode logs within one season, aggregated per episode by SQL. */
export type EpisodeProgress = {
	// Distinct episodes with at least one log.
	episodes: number;
	// Fewest logs on any of those episodes (only meaningful when every episode is logged).
	minLogs: number;
	// Sum of runtimes over every episode log (rewatches count).
	logMinutes: number;
	// Sum of runtimes over the distinct logged episodes.
	distinctMinutes: number;
};

export type UserLogs = {
	titles: Map<number, number>; // title id -> title-level log count
	seasons: Map<number, number>; // season id -> season-level log count
	episodes: Map<number, EpisodeProgress>; // season id -> episode progress
};

export const emptyLogs = (): UserLogs => ({
	titles: new Map(),
	seasons: new Map(),
	episodes: new Map(),
});

export type Unit = {
	type: "title" | "season";
	id: number;
	titleId: number;
	franchise: Franchise;
	// Counts toward % complete: released and tracked.
	countable: boolean;
};

export function isSeasonReleased(
	season: Pick<StatSeason, "releaseDate">,
	title: Pick<StatTitle, "status">,
	today: string,
): boolean {
	if (title.status === "upcoming") {
		return false;
	}
	return season.releaseDate === null || season.releaseDate <= today;
}

/**
 * How many times a user has watched a season: every season-level log, plus one per complete
 * pass through the episodes (the fewest logs on any episode), when every episode is logged.
 */
export function seasonWatchCount(season: StatSeason, logs: UserLogs): number {
	const direct = logs.seasons.get(season.id) ?? 0;
	const progress = logs.episodes.get(season.id);
	const viaEpisodes =
		season.episodes > 0 && progress && progress.episodes >= season.episodes ? progress.minLogs : 0;
	return direct + viaEpisodes;
}

/** Distinct episodes a user has seen in a season; a season-level log covers all of them. */
export function seasonEpisodesSeen(season: StatSeason, logs: UserLogs): number {
	if ((logs.seasons.get(season.id) ?? 0) > 0) {
		return season.episodes;
	}
	return Math.min(logs.episodes.get(season.id)?.episodes ?? 0, season.episodes);
}

export function titleWatchCount(titleId: number, logs: UserLogs): number {
	return logs.titles.get(titleId) ?? 0;
}

/** Watchable units: movies, One-Shots and specials are titles; shows contribute their seasons. */
export function listUnits(
	titles: Array<StatTitle>,
	seasons: Array<StatSeason>,
	today: string,
): Array<Unit> {
	const byTitle = new Map(titles.map((t) => [t.id, t]));
	const units: Array<Unit> = [];
	for (const t of titles) {
		if (t.kind !== "show") {
			units.push({
				type: "title",
				id: t.id,
				titleId: t.id,
				franchise: t.franchise,
				countable: t.tracked && t.status === "released",
			});
		}
	}
	for (const s of seasons) {
		const t = byTitle.get(s.titleId);
		if (t?.kind === "show") {
			units.push({
				type: "season",
				id: s.id,
				titleId: t.id,
				franchise: t.franchise,
				countable: t.tracked && isSeasonReleased(s, t, today),
			});
		}
	}
	return units;
}

export function computeStats(
	units: Array<Unit>,
	titles: Map<number, StatTitle>,
	seasons: Map<number, StatSeason>,
	logs: UserLogs,
	franchise?: Franchise,
): Stats {
	let watched = 0;
	let total = 0;
	let minutes = 0;
	let firstWatchMinutes = 0;

	for (const u of units) {
		if (franchise && u.franchise !== franchise) {
			continue;
		}
		let count: number;
		if (u.type === "title") {
			count = titleWatchCount(u.id, logs);
			const runtime = titles.get(u.id)?.runtimeMin ?? 0;
			minutes += count * runtime;
			firstWatchMinutes += count > 0 ? runtime : 0;
		} else {
			const season = seasons.get(u.id);
			if (!season) {
				continue;
			}
			count = seasonWatchCount(season, logs);
			const direct = logs.seasons.get(season.id) ?? 0;
			const progress = logs.episodes.get(season.id);
			minutes += direct * season.minutes + (progress?.logMinutes ?? 0);
			firstWatchMinutes += direct > 0 ? season.minutes : (progress?.distinctMinutes ?? 0);
		}
		if (u.countable) {
			total += 1;
			if (count > 0) {
				watched += 1;
			}
		}
	}

	return {
		watched,
		total,
		percent: total === 0 ? 0 : Math.round((watched / total) * 1000) / 10,
		minutes,
		firstWatchMinutes,
	};
}

/** Keys ("title:1", "season:7") of the units a user has watched. */
export function watchedUnitKeys(
	units: Array<Unit>,
	seasons: Map<number, StatSeason>,
	logs: UserLogs,
): Set<string> {
	const keys = new Set<string>();
	for (const u of units) {
		const season = u.type === "season" ? seasons.get(u.id) : undefined;
		const count =
			u.type === "title"
				? titleWatchCount(u.id, logs)
				: season
					? seasonWatchCount(season, logs)
					: 0;
		if (count > 0) {
			keys.add(`${u.type}:${u.id}`);
		}
	}
	return keys;
}
