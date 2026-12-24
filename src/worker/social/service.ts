// Badges, leaderboards and the activity feed: loaders and the badge awarder.
import { z } from "zod";
import type {
	ActivityType,
	ActivityEvent,
	BadgeRow,
	EarnedBadge,
	Franchise,
	HoursRow,
	Leaderboards,
	Member,
	Period,
	QuizRow,
	RatedItem,
	Streak,
	TierItem,
	WatchedRow,
} from "../../shared/api.ts";
import { isActivityType } from "../../shared/api.ts";
import { BADGES } from "../../shared/badges.ts";
import { itemIndex, loadCatalogRecords, targetKey } from "../opinions/service.ts";
import type { Catalog } from "../opinions/service.ts";
import { groupIdsSql } from "../groups/scope.ts";
import { loadLogs, loadMembers, todayUtc } from "../watch/load.ts";
import { computeStats, emptyLogs, listUnits, watchedUnitKeys } from "../watch/stats.ts";
import type { BadgeFacts } from "./rules.ts";
import { MIN_RATINGS, earnedBadges, periodMs, periodRange, rankRatings, streaks } from "./rules.ts";

// ---------- Facts ----------

// SQL: whether quiz player p won finished game g (the winning team, or a top scorer who scored).
export const QUIZ_WON = `((g.mode = 'teams' AND g.winning_team IS NOT NULL AND p.team = g.winning_team)
	OR (g.mode = 'ffa' AND p.place = 1 AND p.score > 0))`;

type Facts = { facts: Map<number, BadgeFacts>; streaks: Map<number, Streak> };

const countsBy = (rows: Array<{ userId: number; n: number }>) =>
	new Map(rows.map((r) => [r.userId, r.n]));

/** Everything the badge rules need, for every member. */
async function loadFacts(
	d1: D1Database,
	members: Array<Member>,
	catalog: Catalog,
	today = todayUtc(),
): Promise<Facts> {
	const [logs, rows, dayOne, parties, reviews, dated, quiz] = await Promise.all([
		loadLogs(d1, { audience: { ids: members.map((m) => m.id) } }),
		d1
			.prepare(
				`SELECT r.row_no AS rowNo, t.id AS titleId, t.kind,
					(SELECT s.id FROM seasons s WHERE s.title_id = t.id ORDER BY s.number LIMIT 1) AS seasonId
				FROM import_rows r JOIN titles t ON t.id = r.title_id`,
			)
			.all<{ rowNo: number; titleId: number; kind: string; seasonId: number | null }>(),
		d1
			.prepare(
				`SELECT DISTINCT w.user_id AS userId FROM watch_logs w
				LEFT JOIN titles t ON w.target_type = 'title' AND t.id = w.target_id
				LEFT JOIN seasons s ON w.target_type = 'season' AND s.id = w.target_id
				LEFT JOIN episodes e ON w.target_type = 'episode' AND e.id = w.target_id
				WHERE w.watched_on IS NOT NULL
					AND w.watched_on = COALESCE(t.release_date, s.release_date, e.air_date)`,
			)
			.all<{ userId: number }>(),
		d1
			.prepare(
				`SELECT r.user_id AS userId, COUNT(*) AS n FROM party_rsvps r
				JOIN parties p ON p.id = r.party_id
				WHERE r.status = 'attended' AND p.status = 'completed' GROUP BY r.user_id`,
			)
			.all<{ userId: number; n: number }>(),
		d1
			.prepare(
				"SELECT user_id AS userId, COUNT(*) AS n FROM ratings WHERE review IS NOT NULL GROUP BY user_id",
			)
			.all<{ userId: number; n: number }>(),
		d1
			.prepare(
				`SELECT DISTINCT user_id AS userId, watched_on AS watchedOn FROM watch_logs
				WHERE watched_on IS NOT NULL`,
			)
			.all<{ userId: number; watchedOn: string }>(),
		d1
			.prepare(
				`SELECT p.user_id AS userId, SUM(CASE WHEN ${QUIZ_WON} THEN 1 ELSE 0 END) AS wins,
					MAX(CASE WHEN g.rounds >= 5 AND p.correct >= g.rounds THEN 1 ELSE 0 END) AS perfect
				FROM quiz_players p JOIN quiz_games g ON g.id = p.game_id
				WHERE g.status = 'finished' GROUP BY p.user_id`,
			)
			.all<{ userId: number; wins: number; perfect: number }>(),
	]);
	const quizByUser = new Map(quiz.results.map((r) => [r.userId, r]));

	const units = listUnits(catalog.titles, catalog.seasons, today);
	const titleMap = new Map(catalog.titles.map((t) => [t.id, t]));
	const seasonMap = new Map(catalog.seasons.map((s) => [s.id, s]));
	const rowUnits = new Map<number, string>();
	for (const r of rows.results) {
		if (r.kind !== "show") {
			rowUnits.set(r.rowNo, `title:${r.titleId}`);
		} else if (r.seasonId !== null) {
			rowUnits.set(r.rowNo, `season:${r.seasonId}`);
		}
	}
	const oneShots = catalog.titles
		.filter((t) => t.kind === "one_shot" && t.status === "released")
		.map((t) => `title:${t.id}`);
	const dayOneUsers = new Set(dayOne.results.map((r) => r.userId));
	const partyCounts = countsBy(parties.results);
	const reviewCounts = countsBy(reviews.results);
	const datesByUser = Map.groupBy(dated.results, (r) => r.userId);

	const facts = new Map<number, BadgeFacts>();
	const streakMap = new Map<number, Streak>();
	for (const m of members) {
		const userLogs = logs.get(m.id) ?? emptyLogs();
		const stats = computeStats(units, titleMap, seasonMap, userLogs);
		const streak = streaks(
			(datesByUser.get(m.id) ?? []).map((r) => r.watchedOn),
			today,
		);
		streakMap.set(m.id, streak);
		facts.set(m.id, {
			watched: watchedUnitKeys(units, seasonMap, userLogs),
			rowUnits,
			oneShots,
			progress: { watched: stats.watched, total: stats.total },
			dayOne: dayOneUsers.has(m.id),
			partiesAttended: partyCounts.get(m.id) ?? 0,
			reviews: reviewCounts.get(m.id) ?? 0,
			longestStreak: streak.longest,
			quizWins: quizByUser.get(m.id)?.wins ?? 0,
			quizPerfect: quizByUser.get(m.id)?.perfect === 1,
		});
	}
	return { facts, streaks: streakMap };
}

