// Watch-log mutations: log / rewatch, uncheck (with season → episode conversion), edit, delete.
import { HTTPException } from "hono/http-exception";
import type { WatchTarget } from "../../shared/api.ts";
import { isSeasonReleased } from "./stats.ts";
import { todayUtc } from "./load.ts";

type TargetInfo = {
	titleId: number;
	kind: string;
	status: "released" | "upcoming";
	seasonId: number | null;
	seasonReleaseDate: string | null;
};

/** Looks up a target and the title it belongs to; 404 if it doesn't exist. */
export async function resolveTarget(d1: D1Database, target: WatchTarget): Promise<TargetInfo> {
	let row: TargetInfo | null;
	if (target.targetType === "title") {
		row = await d1
			.prepare(
				"SELECT id AS titleId, kind, status, NULL AS seasonId, NULL AS seasonReleaseDate FROM titles WHERE id = ?1",
			)
			.bind(target.targetId)
			.first<TargetInfo>();
	} else if (target.targetType === "season") {
		row = await d1
			.prepare(
				`SELECT t.id AS titleId, t.kind, t.status, s.id AS seasonId, s.release_date AS seasonReleaseDate
				FROM seasons s JOIN titles t ON t.id = s.title_id WHERE s.id = ?1`,
			)
			.bind(target.targetId)
			.first<TargetInfo>();
	} else {
		row = await d1
			.prepare(
				`SELECT t.id AS titleId, t.kind, t.status, s.id AS seasonId, s.release_date AS seasonReleaseDate
				FROM episodes e JOIN seasons s ON s.id = e.season_id JOIN titles t ON t.id = s.title_id
				WHERE e.id = ?1`,
			)
			.bind(target.targetId)
			.first<TargetInfo>();
	}
	if (!row) {
		throw new HTTPException(404, { message: "That title, season or episode doesn't exist" });
	}
	return row;
}

/** Latest date a watch may be logged on: tomorrow in UTC, so viewers ahead of UTC aren't refused. */
export function latestWatchDate(now = Date.now()): string {
	return todayUtc(now + 24 * 60 * 60_000);
}

/** Logs a watch (first watch or rewatch: every watch is its own row). Returns the new log id. */
export async function addWatch(
	d1: D1Database,
	userId: number,
	target: WatchTarget,
	watchedOn: string | null,
): Promise<{ id: number; rewatch: boolean }> {
	const info = await resolveTarget(d1, target);
	if (target.targetType === "title" && info.kind === "show") {
		throw new HTTPException(400, { message: "Log a show by season or episode" });
	}
	const today = todayUtc();
	if (
		info.status === "upcoming" ||
		(target.targetType !== "title" &&
			!isSeasonReleased({ releaseDate: info.seasonReleaseDate }, info, today))
	) {
		throw new HTTPException(400, { message: "That hasn't been released yet" });
	}
	if (watchedOn !== null && watchedOn > latestWatchDate()) {
		throw new HTTPException(400, { message: "The watch date can't be in the future" });
	}

	// Title and season logs post to the activity feed; episode logs would be too noisy.
	const posts = target.targetType !== "episode";
	const previous = posts
		? await d1
				.prepare(
					"SELECT COUNT(*) AS n FROM watch_logs WHERE user_id = ?1 AND target_type = ?2 AND target_id = ?3",
				)
				.bind(userId, target.targetType, target.targetId)
				.first<{ n: number }>()
		: null;
	const rewatch = (previous?.n ?? 0) > 0;

	const insert = d1
		.prepare(
			`INSERT INTO watch_logs (user_id, target_type, target_id, watched_on, source)
			VALUES (?1, ?2, ?3, ?4, 'manual') RETURNING id`,
		)
		.bind(userId, target.targetType, target.targetId, watchedOn);
	const statements = [insert];
	if (posts) {
		statements.push(
			d1
				.prepare(
					"INSERT INTO activity (user_id, type, target_type, target_id, payload) VALUES (?1, ?2, ?3, ?4, ?5)",
				)
				.bind(
					userId,
					rewatch ? "rewatched" : "watched",
					target.targetType,
					target.targetId,
					JSON.stringify({ watchedOn }),
				),
		);
	}
	const [inserted] = await d1.batch<{ id: number }>(statements);
	const id = inserted?.results[0]?.id;
	if (id === undefined) {
		throw new Error("watch insert failed");
	}
	return { id, rewatch };
}

