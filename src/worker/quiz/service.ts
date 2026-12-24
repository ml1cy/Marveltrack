// Live quiz: D1 loaders and writes shared by the API routes and the game room (./room.ts).
import { exports } from "cloudflare:workers";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type {
	QuizGameSummary,
	QuizHub,
	QuizLobby,
	QuizMode,
	QuizQuestionAdmin,
	QuizSource,
} from "../../shared/quiz.ts";
import { QUIZ_SOURCES, isQuizMode, isQuizSource } from "../../shared/quiz.ts";
import { itemIndex, loadCatalogRecords } from "../opinions/service.ts";
import { groupIdsSql } from "../groups/scope.ts";
import { loadLogs, loadMembers, todayUtc } from "../watch/load.ts";
import {
	computeStats,
	emptyLogs,
	isSeasonReleased,
	listUnits,
	watchedUnitKeys,
} from "../watch/stats.ts";
import type { CastMember, CrewUnit, QuizData, QuizTitle } from "./generate.ts";
import { sourceAvailable } from "./generate.ts";
import { LORE } from "./lore.ts";
import type { Random } from "./rules.ts";
import { gameCode } from "./rules.ts";

export type GameSettings = {
	mode: QuizMode;
	rounds: number;
	seconds: number;
	sources: Array<QuizSource>;
};

/** What a new room needs to know (sent to the Durable Object's init()). */
export type RoomInit = GameSettings & {
	gameId: number;
	code: string;
	// The friend group the game belongs to (its crew questions are about that group). Rooms made
	// before groups existed have none: they're the original crew's, group 1.
	groupId?: number;
	hostId: number;
	createdAt: number;
};

// Lobbies older than this are left out of the list (the room abandons them by then).
export const LOBBY_MAX_AGE_MS = 2 * 3_600_000;
// Games in progress stay listed (to watch) for this long after they start.
const LIVE_MAX_AGE_MS = 3_600_000;
// Lore and admin questions from this many recent games are asked only when nothing fresher is left.
const RECENT_GAMES = 20;

export const quizRoom = (code: string) => exports.QuizRoom.getByName(code);

// ---------- Question data ----------

const castSchema = z.array(z.object({ name: z.string(), character: z.string() }));
const choicesSchema = z.array(z.string());
const keysSchema = z.array(z.string());