// ---------- Badges ----------

const INITIALIZED = "badges_initialized";

type AwardRow = { userId: number; key: string; earnedAt: number };

async function loadAwards(d1: D1Database): Promise<Array<AwardRow>> {
	const { results } = await d1
		.prepare(
			`SELECT ub.user_id AS userId, b.key, ub.earned_at AS earnedAt FROM user_badges ub
			JOIN badges b ON b.id = ub.badge_id ORDER BY ub.earned_at DESC, b.id`,
		)
		.all<AwardRow>();
	return results;
}

/**
 * Awards any badges members have newly earned, once each, with a `badge` activity event.
 * The very first run (on a fresh deploy, with imported history) awards silently so the feed
 * and Discord aren't flooded. Checks everyone when `userIds` is omitted.
 * Returns the awards made.
 */
export async function awardBadges(
	d1: D1Database,
	userIds?: Array<number>,
	now = Date.now(),
): Promise<Array<{ userId: number; key: string }>> {
	await d1.batch(
		BADGES.map((b) =>
			d1
				.prepare(
					`INSERT INTO badges (key, name, description, icon) VALUES (?1, ?2, ?3, ?4)
					ON CONFLICT (key) DO UPDATE SET name = excluded.name,
						description = excluded.description, icon = excluded.icon`,
				)
				.bind(b.key, b.name, b.description, b.icon),
		),
	);
	const initialized = await d1
		.prepare("SELECT value FROM settings WHERE key = ?1")
		.bind(INITIALIZED)
		.first<{ value: string }>();
	const silent = !initialized;

	const [members, catalog, awards] = await Promise.all([
		loadMembers(d1, { everyone: true }),
		loadCatalogRecords(d1),
		loadAwards(d1),
	]);
	const { facts } = await loadFacts(d1, members, catalog, todayUtc(now));
	const targets = silent || !userIds ? members.map((m) => m.id) : userIds;
	const have = new Set(awards.map((a) => `${a.userId}:${a.key}`));

	const wanted: Array<{ userId: number; key: string }> = [];
	for (const userId of new Set(targets)) {
		const f = facts.get(userId);
		if (!f) {
			continue;
		}
		for (const key of earnedBadges(f)) {
			if (!have.has(`${userId}:${key}`)) {
				wanted.push({ userId, key });
			}
		}
	}

	const made: Array<{ userId: number; key: string }> = [];
	if (wanted.length > 0) {
		// Concurrent runs can race: ON CONFLICT + RETURNING reports only the rows this run added.
		const results = await d1.batch<{ userId: number }>(
			wanted.map((w) =>
				d1
					.prepare(
						`INSERT INTO user_badges (user_id, badge_id, earned_at)
						SELECT ?1, id, ?3 FROM badges WHERE key = ?2
						ON CONFLICT (user_id, badge_id) DO NOTHING RETURNING user_id AS userId`,
					)
					.bind(w.userId, w.key, now),
			),
		);
		for (const [i, r] of results.entries()) {
			const w = wanted[i];
			if (w && r.results.length > 0) {
				made.push(w);
			}
		}
	}
	const statements: Array<D1PreparedStatement> = [];
	if (!silent) {
		for (const m of made) {
			statements.push(
				d1
					.prepare("INSERT INTO activity (user_id, type, payload) VALUES (?1, 'badge', ?2)")
					.bind(m.userId, JSON.stringify({ badgeKey: m.key })),
			);
		}
	} else {
		statements.push(
			d1
				.prepare("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO NOTHING")
				.bind(INITIALIZED, String(now)),
		);
	}
	if (statements.length > 0) {
		await d1.batch(statements);
	}
	return made;
}

