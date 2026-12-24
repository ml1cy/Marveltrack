// Loads everything a year in review needs, for every member at once (the crew is small, and
// twins and "only you" need everyone's history anyway), then hands it to ./rules.ts.

import type {
	CountedItem,
	CrewYearReview,
	Franchise,
	ReviewQuiz,
	TierItem,
	YearReview,
} from "../../shared/api.ts";
import { itemIndex, loadCatalogRecords } from "../opinions/service.ts";
import { QUIZ_WON } from "../social/service.ts";
import type { Audience } from "../groups/scope.ts";
import { audienceSql, groupMemberIds } from "../groups/scope.ts";
import { loadLogs, loadMembers, todayUtc } from "../watch/load.ts";
import type { MemberRecord } from "../watch/load.ts";
import { computeStats, emptyLogs, listUnits, watchedUnitKeys } from "../watch/stats.ts";
import type { Stats } from "../watch/stats.ts";
import {
	findTwin,
	hotTake,
	missing,
	mostRewatched,
	onlyYou,
	placeOf,
	ratingYear,
	superlatives,
	yearOfDay,
	yearOfMs,
	yearRangeMs,
	yearWatches,
} from "./rules.ts";
import type { ReviewLog, ReviewRating, YearWatches } from "./rules.ts";

type YearData = {
	year: number;
	inProgress: boolean;
	years: Array<number>;
	members: Array<MemberRecord>;
	items: Map<string, TierItem>;
	countable: Array<string>;
	logsByUser: Map<number, Array<ReviewLog>>;
	ratings: Array<ReviewRating>;
	watched: Map<number, Set<string>>;
	stats: Map<number, Stats>;
	awards: Array<{ userId: number; key: string; earnedAt: number }>;
	quiz: Map<number, ReviewQuiz>;
	hosted: Map<number, number>;
	attended: Map<number, number>;
	sTier: Map<number, Array<string>>;
};

const counts = (rows: Array<{ userId: number; n: number }>) =>
	new Map(rows.map((r) => [r.userId, r.n]));