function parseJson<T>(schema: z.ZodType<T>, raw: string | null): T | null {
	if (!raw) {
		return null;
	}
	try {
		const parsed = schema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

/** A snapshot of the catalog and one group's history for the question generators. */
export async function loadQuizData(
	d1: D1Database,
	groupId: number,
	now = Date.now(),
): Promise<QuizData> {
	const today = todayUtc(now);
	const audience = { group: groupId };
	const [catalog, members, logs, extra, seasonRows, ratingRows, custom, recent] = await Promise.all(
		[
			loadCatalogRecords(d1),
			loadMembers(d1, audience),
			loadLogs(d1, { audience }),
			d1
				.prepare(`SELECT id, "cast" FROM titles WHERE "cast" IS NOT NULL`)
				.all<{ id: number; cast: string }>(),
			d1
				.prepare("SELECT id, episode_count AS episodeCount FROM seasons")
				.all<{ id: number; episodeCount: number | null }>(),
			d1
				.prepare(
					`SELECT user_id AS userId, target_type AS targetType, target_id AS targetId, stars FROM ratings
					WHERE user_id IN ${groupIdsSql("?1")}`,
				)
				.bind(groupId)
				.all<{ userId: number; targetType: string; targetId: number; stars: number }>(),
			d1
				.prepare("SELECT id, prompt, choices, explanation FROM quiz_questions WHERE active = 1")
				.all<{ id: number; prompt: string; choices: string; explanation: string | null }>(),
			d1
				.prepare(
					`SELECT question_keys AS questionKeys FROM quiz_games
				WHERE status = 'finished' AND question_keys IS NOT NULL AND group_id = ?2
				ORDER BY finished_at DESC LIMIT ?1`,
				)
				.bind(RECENT_GAMES, groupId)
				.all<{ questionKeys: string }>(),
		],
	);

	const casts = new Map<number, Array<CastMember>>();
	for (const r of extra.results) {
		const cast = parseJson(castSchema, r.cast);
		if (cast) {
			casts.set(r.id, cast);
		}
	}
	const released = catalog.titles.filter((t) => t.status === "released");
	const titles: Array<QuizTitle> = released.map((t) => ({
		id: t.id,
		name: t.name,
		kind: t.kind,
		releaseDate: t.releaseDate,
		runtimeMin: t.runtimeMin,
		posterPath: t.posterPath,
		cast: casts.get(t.id) ?? null,
	}));

	const titleMap = new Map(catalog.titles.map((t) => [t.id, t]));
	const seasonMap = new Map(catalog.seasons.map((s) => [s.id, s]));
	const advertised = new Map(seasonRows.results.map((r) => [r.id, r.episodeCount]));
	const seasons = catalog.seasons.flatMap((s) => {
		const t = titleMap.get(s.titleId);
		if (t?.kind !== "show" || !isSeasonReleased(s, t, today)) {
			return [];
		}
		return [
			{
				titleId: s.titleId,
				number: s.number,
				episodeCount: advertised.get(s.id) ?? (s.episodes || null),
			},
		];
	});

	const allUnits = listUnits(catalog.titles, catalog.seasons, today);
	const countable = allUnits.filter((u) => u.countable);
	const items = itemIndex(catalog);
	const watchedCount = new Map<number, number>();
	const minutes = new Map<number, number>();
	const seen = new Map<number, Set<string>>();
	for (const m of members) {
		const userLogs = logs.get(m.id) ?? emptyLogs();
		const stats = computeStats(allUnits, titleMap, seasonMap, userLogs);
		watchedCount.set(m.id, stats.watched);
		minutes.set(m.id, stats.minutes);
		seen.set(m.id, watchedUnitKeys(countable, seasonMap, userLogs));
	}
	const ratingsByKey = Map.groupBy(ratingRows.results, (r) => `${r.targetType}:${r.targetId}`);
	const units: Array<CrewUnit> = countable.flatMap((u) => {
		const key = `${u.type}:${u.id}`;
		const item = items.get(key);
		if (!item) {
			return [];
		}
		return [
			{
				key,
				label: item.seasonNumber === null ? item.name : `${item.name} Season ${item.seasonNumber}`,
				seenBy: new Set(members.filter((m) => seen.get(m.id)?.has(key)).map((m) => m.id)),
				ratings: new Map((ratingsByKey.get(key) ?? []).map((r) => [r.userId, r.stars])),
			},
		];
	});

	return {
		titles,
		seasons,
		members: members.map((m) => ({ id: m.id, label: `${m.emoji} ${m.displayName}` })),
		watchedCount,
		minutes,
		units,
		lore: LORE,
		custom: custom.results.flatMap((q) => {
			const choices = parseJson(choicesSchema, q.choices);
			return choices && choices.length >= 2
				? [{ id: q.id, prompt: q.prompt, choices, explanation: q.explanation }]
				: [];
		}),
		recentKeys: new Set(recent.results.flatMap((r) => parseJson(keysSchema, r.questionKeys) ?? [])),
	};
}

// ---------- Games ----------

type GameRow = {
	id: number;
	code: string;
	groupId: number | null;
	hostId: number | null;
	mode: string;
	rounds: number;
	seconds: number;
	sources: string;
	status: string;
	teamScores: string | null;
	winningTeam: number | null;
	createdAt: number;
	startedAt: number | null;
	finishedAt: number | null;
};

const GAME_COLUMNS = `id, code, group_id AS groupId, host_id AS hostId, mode, rounds, seconds, sources, status,
	team_scores AS teamScores, winning_team AS winningTeam, created_at AS createdAt,
	started_at AS startedAt, finished_at AS finishedAt`;

export async function loadGame(d1: D1Database, code: string): Promise<GameRow | null> {
	return d1
		.prepare(`SELECT ${GAME_COLUMNS} FROM quiz_games WHERE code = ?1`)
		.bind(code)
		.first<GameRow>();
}

/** Creates the game row (with a fresh join code) and its room. */
export async function createGame(
	d1: D1Database,
	hostId: number,
	groupId: number,
	settings: GameSettings,
	now = Date.now(),
	random: Random = Math.random,
): Promise<RoomInit> {
	for (let attempt = 0; attempt < 5; attempt++) {
		const code = gameCode(random);
		const row = await d1
			.prepare(
				`INSERT INTO quiz_games (code, host_id, mode, rounds, seconds, sources, created_at, group_id)
				VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT (code) DO NOTHING RETURNING id`,
			)
			.bind(
				code,
				hostId,
				settings.mode,
				settings.rounds,
				settings.seconds,
				JSON.stringify(settings.sources),
				now,
				groupId,
			)
			.first<{ id: number }>();
		if (row) {
			const init: RoomInit = {
				...settings,
				gameId: row.id,
				code,
				hostId,
				groupId,
				createdAt: now,
			};
			await quizRoom(code).init(init);
			return init;
		}
	}
	throw new HTTPException(503, { message: "Couldn't make a game code, try again" });
}

/** A lobby player joined or switched teams. */
export async function saveLobbyPlayer(
	d1: D1Database,
	gameId: number,
	userId: number,
	team: number | null,
) {
	await d1
		.prepare(
			`INSERT INTO quiz_players (game_id, user_id, team) VALUES (?1, ?2, ?3)
			ON CONFLICT (game_id, user_id) DO UPDATE SET team = excluded.team`,
		)
		.bind(gameId, userId, team)
		.run();
}

export async function saveLobbyTeams(
	d1: D1Database,
	gameId: number,
	players: ReadonlyArray<{ userId: number; team: number | null }>,
) {
	if (players.length === 0) {
		return;
	}
	await d1.batch(
		players.map((p) =>
			d1
				.prepare("UPDATE quiz_players SET team = ?3 WHERE game_id = ?1 AND user_id = ?2")
				.bind(gameId, p.userId, p.team),
		),
	);
}

/** A lobby player left; the host may have changed. */
export async function removeLobbyPlayer(
	d1: D1Database,
	gameId: number,
	userIds: Array<number>,
	hostId: number,
) {
	await d1.batch([
		...userIds.map((u) =>
			d1.prepare("DELETE FROM quiz_players WHERE game_id = ?1 AND user_id = ?2").bind(gameId, u),
		),
		d1.prepare("UPDATE quiz_games SET host_id = ?2 WHERE id = ?1").bind(gameId, hostId),
	]);
}

export async function markStarted(
	d1: D1Database,
	gameId: number,
	rounds: number,
	players: ReadonlyArray<{ userId: number; team: number | null }>,
	now: number,
) {
	await d1.batch([
		d1
			.prepare(
				"UPDATE quiz_games SET status = 'playing', rounds = ?2, started_at = ?3 WHERE id = ?1 AND status = 'lobby'",
			)
			.bind(gameId, rounds, now),
		d1.prepare("DELETE FROM quiz_players WHERE game_id = ?1").bind(gameId),
		...players.map((p) =>
			d1
				.prepare(
					"INSERT INTO quiz_players (game_id, user_id, team, created_at) VALUES (?1, ?2, ?3, ?4)",
				)
				.bind(gameId, p.userId, p.team, now),
		),
	]);
}

export async function markAbandoned(d1: D1Database, gameId: number) {
	await d1
		.prepare(
			"UPDATE quiz_games SET status = 'abandoned' WHERE id = ?1 AND status IN ('lobby', 'playing')",
		)
		.bind(gameId)
		.run();
}

export type FinalPlayer = {
	userId: number;
	team: number | null;
	score: number;
	correct: number;
	place: number;
};

/**
 * Records a finished game in one batch: scores and places, the game row and one `quiz_finished`
 * activity event (credited to the top scorer). Guarded on status, so it can't run twice.
 */
export async function saveResults(
	d1: D1Database,
	game: { gameId: number; mode: QuizMode; questionKeys: Array<string> },
	players: Array<FinalPlayer>,
	results: { teamScores: Array<number> | null; winningTeam: number | null; winners: Array<number> },
	now: number,
): Promise<boolean> {
	const top = players.toSorted((a, b) => b.score - a.score)[0];
	const payload = {
		quiz: {
			gameId: game.gameId,
			mode: game.mode,
			teamScores: results.teamScores,
			winningTeam: results.winningTeam,
			winners: results.winners,
			players: players.map((p) => ({ userId: p.userId, team: p.team, score: p.score })),
		},
	};
	const out = await d1.batch([
		d1
			.prepare(
				`UPDATE quiz_games SET status = 'finished', finished_at = ?2, team_scores = ?3,
					winning_team = ?4, question_keys = ?5
				WHERE id = ?1 AND status = 'playing'`,
			)
			.bind(
				game.gameId,
				now,
				results.teamScores ? JSON.stringify(results.teamScores) : null,
				results.winningTeam,
				JSON.stringify(game.questionKeys),
			),
		...players.map((p) =>
			d1
				.prepare(
					"UPDATE quiz_players SET team = ?3, score = ?4, correct = ?5, place = ?6 WHERE game_id = ?1 AND user_id = ?2",
				)
				.bind(game.gameId, p.userId, p.team, p.score, p.correct, p.place),
		),
		d1
			.prepare(
				`INSERT INTO activity (user_id, group_id, type, payload, created_at)
				SELECT ?2, (SELECT group_id FROM quiz_games WHERE id = ?1), 'quiz_finished', ?3, ?4
				WHERE EXISTS (SELECT 1 FROM quiz_games WHERE id = ?1 AND status = 'finished' AND finished_at = ?4)`,
			)
			.bind(game.gameId, top?.userId ?? null, JSON.stringify(payload), now),
	]);
	return (out[0]?.meta.changes ?? 0) > 0;
}

// ---------- The hub ----------

const parseScores = (raw: string | null) => parseJson(z.array(z.number()), raw);

function asMode(raw: string): QuizMode {
	return isQuizMode(raw) ? raw : "ffa";
}

/** One group's open games and recent results. */
export async function loadHub(d1: D1Database, groupId: number, now = Date.now()): Promise<QuizHub> {
	const [open, finished, data, members] = await Promise.all([
		d1
			.prepare(
				`SELECT ${GAME_COLUMNS} FROM quiz_games
				WHERE group_id = ?3 AND ((status = 'lobby' AND created_at > ?1) OR (status = 'playing' AND started_at > ?2))
				ORDER BY created_at DESC LIMIT 20`,
			)
			.bind(now - LOBBY_MAX_AGE_MS, now - LIVE_MAX_AGE_MS, groupId)
			.all<GameRow>(),
		d1
			.prepare(
				`SELECT ${GAME_COLUMNS} FROM quiz_games WHERE status = 'finished' AND group_id = ?1
				ORDER BY finished_at DESC LIMIT 10`,
			)
			.bind(groupId)
			.all<GameRow>(),
		loadQuizData(d1, groupId, now),
		loadMembers(d1, { group: groupId }),
	]);
	const ids = [...open.results, ...finished.results].map((g) => g.id);
	const players =
		ids.length === 0
			? []
			: (
					await d1
						.prepare(
							`SELECT game_id AS gameId, user_id AS userId, team, score, place FROM quiz_players
							WHERE game_id IN (${ids.map((_, i) => `?${i + 1}`).join(", ")})
							ORDER BY score DESC, created_at`,
						)
						.bind(...ids)
						.all<{
							gameId: number;
							userId: number;
							team: number | null;
							score: number;
							place: number | null;
						}>()
				).results;
	const byGame = Map.groupBy(players, (p) => p.gameId);

	const lobbies: Array<QuizLobby> = open.results.map((g) => ({
		code: g.code,
		status: g.status === "playing" ? "playing" : "lobby",
		mode: asMode(g.mode),
		rounds: g.rounds,
		seconds: g.seconds,
		hostId: g.hostId,
		players: (byGame.get(g.id) ?? []).map((p) => ({ userId: p.userId, team: p.team })),
		createdAt: g.createdAt,
	}));
	const recent: Array<QuizGameSummary> = finished.results.map((g) =>
		summary(g, byGame.get(g.id) ?? []),
	);
	const available = Object.fromEntries(QUIZ_SOURCES.map((s) => [s, sourceAvailable(s, data)]));
	return {
		members,
		lobbies,
		recent,
		available: {
			tmdb: available.tmdb === true,
			crew: available.crew === true,
			lore: available.lore === true,
			custom: available.custom === true,
		},
	};
}

function summary(
	g: GameRow,
	players: Array<{ userId: number; team: number | null; score: number; place: number | null }>,
): QuizGameSummary {
	return {
		id: g.id,
		code: g.code,
		mode: asMode(g.mode),
		finishedAt: g.finishedAt ?? g.createdAt,
		teamScores: parseScores(g.teamScores),
		winningTeam: g.winningTeam,
		players: players.map((p) => ({
			userId: p.userId,
			team: p.team,
			score: p.score,
			place: p.place,
		})),
	};
}

/** One game for its page: settings while it's open, the result once finished. */
export async function loadGameView(d1: D1Database, code: string) {
	const g = await loadGame(d1, code);
	if (!g) {
		return null;
	}
	const { results } = await d1
		.prepare(
			`SELECT user_id AS userId, team, score, place FROM quiz_players WHERE game_id = ?1
			ORDER BY score DESC, created_at`,
		)
		.bind(g.id)
		.all<{ userId: number; team: number | null; score: number; place: number | null }>();
	return {
		code: g.code,
		groupId: g.groupId,
		status: g.status,
		mode: asMode(g.mode),
		rounds: g.rounds,
		seconds: g.seconds,
		sources: (parseJson(keysSchema, g.sources) ?? []).filter(isQuizSource),
		result: g.status === "finished" ? summary(g, results) : null,
	};
}

// ---------- Admin questions ----------

type QuestionRow = {
	id: number;
	prompt: string;
	choices: string;
	explanation: string | null;
	active: number;
	createdBy: number | null;
	updatedAt: number;
};

export async function listQuestions(d1: D1Database): Promise<Array<QuizQuestionAdmin>> {
	const { results } = await d1
		.prepare(
			`SELECT id, prompt, choices, explanation, active, created_by AS createdBy, updated_at AS updatedAt
			FROM quiz_questions ORDER BY id DESC`,
		)
		.all<QuestionRow>();
	return results.map((q) => ({
		id: q.id,
		prompt: q.prompt,
		choices: parseJson(choicesSchema, q.choices) ?? [],
		explanation: q.explanation,
		active: q.active === 1,
		createdBy: q.createdBy,
		updatedAt: q.updatedAt,
	}));
}

export type QuestionInput = {
	prompt: string;
	choices: Array<string>;
	explanation: string | null;
	active: boolean;
};

export async function createQuestion(
	d1: D1Database,
	userId: number,
	q: QuestionInput,
	now = Date.now(),
) {
	const row = await d1
		.prepare(
			`INSERT INTO quiz_questions (prompt, choices, explanation, active, created_by, created_at, updated_at)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6) RETURNING id`,
		)
		.bind(q.prompt, JSON.stringify(q.choices), q.explanation, q.active ? 1 : 0, userId, now)
		.first<{ id: number }>();
	return row?.id ?? null;
}

export async function updateQuestion(
	d1: D1Database,
	id: number,
	q: QuestionInput,
	now = Date.now(),
) {
	const res = await d1
		.prepare(
			"UPDATE quiz_questions SET prompt = ?2, choices = ?3, explanation = ?4, active = ?5, updated_at = ?6 WHERE id = ?1",
		)
		.bind(id, q.prompt, JSON.stringify(q.choices), q.explanation, q.active ? 1 : 0, now)
		.run();
	return res.meta.changes > 0;
}

export async function deleteQuestion(d1: D1Database, id: number) {
	const res = await d1.prepare("DELETE FROM quiz_questions WHERE id = ?1").bind(id).run();
	return res.meta.changes > 0;
}