/** A member's badges (newest first) and streak, for their profile. */
export async function loadMemberBadges(
	d1: D1Database,
	userId: number,
): Promise<{ badges: Array<EarnedBadge>; streak: Streak }> {
	const [awards, dated] = await Promise.all([
		d1
			.prepare(
				`SELECT b.key, ub.earned_at AS earnedAt FROM user_badges ub JOIN badges b ON b.id = ub.badge_id
				WHERE ub.user_id = ?1 ORDER BY ub.earned_at DESC, b.id`,
			)
			.bind(userId)
			.all<EarnedBadge>(),
		d1
			.prepare(
				"SELECT DISTINCT watched_on AS watchedOn FROM watch_logs WHERE user_id = ?1 AND watched_on IS NOT NULL",
			)
			.bind(userId)
			.all<{ watchedOn: string }>(),
	]);
	return {
		badges: awards.results,
		streak: streaks(
			dated.results.map((r) => r.watchedOn),
			todayUtc(),
		),
	};
}

// ---------- Leaderboards ----------

type PeriodLog = {
	userId: number;
	targetType: "title" | "season" | "episode";
	minutes: number;
	franchise: Franchise | null;
};

async function loadPeriodLogs(
	d1: D1Database,
	range: { from: string; to: string },
): Promise<Array<PeriodLog>> {
	const { results } = await d1
		.prepare(
			`SELECT w.user_id AS userId, w.target_type AS targetType,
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
			WHERE w.watched_on >= ?1 AND w.watched_on <= ?2`,
		)
		.bind(range.from, range.to)
		.all<PeriodLog>();
	return results;
}

const byDesc =
	<T>(...keys: Array<(row: T) => number>) =>
	(a: T, b: T) => {
		for (const key of keys) {
			const d = key(b) - key(a);
			if (d !== 0) {
				return d;
			}
		}
		return 0;
	};