/** A year of everyone in an audience (a group, or a group plus one friend). */
async function loadYearData(
	d1: D1Database,
	year: number,
	now: number,
	audience: Audience,
): Promise<YearData> {
	const today = todayUtc(now);
	const { from, to } = yearRangeMs(year);
	const who = (next: number) => audienceSql(audience, next);
	const [members, catalog, logs, reviewLogs, ratings, awards, quiz, hosted, attended, sTier] =
		await Promise.all([
			loadMembers(d1, audience),
			loadCatalogRecords(d1),
			loadLogs(d1, { audience }),
			d1
				.prepare(
					`SELECT * FROM (
						SELECT w.id, w.user_id AS userId, w.target_type AS targetType, w.target_id AS targetId,
							w.watched_on IS NOT NULL AS dated,
							COALESCE(w.watched_on, CASE WHEN w.source NOT IN ('import', 'catch_up')
								THEN strftime('%Y-%m-%d', w.created_at / 1000, 'unixepoch') END) AS day,
							COALESCE(t.runtime_min, (SELECT SUM(runtime_min) FROM episodes WHERE season_id = s.id),
								e.runtime_min, 0) AS minutes,
							COALESCE(t.franchise, st.franchise, et.franchise) AS franchise
						FROM watch_logs w
						LEFT JOIN titles t ON w.target_type = 'title' AND t.id = w.target_id
						LEFT JOIN seasons s ON w.target_type = 'season' AND s.id = w.target_id
						LEFT JOIN titles st ON st.id = s.title_id
						LEFT JOIN episodes e ON w.target_type = 'episode' AND e.id = w.target_id
						LEFT JOIN seasons es ON es.id = e.season_id
						LEFT JOIN titles et ON et.id = es.title_id
					)
					-- Episode logs only matter in their own year; title and season logs decide first watches.
					WHERE (targetType <> 'episode' OR day IS NOT NULL) AND userId IN ${who(1).sql}`,
				)
				.bind(...who(1).binds)
				.all<Omit<ReviewLog, "dated"> & { dated: number; franchise: Franchise | null }>(),
			d1
				.prepare(
					`SELECT user_id AS userId, target_type || ':' || target_id AS key, stars,
						review IS NOT NULL AS reviewed, updated_at AS updatedAt FROM ratings
					WHERE user_id IN ${who(1).sql}`,
				)
				.bind(...who(1).binds)
				.all<Omit<ReviewRating, "reviewed"> & { reviewed: number }>(),
			d1
				.prepare(
					`SELECT ub.user_id AS userId, b.key, ub.earned_at AS earnedAt FROM user_badges ub
					JOIN badges b ON b.id = ub.badge_id
					WHERE ub.earned_at >= ?1 AND ub.earned_at < ?2 AND ub.user_id IN ${who(3).sql}
					ORDER BY ub.earned_at, b.id`,
				)
				.bind(from, to, ...who(3).binds)
				.all<{ userId: number; key: string; earnedAt: number }>(),
			d1
				.prepare(
					`SELECT p.user_id AS userId, COUNT(*) AS games, SUM(CASE WHEN ${QUIZ_WON} THEN 1 ELSE 0 END) AS wins,
						SUM(p.score) AS points, MAX(p.score) AS best, SUM(p.correct) AS correct, SUM(g.rounds) AS asked
					FROM quiz_players p JOIN quiz_games g ON g.id = p.game_id
					WHERE g.status = 'finished' AND g.finished_at >= ?1 AND g.finished_at < ?2
					GROUP BY p.user_id`,
				)
				.bind(from, to)
				.all<ReviewQuiz & { userId: number }>(),
			d1
				.prepare(
					`SELECT host_id AS userId, COUNT(*) AS n FROM parties
					WHERE status = 'completed' AND completed_at >= ?1 AND completed_at < ?2 GROUP BY host_id`,
				)
				.bind(from, to)
				.all<{ userId: number; n: number }>(),
			d1
				.prepare(
					`SELECT r.user_id AS userId, COUNT(*) AS n FROM party_rsvps r JOIN parties p ON p.id = r.party_id
					WHERE r.status = 'attended' AND p.completed_at >= ?1 AND p.completed_at < ?2
					GROUP BY r.user_id`,
				)
				.bind(from, to)
				.all<{ userId: number; n: number }>(),
			d1
				.prepare(
					`SELECT user_id AS userId, target_type || ':' || target_id AS key FROM tier_entries
					WHERE tier = 'S' AND user_id IN ${who(1).sql} ORDER BY user_id, position`,
				)
				.bind(...who(1).binds)
				.all<{ userId: number; key: string }>(),
		]);

	const reviewRows: Array<ReviewLog> = reviewLogs.results.map((l) => ({
		...l,
		dated: l.dated === 1,
		franchise: l.franchise ?? "Other",
	}));
	const ratingRows: Array<ReviewRating> = ratings.results.map((r) => ({
		...r,
		reviewed: r.reviewed === 1,
	}));

	const units = listUnits(catalog.titles, catalog.seasons, today);
	const titleMap = new Map(catalog.titles.map((t) => [t.id, t]));
	const seasonMap = new Map(catalog.seasons.map((s) => [s.id, s]));
	const watched = new Map<number, Set<string>>();
	const stats = new Map<number, Stats>();
	for (const m of members) {
		const own = logs.get(m.id) ?? emptyLogs();
		watched.set(m.id, watchedUnitKeys(units, seasonMap, own));
		stats.set(m.id, computeStats(units, titleMap, seasonMap, own));
	}
	// Catalog (release) order, released and tracked only.
	const items = itemIndex(catalog);
	const countable = units
		.filter((u) => u.countable)
		.map((u) => `${u.type}:${u.id}`)
		.sort((a, b) => (items.get(a)?.releaseOrder ?? 0) - (items.get(b)?.releaseOrder ?? 0));

	const currentYear = Number(today.slice(0, 4));
	const years = new Set<number>([currentYear]);
	for (const l of reviewRows) {
		const y = yearOfDay(l.day);
		if (y !== null && y <= currentYear) {
			years.add(y);
		}
	}
	for (const r of ratingRows) {
		years.add(yearOfMs(r.updatedAt));
	}

	return {
		year,
		inProgress: year >= currentYear,
		years: [...years].sort((a, b) => b - a),
		members,
		items,
		countable,
		logsByUser: Map.groupBy(reviewRows, (l) => l.userId),
		ratings: ratingRows,
		watched,
		stats,
		awards: awards.results,
		quiz: new Map(quiz.results.map(({ userId, ...q }) => [userId, q])),
		hosted: counts(hosted.results),
		attended: counts(attended.results),
		sTier: new Map(
			[...Map.groupBy(sTier.results, (r) => r.userId)].map(([id, rows]) => [
				id,
				rows.map((r) => r.key),
			]),
		),
	};
}

const counted = (items: Map<string, TierItem>, key: string, count: number): Array<CountedItem> => {
	const item = items.get(key);
	return item ? [{ ...item, count }] : [];
};

const EMPTY_STATS: Stats = { watched: 0, total: 0, percent: 0, minutes: 0, firstWatchMinutes: 0 };