/**
 * Unchecks a target for a user.
 * - title: deletes the user's logs of it.
 * - season: deletes the user's season-level logs and their logs of its episodes, so it reads unwatched.
 * - episode: deletes the user's logs of that episode. Season-level logs of its season are first
 *   turned into logs of every other episode (same date and source), so the rest stay watched.
 * Returns the number of rows deleted (conversions don't count).
 */
export async function removeWatch(
	d1: D1Database,
	userId: number,
	target: WatchTarget,
): Promise<number> {
	const info = await resolveTarget(d1, target);

	if (target.targetType === "title") {
		const res = await d1
			.prepare(
				"DELETE FROM watch_logs WHERE user_id = ?1 AND target_type = 'title' AND target_id = ?2",
			)
			.bind(userId, target.targetId)
			.run();
		return res.meta.changes;
	}

	if (target.targetType === "season") {
		const [seasonLogs, episodeLogs] = await d1.batch([
			d1
				.prepare(
					"DELETE FROM watch_logs WHERE user_id = ?1 AND target_type = 'season' AND target_id = ?2",
				)
				.bind(userId, target.targetId),
			d1
				.prepare(
					`DELETE FROM watch_logs WHERE user_id = ?1 AND target_type = 'episode'
					AND target_id IN (SELECT id FROM episodes WHERE season_id = ?2)`,
				)
				.bind(userId, target.targetId),
		]);
		return (seasonLogs?.meta.changes ?? 0) + (episodeLogs?.meta.changes ?? 0);
	}

	// Episode. D1 runs a batch as one transaction, so the conversion is all-or-nothing.
	const results = await d1.batch([
		d1
			.prepare(
				`INSERT INTO watch_logs (user_id, target_type, target_id, watched_on, source, party_id, created_at)
				SELECT w.user_id, 'episode', e.id, w.watched_on, w.source, w.party_id, w.created_at
				FROM watch_logs w JOIN episodes e ON e.season_id = ?2 AND e.id != ?3
				WHERE w.user_id = ?1 AND w.target_type = 'season' AND w.target_id = ?2`,
			)
			.bind(userId, info.seasonId, target.targetId),
		d1
			.prepare(
				"DELETE FROM watch_logs WHERE user_id = ?1 AND target_type = 'season' AND target_id = ?2",
			)
			.bind(userId, info.seasonId),
		d1
			.prepare(
				"DELETE FROM watch_logs WHERE user_id = ?1 AND target_type = 'episode' AND target_id = ?2",
			)
			.bind(userId, target.targetId),
	]);
	return (results[1]?.meta.changes ?? 0) + (results[2]?.meta.changes ?? 0);
}

async function ownLog(d1: D1Database, userId: number, logId: number) {
	const row = await d1
		.prepare("SELECT id FROM watch_logs WHERE id = ?1 AND user_id = ?2")
		.bind(logId, userId)
		.first<{ id: number }>();
	if (!row) {
		throw new HTTPException(404, { message: "Watch not found" });
	}
}

export async function setWatchDate(
	d1: D1Database,
	userId: number,
	logId: number,
	watchedOn: string | null,
): Promise<void> {
	await ownLog(d1, userId, logId);
	if (watchedOn !== null && watchedOn > latestWatchDate()) {
		throw new HTTPException(400, { message: "The watch date can't be in the future" });
	}
	await d1
		.prepare("UPDATE watch_logs SET watched_on = ?1 WHERE id = ?2")
		.bind(watchedOn, logId)
		.run();
}

/** Deletes one watch (e.g. a rewatch logged by mistake). */
export async function deleteWatch(d1: D1Database, userId: number, logId: number): Promise<void> {
	await ownLog(d1, userId, logId);
	await d1.prepare("DELETE FROM watch_logs WHERE id = ?1").bind(logId).run();
}