/** One group's leaderboards: its members, their ratings and the group's quizzes. */
export async function loadLeaderboards(
	d1: D1Database,
	groupId: number,
	opts: { period: Period; franchise: Franchise | null },
	today = todayUtc(),
): Promise<Leaderboards> {
	const quizRange = periodMs(opts.period, today);
	const audience = { group: groupId };
	const [members, catalog, logs, awards, ratings, quizRows] = await Promise.all([
		loadMembers(d1, audience),
		loadCatalogRecords(d1),
		loadLogs(d1, { audience }),
		loadAwards(d1),
		d1
			.prepare(
				`SELECT target_type AS targetType, target_id AS targetId, stars FROM ratings
				WHERE user_id IN ${groupIdsSql("?1")}`,
			)
			.bind(groupId)
			.all<{ targetType: "title" | "season"; targetId: number; stars: number }>(),
		d1
			.prepare(
				`SELECT p.user_id AS userId, COUNT(*) AS games, SUM(CASE WHEN ${QUIZ_WON} THEN 1 ELSE 0 END) AS wins,
					SUM(p.score) AS points, MAX(p.score) AS best, SUM(p.correct) AS correct, SUM(g.rounds) AS asked
				FROM quiz_players p JOIN quiz_games g ON g.id = p.game_id
				WHERE g.status = 'finished' AND g.finished_at >= ?1 AND g.finished_at < ?2 AND g.group_id = ?3
				GROUP BY p.user_id`,
			)
			.bind(quizRange?.from ?? 0, quizRange?.to ?? Number.MAX_SAFE_INTEGER, groupId)
			.all<{
				userId: number;
				games: number;
				wins: number;
				points: number;
				best: number;
				correct: number;
				asked: number;
			}>(),
	]);
	const { streaks: streakMap } = await loadFacts(d1, members, catalog, today);
	const range = periodRange(opts.period, today);
	const franchise = opts.franchise ?? undefined;

	let watched: Array<WatchedRow>;
	let hours: Array<HoursRow>;
	if (range) {
		const periodLogs = (await loadPeriodLogs(d1, range)).filter(
			(l) => !franchise || l.franchise === franchise,
		);
		const byUser = Map.groupBy(periodLogs, (l) => l.userId);
		const rows = members.map((m) => {
			const own = byUser.get(m.id) ?? [];
			return {
				userId: m.id,
				watches: own.filter((l) => l.targetType !== "episode").length,
				episodes: own.filter((l) => l.targetType === "episode").length,
				minutes: own.reduce((n, l) => n + l.minutes, 0),
			};
		});
		watched = rows
			.map((r) => ({
				userId: r.userId,
				watched: r.watches,
				total: null,
				percent: null,
				episodes: r.episodes,
			}))
			.sort(
				byDesc(
					(r) => r.watched,
					(r) => r.episodes,
				),
			);
		hours = rows
			.map((r) => ({ userId: r.userId, minutes: r.minutes, firstWatchMinutes: null }))
			.sort(byDesc((r) => r.minutes));
	} else {
		const units = listUnits(catalog.titles, catalog.seasons, today);
		const titleMap = new Map(catalog.titles.map((t) => [t.id, t]));
		const seasonMap = new Map(catalog.seasons.map((s) => [s.id, s]));
		const stats = members.map((m) => ({
			userId: m.id,
			...computeStats(units, titleMap, seasonMap, logs.get(m.id) ?? emptyLogs(), franchise),
		}));
		watched = stats
			.map((s) => ({
				userId: s.userId,
				watched: s.watched,
				total: s.total,
				percent: s.percent,
				episodes: 0,
			}))
			.sort(byDesc((r) => r.watched));
		hours = stats
			.map((s) => ({
				userId: s.userId,
				minutes: s.minutes,
				firstWatchMinutes: s.firstWatchMinutes,
			}))
			.sort(
				byDesc(
					(r) => r.minutes,
					(r) => r.firstWatchMinutes ?? 0,
				),
			);
	}

	const awardsByUser = Map.groupBy(awards, (a) => a.userId);
	const badges: Array<BadgeRow> = members
		.map((m) => {
			const own = awardsByUser.get(m.id) ?? [];
			const streak = streakMap.get(m.id) ?? { current: 0, longest: 0 };
			return {
				userId: m.id,
				badges: own.length,
				recent: own.slice(0, 5).map((a) => a.key),
				...streak,
			};
		})
		.sort(
			byDesc(
				(r) => r.badges,
				(r) => r.current,
				(r) => r.longest,
			),
		);

	const items = itemIndex(catalog);
	const ranked = rankRatings(
		ratings.results.map((r) => ({ key: targetKey(r), stars: r.stars })),
		MIN_RATINGS,
	);
	const withItem = (list: typeof ranked.highest): Array<RatedItem> =>
		list.flatMap((r) => {
			const item = items.get(r.key);
			return item ? [{ ...item, average: r.average, spread: r.spread, count: r.count }] : [];
		});

	return {
		members,
		period: opts.period,
		franchise: opts.franchise,
		watched,
		hours,
		badges,
		ratings: {
			highest: withItem(ranked.highest),
			lowest: withItem(ranked.lowest),
			divisive: withItem(ranked.divisive),
		},
		minRatings: MIN_RATINGS,
		quiz: quizBoard(members, quizRows.results),
	};
}

