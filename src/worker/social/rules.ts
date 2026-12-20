// Pure rules for badges, streaks and leaderboards (unit-tested in test/social.test.ts).

export const PARTY_ANIMAL_PARTIES = 5;
export const CRITIC_REVIEWS = 25;
export const QUIZ_MASTER_WINS = 10;
export const STREAK_BADGES: ReadonlyArray<[key: string, weeks: number]> = [
	["streak_4", 4],
	["streak_12", 12],
	["streak_52", 52],
];
export const MIN_RATINGS = 2;

/** Rows of the original list that make up each collection badge (show rows = first season). */
export const COLLECTIONS: Record<string, ReadonlyArray<number>> = {
	// The 23 Infinity Saga films.
	infinity_saga: [
		14, 15, 17, 18, 21, 23, 26, 28, 31, 34, 36, 37, 40, 44, 48, 49, 51, 53, 55, 57, 60, 61, 63,
	],
	fox_xmen: [2, 6, 11, 16, 19, 29, 33, 39, 41, 46, 56, 62, 64],
	defenders: [35, 38, 43, 47, 50, 52],
	spider_verse: [59, 86],
	venom_trilogy: [58, 71, 92],
	blade_runner: [1, 3, 8],
};

// ---------- Streaks ----------

/** Monday-based week number for a YYYY-MM-DD date (1970-01-01 was a Thursday). */
export function weekNumber(date: string): number {
	const day = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
	return Math.floor((day + 3) / 7);
}

/**
 * Weeks in a row with at least one dated watch: the longest run ever, and the current one
 * (still alive if the last watch was this week or last week).
 */
export function streaks(
	dates: Iterable<string>,
	today: string,
): { longest: number; current: number } {
	const weeks = [...new Set([...dates].map(weekNumber))].sort((a, b) => a - b);
	let longest = 0;
	let run = 0;
	let previous = Number.NaN;
	for (const w of weeks) {
		run = w === previous + 1 ? run + 1 : 1;
		longest = Math.max(longest, run);
		previous = w;
	}
	const thisWeek = weekNumber(today);
	const current = weeks.length > 0 && previous >= thisWeek - 1 ? run : 0;
	return { longest, current };
}

// ---------- Badges ----------

export type BadgeFacts = {
	// Unit keys ("title:1", "season:7") the member has watched.
	watched: Set<string>;
	// Original-list row → the unit it stands for. Rows missing from the catalog are absent.
	rowUnits: Map<number, string>;
	// Released One-Shots in the catalog.
	oneShots: Array<string>;
	// Released, tracked units watched / total (% complete).
	progress: { watched: number; total: number };
	dayOne: boolean;
	partiesAttended: number;
	reviews: number;
	longestStreak: number;
	quizWins: number;
	// Every answer right in a finished game of 5+ questions.
	quizPerfect: boolean;
};

const allWatched = (keys: Array<string>, watched: Set<string>) =>
	keys.length > 0 && keys.every((k) => watched.has(k));

/** Keys of every badge these facts earn. */
export function earnedBadges(f: BadgeFacts): Set<string> {
	const earned = new Set<string>();
	for (const [key, rows] of Object.entries(COLLECTIONS)) {
		const units = rows.flatMap((r) => f.rowUnits.get(r) ?? []);
		if (allWatched(units, f.watched)) {
			earned.add(key);
		}
	}
	if (allWatched(f.oneShots, f.watched)) {
		earned.add("one_shot_collector");
	}
	if (f.progress.total > 0 && f.progress.watched * 2 >= f.progress.total) {
		earned.add("perfectly_balanced");
	}
	if (f.progress.total > 0 && f.progress.watched >= f.progress.total) {
		earned.add("whatever_it_takes");
	}
	if (f.dayOne) {
		earned.add("day_one");
	}
	if (f.partiesAttended >= PARTY_ANIMAL_PARTIES) {
		earned.add("party_animal");
	}
	if (f.reviews >= CRITIC_REVIEWS) {
		earned.add("critic");
	}
	for (const [key, weeks] of STREAK_BADGES) {
		if (f.longestStreak >= weeks) {
			earned.add(key);
		}
	}
	if (f.quizWins >= 1) {
		earned.add("quiz_win");
	}
	if (f.quizWins >= QUIZ_MASTER_WINS) {
		earned.add("quiz_master");
	}
	if (f.quizPerfect) {
		earned.add("quiz_perfect");
	}
	return earned;
}

// ---------- Leaderboards ----------

export type Period = "all" | "year" | "month";

/** [start, end) in UTC ms for a period, by the UTC calendar. Null for all time. */
export function periodMs(period: Period, today: string): { from: number; to: number } | null {
	const y = Number(today.slice(0, 4));
	const m = Number(today.slice(5, 7));
	if (period === "year") {
		return { from: Date.UTC(y, 0, 1), to: Date.UTC(y + 1, 0, 1) };
	}
	if (period === "month") {
		return { from: Date.UTC(y, m - 1, 1), to: Date.UTC(y, m, 1) };
	}
	return null;
}

/** Inclusive date range for a period, by the UTC calendar. Null for all time. */
export function periodRange(period: Period, today: string): { from: string; to: string } | null {
	if (period === "year") {
		return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
	}
	if (period === "month") {
		return { from: `${today.slice(0, 7)}-01`, to: `${today.slice(0, 7)}-31` };
	}
	return null;
}

export type RatedTarget = { key: string; average: number; spread: number; count: number };

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Group ratings per target (stars on the 1–10 half-step scale), keeping targets with at least
 * `min` ratings. Average and spread (population std dev) are in stars (0.5–5).
 */
export function rankRatings(
	ratings: Array<{ key: string; stars: number }>,
	min = MIN_RATINGS,
	limit = 10,
): { highest: Array<RatedTarget>; lowest: Array<RatedTarget>; divisive: Array<RatedTarget> } {
	const groups = Map.groupBy(ratings, (r) => r.key);
	const rated: Array<RatedTarget> = [];
	for (const [key, rows] of groups) {
		if (rows.length < min) {
			continue;
		}
		const values = rows.map((r) => r.stars / 2);
		const mean = values.reduce((a, b) => a + b, 0) / values.length;
		const variance = values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length;
		rated.push({
			key,
			average: round2(mean),
			spread: round2(Math.sqrt(variance)),
			count: rows.length,
		});
	}
	const highest = [...rated].sort((a, b) => b.average - a.average || b.count - a.count);
	const lowest = [...rated].sort((a, b) => a.average - b.average || b.count - a.count);
	const divisive = rated
		.filter((r) => r.spread > 0)
		.sort((a, b) => b.spread - a.spread || b.count - a.count);
	return {
		highest: highest.slice(0, limit),
		lowest: lowest.slice(0, limit),
		divisive: divisive.slice(0, limit),
	};
}
