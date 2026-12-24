// Year in review rules. Pure, so they're easy to test; ./service.ts loads the rows.
//
// A watch belongs to a year when its date falls in it. An undated watch someone logged by hand
// belongs to the year it was logged in. Undated imported history belongs to no year. Years are
// UTC calendar years, like the leaderboards.

import type { Franchise, Superlative } from "../../shared/api.ts";

export type ReviewLog = {
	id: number;
	userId: number;
	targetType: "title" | "season" | "episode";
	targetId: number;
	dated: boolean;
	// YYYY-MM-DD: the watch date, or the UTC day it was logged for undated hand-logged watches;
	// null for undated imports.
	day: string | null;
	minutes: number;
	franchise: Franchise;
};

export type ReviewRating = {
	userId: number;
	key: string;
	stars: number; // 1-10
	reviewed: boolean;
	updatedAt: number;
};

export const yearOfDay = (day: string | null): number | null =>
	day ? Number(day.slice(0, 4)) : null;
export const yearOfMs = (ms: number): number => new Date(ms).getUTCFullYear();
export const yearRangeMs = (year: number) => ({
	from: Date.UTC(year, 0, 1),
	to: Date.UTC(year + 1, 0, 1),
});
const keyOf = (l: Pick<ReviewLog, "targetType" | "targetId">) => `${l.targetType}:${l.targetId}`;

// Earlier first: undated history before anything dated, then by day, then by id.
const byWhen = (a: ReviewLog, b: ReviewLog) =>
	(a.day ?? "").localeCompare(b.day ?? "") || a.id - b.id;

export type YearWatches = {
	logged: number;
	firstTimes: number;
	rewatches: number;
	episodes: number;
	minutes: number;
	dated: number;
	busiestMonth: { month: number; count: number } | null;
	franchises: Array<{ franchise: Franchise; count: number }>;
	// Title/season keys logged this year, with how many times.
	counts: Map<string, number>;
};

/** One member's watches in a year. `logs` are all of that member's logs (any year). */
export function yearWatches(logs: Array<ReviewLog>, year: number): YearWatches {
	const units = logs.filter((l) => l.targetType !== "episode").sort(byWhen);
	const seen = new Set<string>();
	const counts = new Map<string, number>();
	const months = new Map<number, number>();
	const franchises = new Map<Franchise, number>();
	let firstTimes = 0;
	let logged = 0;
	let dated = 0;
	let minutes = 0;
	for (const l of units) {
		const key = keyOf(l);
		const first = !seen.has(key);
		seen.add(key);
		if (yearOfDay(l.day) !== year) {
			continue;
		}
		logged += 1;
		firstTimes += first ? 1 : 0;
		dated += l.dated ? 1 : 0;
		minutes += l.minutes;
		counts.set(key, (counts.get(key) ?? 0) + 1);
		const month = Number(l.day?.slice(5, 7));
		months.set(month, (months.get(month) ?? 0) + 1);
		franchises.set(l.franchise, (franchises.get(l.franchise) ?? 0) + 1);
	}
	let episodes = 0;
	for (const l of logs) {
		if (l.targetType === "episode" && yearOfDay(l.day) === year) {
			episodes += 1;
			minutes += l.minutes;
		}
	}
	let busiestMonth: YearWatches["busiestMonth"] = null;
	for (const [month, count] of months) {
		if (!busiestMonth || count > busiestMonth.count) {
			busiestMonth = { month, count };
		}
	}
	return {
		logged,
		firstTimes,
		rewatches: logged - firstTimes,
		episodes,
		minutes,
		dated,
		busiestMonth,
		franchises: [...franchises]
			.map(([franchise, count]) => ({ franchise, count }))
			.sort((a, b) => b.count - a.count || a.franchise.localeCompare(b.franchise)),
		counts,
	};
}

/** The thing logged most this year, if anything was logged twice or more. */
export function mostRewatched(counts: Map<string, number>): { key: string; count: number } | null {
	let best: { key: string; count: number } | null = null;
	for (const [key, count] of counts) {
		if (count >= 2 && (!best || count > best.count)) {
			best = { key, count };
		}
	}
	return best;
}