const pct = (part: number, whole: number) =>
	whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;

function quizBoard(
	members: Array<Member>,
	rows: Array<{
		userId: number;
		games: number;
		wins: number;
		points: number;
		best: number;
		correct: number;
		asked: number;
	}>,
): Array<QuizRow> {
	const byUser = new Map(rows.map((r) => [r.userId, r]));
	return members
		.map((m) => {
			const r = byUser.get(m.id);
			return {
				userId: m.id,
				games: r?.games ?? 0,
				wins: r?.wins ?? 0,
				winRate: r ? pct(r.wins, r.games) : null,
				points: r?.points ?? 0,
				best: r?.best ?? 0,
				accuracy: r ? pct(r.correct, r.asked) : null,
			};
		})
		.sort(
			byDesc(
				(r) => r.wins,
				(r) => r.winRate ?? -1,
				(r) => r.points,
			),
		);
}

// ---------- Activity feed ----------

const payloadSchema = z
	.object({
		stars: z.number().optional(),
		watchedOn: z.string().nullable().optional(),
		badgeKey: z.string().optional(),
		pollId: z.number().optional(),
		question: z.string().optional(),
		winnerOptionId: z.number().nullable().optional(),
		partyId: z.number().optional(),
		scheduledAt: z.number().optional(),
		attendees: z.array(z.number()).optional(),
		quiz: z
			.object({
				gameId: z.number(),
				mode: z.enum(["teams", "ffa"]),
				teamScores: z.array(z.number()).nullable(),
				winningTeam: z.number().nullable(),
				winners: z.array(z.number()),
				players: z.array(
					z.object({ userId: z.number(), team: z.number().nullable(), score: z.number() }),
				),
			})
			.optional()
			.catch(undefined),
		count: z.number().optional(),
		targets: z.array(z.string()).optional().catch(undefined),
	})
	.catch({});

function parsePayload(raw: string | null) {
	if (!raw) {
		return payloadSchema.parse({});
	}
	try {
		return payloadSchema.parse(JSON.parse(raw));
	} catch {
		return payloadSchema.parse({});
	}
}

type ActivityRow = {
	id: number;
	userId: number | null;
	groupId: number | null;
	type: string;
	targetType: string | null;
	targetId: number | null;
	payload: string | null;
	createdAt: number;
};

/**
 * Activity events, newest first (or, with `after`, oldest first: for Discord).
 * Unknown event types are skipped.
 */
/**
 * Whose events a feed shows.
 * - group: the group's own events (polls, parties, quizzes, joins), its members' watches, ratings
 *   and badges, and new releases.
 * - user: one person's watches, ratings and badges, plus their group events in groups the viewer
 *   is in (never another group's).
 * - friends: the viewer's friends' watches, ratings and badges, from every group.
 */
export type FeedScope =
	| { group: number }
	| { user: number; viewerGroups: ReadonlyArray<number> }
	| { friendsOf: number }
	// Jobs only (push notifications): every group's events of these types.
	| { types: ReadonlyArray<ActivityType> };