/** One member's year, compared with the viewer's active group (plus the member, if a friend). */
export async function loadYearReview(
	d1: D1Database,
	member: MemberRecord,
	year: number,
	groupId: number | null,
	now = Date.now(),
): Promise<YearReview> {
	const others = groupId === null ? [] : await groupMemberIds(d1, groupId);
	const data = await loadYearData(d1, year, now, { ids: [...new Set([...others, member.id])] });
	const { items } = data;
	const w = yearWatches(data.logsByUser.get(member.id) ?? [], year);
	const own = data.ratings.filter((r) => r.userId === member.id);
	const rating = ratingYear(own, year);
	const rewatched = mostRewatched(w.counts);
	const take = hotTake(member.id, data.ratings);
	const totals = data.stats.get(member.id) ?? EMPTY_STATS;
	return {
		year,
		inProgress: data.inProgress,
		member,
		members: data.members,
		years: data.years,
		logged: w.logged,
		firstTimes: w.firstTimes,
		rewatches: w.rewatches,
		episodes: w.episodes,
		minutes: w.minutes,
		dated: w.dated,
		busiestMonth: w.busiestMonth,
		franchises: w.franchises,
		mostRewatched: rewatched ? (counted(items, rewatched.key, rewatched.count)[0] ?? null) : null,
		ratings: {
			count: rating.count,
			reviews: rating.reviews,
			average: rating.average,
			top: rating.top.flatMap((r) => counted(items, r.key, r.stars)),
			lowest: rating.lowest
				? (counted(items, rating.lowest.key, rating.lowest.stars)[0] ?? null)
				: null,
		},
		badges: data.awards.flatMap((a) =>
			a.userId === member.id ? [{ key: a.key, earnedAt: a.earnedAt }] : [],
		),
		quiz: data.quiz.get(member.id) ?? null,
		parties: {
			hosted: data.hosted.get(member.id) ?? 0,
			attended: data.attended.get(member.id) ?? 0,
		},
		totals,
		place: placeOf(
			data.members.map((m) => data.stats.get(m.id)?.watched ?? 0),
			totals.watched,
		),
		sTier: (data.sTier.get(member.id) ?? []).slice(0, 6).flatMap((k) => {
			const item = items.get(k);
			return item ? [item] : [];
		}),
		twin: findTwin(member.id, data.watched, data.ratings),
		onlyYou: onlyYou(member.id, data.watched, data.countable)
			.slice(0, 6)
			.flatMap((k) => counted(items, k, 1)),
		missing: missing(member.id, data.watched, data.countable)
			.slice(0, 6)
			.flatMap((m) => counted(items, m.key, m.count)),
		hotTake: take
			? (counted(items, take.key, take.stars).map((i) => ({
					...i,
					crew: take.crew,
					raters: take.raters,
				}))[0] ?? null)
			: null,
	};
}

/** A group's year. */
export async function loadCrewReview(
	d1: D1Database,
	year: number,
	groupId: number,
	now = Date.now(),
): Promise<CrewYearReview> {
	const data = await loadYearData(d1, year, now, { group: groupId });
	const perMember = new Map<number, YearWatches>(
		data.members.map((m) => [m.id, yearWatches(data.logsByUser.get(m.id) ?? [], year)]),
	);
	const yearRatings = data.ratings.filter((r) => yearOfMs(r.updatedAt) === year);

	// Logged by the most members this year.
	const viewers = new Map<string, number>();
	for (const w of perMember.values()) {
		for (const key of w.counts.keys()) {
			viewers.set(key, (viewers.get(key) ?? 0) + 1);
		}
	}
	const mostWatched = [...viewers]
		.filter(([, n]) => n >= 2)
		.sort(
			(a, b) =>
				b[1] - a[1] ||
				(data.items.get(a[0])?.releaseOrder ?? 0) - (data.items.get(b[0])?.releaseOrder ?? 0),
		)
		.slice(0, 5)
		.flatMap(([key, n]) => counted(data.items, key, n));

	const facts = data.members.map((m) => {
		const w = perMember.get(m.id);
		const rating = ratingYear(
			yearRatings.filter((r) => r.userId === m.id),
			year,
		);
		return {
			userId: m.id,
			logged: w?.logged ?? 0,
			minutes: w?.minutes ?? 0,
			rewatches: w?.rewatches ?? 0,
			percent: data.stats.get(m.id)?.percent ?? 0,
			ratings: rating.count,
			ratingAverage: rating.average,
			reviews: rating.reviews,
			badges: data.awards.filter((a) => a.userId === m.id).length,
			quizWins: data.quiz.get(m.id)?.wins ?? 0,
			hosted: data.hosted.get(m.id) ?? 0,
		};
	});

	const games = await d1
		.prepare(
			"SELECT COUNT(*) AS n FROM quiz_games WHERE status = 'finished' AND finished_at >= ?1 AND finished_at < ?2",
		)
		.bind(yearRangeMs(year).from, yearRangeMs(year).to)
		.first<{ n: number }>();

	return {
		year,
		inProgress: data.inProgress,
		members: data.members,
		years: data.years,
		logged: facts.reduce((n, f) => n + f.logged, 0),
		minutes: facts.reduce((n, f) => n + f.minutes, 0),
		ratings: yearRatings.length,
		reviews: yearRatings.filter((r) => r.reviewed).length,
		quizGames: games?.n ?? 0,
		parties: [...data.hosted.values()].reduce((a, b) => a + b, 0),
		badges: data.awards.length,
		mostWatched,
		superlatives: superlatives(facts),
		people: facts
			.map((f) => ({ userId: f.userId, logged: f.logged, minutes: f.minutes, percent: f.percent }))
			.sort((a, b) => b.logged - a.logged || b.minutes - a.minutes || a.userId - b.userId),
	};
}