export type RatingYear = {
	count: number;
	reviews: number;
	average: number | null;
	top: Array<{ key: string; stars: number }>;
	lowest: { key: string; stars: number } | null;
};

/** A member's ratings made or changed in the year: their favourites and their least favourite. */
export function ratingYear(ratings: Array<ReviewRating>, year: number): RatingYear {
	const own = ratings.filter((r) => yearOfMs(r.updatedAt) === year);
	if (own.length === 0) {
		return { count: 0, reviews: 0, average: null, top: [], lowest: null };
	}
	const sorted = [...own].sort((a, b) => b.stars - a.stars || b.updatedAt - a.updatedAt);
	const top = sorted.slice(0, 3);
	const last = sorted.at(-1);
	// Only worth calling out when there's a spread and it isn't already in the favourites.
	const lowest =
		last && own.length > top.length && last.stars < (top[0]?.stars ?? 0)
			? { key: last.key, stars: last.stars }
			: null;
	return {
		count: own.length,
		reviews: own.filter((r) => r.reviewed).length,
		average: Math.round((own.reduce((n, r) => n + r.stars, 0) / own.length) * 10) / 10,
		top: top.map((r) => ({ key: r.key, stars: r.stars })),
		lowest,
	};
}

/**
 * The crew member whose watch history overlaps most with yours (Jaccard similarity), with how
 * closely your ratings agree on things you've both rated (mean difference in stars, 0-4.5).
 */
export function findTwin(
	meId: number,
	watched: Map<number, Set<string>>,
	ratings: Array<ReviewRating>,
): { userId: number; shared: number; similarity: number; agreement: number | null } | null {
	const mine = watched.get(meId) ?? new Set<string>();
	if (mine.size === 0) {
		return null;
	}
	let best: { userId: number; shared: number; similarity: number } | null = null;
	for (const [userId, theirs] of [...watched].sort((a, b) => a[0] - b[0])) {
		if (userId === meId || theirs.size === 0) {
			continue;
		}
		const shared = [...mine].filter((k) => theirs.has(k)).length;
		const similarity = shared / (mine.size + theirs.size - shared);
		if (shared > 0 && (!best || similarity > best.similarity)) {
			best = { userId, shared, similarity: Math.round(similarity * 100) / 100 };
		}
	}
	if (!best) {
		return null;
	}
	const twinId = best.userId;
	const myStars = new Map(
		ratings.flatMap((r) => (r.userId === meId ? [[r.key, r.stars] as const] : [])),
	);
	const diffs = ratings.flatMap((r) => {
		const s = r.userId === twinId ? myStars.get(r.key) : undefined;
		return s === undefined ? [] : [Math.abs(s - r.stars) / 2];
	});
	const agreement =
		diffs.length === 0
			? null
			: Math.round((diffs.reduce((a, b) => a + b, 0) / diffs.length) * 10) / 10;
	return { ...best, agreement };
}

/** Released things you've seen that nobody else has, in catalog order. */
export function onlyYou(
	meId: number,
	watched: Map<number, Set<string>>,
	countable: Array<string>,
): Array<string> {
	const mine = watched.get(meId) ?? new Set<string>();
	return countable.filter(
		(k) => mine.has(k) && ![...watched].some(([id, keys]) => id !== meId && keys.has(k)),
	);
}

/**
 * Released things most of the crew has seen and you haven't, most-seen first. "Most" is at
 * least two people and at least 60% of the others who've watched anything.
 */
export function missing(
	meId: number,
	watched: Map<number, Set<string>>,
	countable: Array<string>,
): Array<{ key: string; count: number }> {
	const mine = watched.get(meId) ?? new Set<string>();
	const others = [...watched].filter(([id, keys]) => id !== meId && keys.size > 0);
	const needed = Math.max(2, Math.ceil(others.length * 0.6));
	return countable
		.flatMap((key, order) => {
			if (mine.has(key)) {
				return [];
			}
			const count = others.filter(([, keys]) => keys.has(key)).length;
			return count >= needed ? [{ key, count, order }] : [];
		})
		.sort((a, b) => b.count - a.count || a.order - b.order)
		.map(({ key, count }) => ({ key, count }));
}

/**
 * Your rating furthest from everyone else's average, when at least two others rated it and
 * you're at least 1.5 stars apart.
 */