export async function loadActivity(
	d1: D1Database,
	opts: { before?: number; after?: number; scope: FeedScope; limit: number },
	catalog?: Catalog,
): Promise<{ events: Array<ActivityEvent>; nextBefore: number | null; lastId: number | null }> {
	const where: Array<string> = [];
	const binds: Array<number> = [];
	if (opts.before !== undefined) {
		binds.push(opts.before);
		where.push(`id < ?${binds.length}`);
	}
	if (opts.after !== undefined) {
		binds.push(opts.after);
		where.push(`id > ?${binds.length}`);
	}
	const scope = opts.scope;
	if ("group" in scope) {
		binds.push(scope.group);
		const g = `?${binds.length}`;
		where.push(
			`(group_id = ${g} OR (group_id IS NULL AND (user_id IS NULL OR user_id IN ${groupIdsSql(g)})))`,
		);
	} else if ("user" in scope) {
		binds.push(scope.user);
		const groups = scope.viewerGroups.filter((id) => Number.isSafeInteger(id));
		where.push(
			`user_id = ?${binds.length} AND (group_id IS NULL${groups.length ? ` OR group_id IN (${groups.join(", ")})` : ""})`,
		);
	} else if ("types" in scope) {
		const types = scope.types.filter((t) => isActivityType(t));
		where.push(types.length ? `type IN (${types.map((t) => `'${t}'`).join(", ")})` : "0");
	} else {
		binds.push(scope.friendsOf);
		const me = `?${binds.length}`;
		where.push(`group_id IS NULL AND user_id IN (SELECT CASE WHEN f.user_low = ${me}
			THEN f.user_high ELSE f.user_low END FROM friendships f
			WHERE f.status = 'accepted' AND (f.user_low = ${me} OR f.user_high = ${me}))`);
	}
	binds.push(opts.limit + 1);
	const { results } = await d1
		.prepare(
			`SELECT id, user_id AS userId, group_id AS groupId, type, target_type AS targetType,
				target_id AS targetId, payload, created_at AS createdAt FROM activity
			${where.length ? `WHERE ${where.join(" AND ")}` : ""}
			ORDER BY id ${opts.after === undefined ? "DESC" : "ASC"} LIMIT ?${binds.length}`,
		)
		.bind(...binds)
		.all<ActivityRow>();
	const more = results.length > opts.limit;
	const rows = results.slice(0, opts.limit);

	const items = itemIndex(catalog ?? (await loadCatalogRecords(d1)));
	const parsed = rows.map((r) => ({ row: r, payload: parsePayload(r.payload) }));
	const pollIds = [...new Set(parsed.flatMap((p) => p.payload.pollId ?? []))];
	const optionIds = [...new Set(parsed.flatMap((p) => p.payload.winnerOptionId ?? []))];
	const [polls, options] = await Promise.all([
		pollIds.length
			? d1
					.prepare(
						`SELECT id, question FROM polls WHERE id IN (${pollIds.map(() => "?").join(", ")})`,
					)
					.bind(...pollIds)
					.all<{ id: number; question: string }>()
					.then((r) => r.results)
			: [],
		optionIds.length
			? d1
					.prepare(
						`SELECT id, target_type AS targetType, target_id AS targetId FROM poll_options
						WHERE id IN (${optionIds.map(() => "?").join(", ")})`,
					)
					.bind(...optionIds)
					.all<{ id: number; targetType: "title" | "season"; targetId: number }>()
					.then((r) => r.results)
			: [],
	]);
	const questions = new Map(polls.map((p) => [p.id, p.question]));
	const winners = new Map(options.map((o) => [o.id, items.get(targetKey(o)) ?? null]));
	const itemFor = (r: ActivityRow): TierItem | null =>
		(r.targetType === "title" || r.targetType === "season") && r.targetId !== null
			? (items.get(`${r.targetType}:${r.targetId}`) ?? null)
			: null;

	const events: Array<ActivityEvent> = parsed.flatMap(({ row, payload }) => {
		if (!isActivityType(row.type)) {
			return [];
		}
		return [
			{
				id: row.id,
				type: row.type,
				userId: row.userId,
				groupId: row.groupId,
				createdAt: row.createdAt,
				item: itemFor(row),
				stars: payload.stars ?? null,
				watchedOn: payload.watchedOn ?? null,
				badgeKey: payload.badgeKey ?? null,
				pollId: payload.pollId ?? null,
				question:
					payload.question ??
					(payload.pollId === undefined ? null : (questions.get(payload.pollId) ?? null)),
				winner:
					payload.winnerOptionId === undefined || payload.winnerOptionId === null
						? null
						: (winners.get(payload.winnerOptionId) ?? null),
				partyId: payload.partyId ?? null,
				scheduledAt: payload.scheduledAt ?? null,
				attendees: payload.attendees ?? [],
				quiz: payload.quiz ?? null,
				count: payload.count ?? null,
				items: (payload.targets ?? []).flatMap((key) => {
					const item = items.get(key);
					return item ? [item] : [];
				}),
			},
		];
	});
	return {
		events,
		nextBefore: more && opts.after === undefined ? (rows.at(-1)?.id ?? null) : null,
		lastId: rows.at(-1)?.id ?? null,
	};
}