export function hotTake(
	meId: number,
	ratings: Array<ReviewRating>,
): { key: string; stars: number; crew: number; raters: number } | null {
	const byKey = Map.groupBy(ratings, (r) => r.key);
	let best: { key: string; stars: number; crew: number; raters: number; gap: number } | null = null;
	for (const [key, rows] of byKey) {
		const mine = rows.find((r) => r.userId === meId);
		const others = rows.filter((r) => r.userId !== meId);
		if (!mine || others.length < 2) {
			continue;
		}
		const crew = others.reduce((n, r) => n + r.stars, 0) / others.length;
		const gap = Math.abs(mine.stars - crew);
		if (gap >= 3 && (!best || gap > best.gap)) {
			best = {
				key,
				stars: mine.stars,
				crew: Math.round(crew * 10) / 10,
				raters: others.length,
				gap,
			};
		}
	}
	if (!best) {
		return null;
	}
	const { gap: _gap, ...take } = best;
	return take;
}

/** 1-based place among everyone's values (ties share a place). */
export function placeOf(values: Array<number>, mine: number): number {
	return 1 + values.filter((v) => v > mine).length;
}

export type CrewFacts = {
	userId: number;
	logged: number;
	minutes: number;
	rewatches: number;
	percent: number;
	ratings: number;
	ratingAverage: number | null;
	reviews: number;
	badges: number;
	quizWins: number;
	hosted: number;
};

const hours = (minutes: number) => `${Math.round(minutes / 60)} h`;
const stars = (tenths: number) => `${Math.round(tenths * 5) / 10} ★ average`;

/** The crew's awards for the year. Skipped when nobody qualifies. */
export function superlatives(rows: Array<CrewFacts>): Array<Superlative> {
	const out: Array<Superlative> = [];
	const award = (
		key: string,
		label: string,
		value: (r: CrewFacts) => number | null,
		format: (v: number) => string,
		opts: { lowest?: boolean; min?: number } = {},
	) => {
		const scored = rows.flatMap((r) => {
			const v = value(r);
			return v === null || v < (opts.min ?? 1) ? [] : [{ userId: r.userId, v }];
		});
		if (scored.length === 0) {
			return;
		}
		const best = opts.lowest
			? Math.min(...scored.map((s) => s.v))
			: Math.max(...scored.map((s) => s.v));
		out.push({
			key,
			label,
			userIds: scored.flatMap((s) => (s.v === best ? [s.userId] : [])),
			value: format(best),
		});
	};
	award(
		"logged",
		"Most logged",
		(r) => r.logged,
		(v) => `${v} logged`,
	);
	award("hours", "Most screen time", (r) => r.minutes, hours, { min: 60 });
	award(
		"complete",
		"Completionist",
		(r) => r.percent,
		(v) => `${v}% of everything`,
		{ min: 0.1 },
	);
	award(
		"rewatch",
		"Rewatcher",
		(r) => r.rewatches,
		(v) => `${v} rewatches`,
	);
	award(
		"quiz",
		"Quiz champ",
		(r) => r.quizWins,
		(v) => `${v} ${v === 1 ? "win" : "wins"}`,
	);
	award(
		"critic",
		"Wordsmith",
		(r) => r.reviews,
		(v) => `${v} ${v === 1 ? "review" : "reviews"}`,
	);
	// Rating extremes need a few ratings to mean anything.
	const rated = (r: CrewFacts) => (r.ratings >= 3 ? r.ratingAverage : null);
	award("tough", "Toughest critic", rated, stars, { lowest: true });
	award("easy", "Easiest to please", rated, stars);
	award(
		"badges",
		"Badge hunter",
		(r) => r.badges,
		(v) => `${v} ${v === 1 ? "badge" : "badges"}`,
	);
	award(
		"host",
		"Party host",
		(r) => r.hosted,
		(v) => `${v} ${v === 1 ? "party" : "parties"}`,
	);
	// The two rating awards can land on the same person when only one member rates enough.
	const tough = out.find((s) => s.key === "tough");
	const easy = out.find((s) => s.key === "easy");
	if (tough && easy && tough.value === easy.value) {
		return out.filter((s) => s.key !== "easy");
	}
	return out;
}
