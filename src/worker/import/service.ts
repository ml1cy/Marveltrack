import { and, asc, eq, getTableColumns, inArray, isNull, sql } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import type { ImportRow, ImportRowStatus, ImportSummary } from "../../shared/api.ts";
import type { Db } from "../db/client.ts";
import { episodes, importRows, seasons, titles, users, watchLogs } from "../db/schema.ts";
import { decide, scoreCandidates } from "./matcher.ts";
import { SEED_LIST, sagaForPhase } from "./seed-list.ts";
import type { Tmdb } from "./tmdb.ts";

// Batches stay small so each request fits the Workers subrequest limit.
export const MATCH_BATCH = 8;
export const COMMIT_BATCH = 4;
// D1 allows at most 100 bound parameters per statement.
const MAX_PARAMS = 100;

export async function ensureImportRows(db: Db): Promise<void> {
	const [existing] = await db.select({ n: sql<number>`count(*)` }).from(importRows);
	if (existing && existing.n > 0) {
		return;
	}
	const rows = SEED_LIST.map((r) => ({
		rowNo: r.no,
		name: r.name,
		kind: r.kind,
		franchise: r.franchise,
		year: r.year,
		upcoming: r.upcoming ?? false,
		seenBy: r.seen,
		tmdbType: r.tmdbType,
	}));
	await insertChunked(db, importRows, rows);
}

export async function getSummary(db: Db, tmdbConfigured: boolean): Promise<ImportSummary> {
	await ensureImportRows(db);
	const rows: Array<ImportRow> = await db.select().from(importRows).orderBy(asc(importRows.rowNo));
	const counts: Record<ImportRowStatus, number> = {
		pending: 0,
		matched: 0,
		needs_review: 0,
		confirmed: 0,
		no_match: 0,
		committed: 0,
	};
	for (const r of rows) {
		counts[r.status]++;
	}
	return { rows, counts, tmdbConfigured };
}

export async function runMatchBatch(db: Db, tmdb: Tmdb) {
	const batch = await db
		.select()
		.from(importRows)
		.where(eq(importRows.status, "pending"))
		.orderBy(asc(importRows.rowNo))
		.limit(MATCH_BATCH);

	for (const row of batch) {
		const seed = SEED_LIST.find((s) => s.no === row.rowNo);
		const query = seed?.query ?? row.name;
		let results = await tmdb.search(row.tmdbType, query, row.year ?? undefined);
		if (results.length === 0) {
			results = await tmdb.search(row.tmdbType, query);
		}
		const candidates = scoreCandidates([row.name, query], row.year, results);
		const decision = decide(row, candidates);
		await db
			.update(importRows)
			.set({
				candidates,
				status: decision.status,
				tmdbId: decision.tmdbId,
				confidence: decision.confidence,
				note: decision.note,
			})
			.where(eq(importRows.rowNo, row.rowNo));
	}
	return { processed: batch.length, remaining: await countWhere(db, ["pending"]) };
}

/** Without a TMDB key: import every unmatched row from the list alone. */
export async function skipMatching(db: Db) {
	await db
		.update(importRows)
		.set({ status: "no_match", note: "Imported without TMDB data" })
		.where(eq(importRows.status, "pending"));
}

export async function resetUncommitted(db: Db) {
	await db
		.update(importRows)
		.set({ status: "pending", tmdbId: null, confidence: null, candidates: null, note: null })
		.where(isNull(importRows.titleId));
}

export async function unresolvedCount(db: Db) {
	return countWhere(db, ["pending", "needs_review"]);
}

export async function runCommitBatch(db: Db, tmdb: Tmdb | null, today: string) {
	const batch = await db
		.select()
		.from(importRows)
		.where(
			and(
				inArray(importRows.status, ["matched", "confirmed", "no_match"]),
				isNull(importRows.titleId),
			),
		)
		.orderBy(asc(importRows.rowNo))
		.limit(COMMIT_BATCH);

	const members = await db
		.select({ id: users.id, code: users.importCode })
		.from(users)
		.where(sql`${users.importCode} IS NOT NULL`);
	const memberByCode = new Map(members.map((m) => [m.code, m.id]));

	for (const row of batch) {
		await commitRow(db, tmdb, row, memberByCode, today);
	}
	const remaining = await countWhere(db, ["matched", "confirmed", "no_match"]);
	return { processed: batch.length, remaining };
}

type ImportRowRecord = typeof importRows.$inferSelect;

type SeasonData = {
	number: number;
	name: string | null;
	releaseDate: string | null;
	episodeCount: number | null;
	episodes: Array<{
		number: number;
		name: string | null;
		airDate: string | null;
		runtimeMin: number | null;
	}>;
};

async function commitRow(
	db: Db,
	tmdb: Tmdb | null,
	row: ImportRowRecord,
	memberByCode: Map<string | null, number>,
	today: string,
) {
	const seed = SEED_LIST.find((s) => s.no === row.rowNo);
	const tmdbId = row.status === "no_match" ? null : row.tmdbId;
	const useTmdb = tmdb !== null && tmdbId !== null;
	let releaseDate: string | null = null;
	let runtimeMin: number | null = null;
	let posterPath: string | null = null;
	let overview: string | null = null;
	let seasonData: Array<SeasonData> = [];

	if (tmdb && tmdbId && row.tmdbType === "movie") {
		const m = await tmdb.movie(tmdbId);
		releaseDate = m.release_date || null;
		runtimeMin = m.runtime || null;
		posterPath = m.poster_path;
		overview = m.overview || null;
	} else if (tmdb && tmdbId) {
		const t = await tmdb.tv(tmdbId);
		releaseDate = t.first_air_date || null;
		posterPath = t.poster_path;
		overview = t.overview || null;
		const fallbackRuntime = t.episode_run_time[0] ?? null;
		for (const s of t.seasons.filter((s) => s.season_number > 0)) {
			const detail = await tmdb.season(t.id, s.season_number);
			seasonData.push({
				number: s.season_number,
				name: s.name,
				releaseDate: s.air_date,
				episodeCount: s.episode_count,
				episodes: detail.episodes.map((e) => ({
					number: e.episode_number,
					name: e.name,
					airDate: e.air_date,
					runtimeMin: e.runtime ?? fallbackRuntime,
				})),
			});
		}
	}
	if (row.kind === "show" && !seasonData.some((s) => s.number === 1)) {
		// The list's position is each show's first season.
		seasonData = [
			{ number: 1, name: "Season 1", releaseDate, episodeCount: null, episodes: [] },
			...seasonData,
		];
	}

	const upcoming = row.upcoming || (releaseDate !== null && releaseDate > today);
	const slug = await uniqueSlug(db, row.name, row.year);
	const [title] = await db
		.insert(titles)
		.values({
			tmdbId: useTmdb ? tmdbId : null,
			tmdbType: useTmdb ? row.tmdbType : null,
			kind: row.kind,
			name: row.name,
			slug,
			franchise: row.franchise,
			saga: row.franchise === "MCU" ? sagaForPhase(seed?.phase) : null,
			phase: row.franchise === "MCU" ? (seed?.phase ?? null) : null,
			releaseDate,
			runtimeMin,
			posterPath,
			overview,
			releaseOrder: row.rowNo,
			chronoOrder: row.chronoOrder ?? row.rowNo,
			status: upcoming ? "upcoming" : "released",
		})
		.returning({ id: titles.id });
	if (!title) {
		throw new Error("title insert failed");
	}

	try {
		let seasonOneId: number | null = null;
		for (const [i, s] of seasonData.entries()) {
			const [season] = await db
				.insert(seasons)
				.values({
					titleId: title.id,
					number: s.number,
					name: s.name,
					releaseDate: s.releaseDate,
					episodeCount: s.episodeCount ?? (s.episodes.length || null),
					listOrder: i + 1,
				})
				.returning({ id: seasons.id });
			if (!season) {
				throw new Error("season insert failed");
			}
			if (s.number === 1) {
				seasonOneId = season.id;
			}
			await insertChunked(
				db,
				episodes,
				s.episodes.map((e) => ({ seasonId: season.id, ...e })),
			);
		}

		// Imported history: one undated log per member letter (Season 1 for shows).
		if (row.kind === "show" && seasonOneId === null) {
			throw new Error("show has no Season 1");
		}
		const target =
			row.kind === "show" && seasonOneId !== null
				? { targetType: "season" as const, targetId: seasonOneId }
				: { targetType: "title" as const, targetId: title.id };
		const logs: Array<typeof watchLogs.$inferInsert> = [];
		for (const code of new Set(row.seenBy)) {
			const userId = memberByCode.get(code);
			if (userId !== undefined) {
				logs.push({ userId, ...target, watchedOn: null, source: "import" });
			}
		}
		await insertChunked(db, watchLogs, logs);

		await db
			.update(importRows)
			.set({ status: "committed", titleId: title.id })
			.where(eq(importRows.rowNo, row.rowNo));
	} catch (error) {
		// Leave the row uncommitted and remove the partial title so a retry starts clean.
		const seasonIds = (
			await db.select({ id: seasons.id }).from(seasons).where(eq(seasons.titleId, title.id))
		).map((s) => s.id);
		if (seasonIds.length) {
			await db
				.delete(watchLogs)
				.where(and(eq(watchLogs.targetType, "season"), inArray(watchLogs.targetId, seasonIds)));
		}
		await db
			.delete(watchLogs)
			.where(and(eq(watchLogs.targetType, "title"), eq(watchLogs.targetId, title.id)));
		await db.delete(titles).where(eq(titles.id, title.id));
		throw error;
	}
}

export function slugify(name: string): string {
	return name
		.toLowerCase()
		.normalize("NFKD")
		.replaceAll(/[\u0300-\u036f]/g, "")
		.replaceAll("&", " and ")
		.replaceAll(/[^a-z0-9]+/g, "-")
		.replaceAll(/^-+|-+$/g, "");
}

export async function uniqueSlug(db: Db, name: string, year: number | null): Promise<string> {
	const base = slugify(name) || "title";
	const options = [base, year ? `${base}-${year}` : null].filter((s): s is string => !!s);
	for (let n = 2; options.length < 10; n++) {
		options.push(`${base}-${n}`);
	}
	const taken = new Set(
		(await db.select({ slug: titles.slug }).from(titles).where(inArray(titles.slug, options))).map(
			(t) => t.slug,
		),
	);
	const free = options.find((s) => !taken.has(s));
	if (!free) {
		throw new Error("no free slug");
	}
	return free;
}

async function countWhere(db: Db, statuses: Array<ImportRowStatus>) {
	const [r] = await db
		.select({ n: sql<number>`count(*)` })
		.from(importRows)
		.where(
			and(
				inArray(importRows.status, statuses),
				statuses.includes("committed") ? undefined : isNull(importRows.titleId),
			),
		);
	return r?.n ?? 0;
}

/** Multi-row insert split to respect D1's bound-parameter limit (defaults are bound too). */
async function insertChunked<T extends SQLiteTable>(
	db: Db,
	table: T,
	rows: Array<T["$inferInsert"]>,
) {
	if (rows.length === 0) {
		return;
	}
	const cols = Object.keys(getTableColumns(table)).length;
	const size = Math.max(1, Math.floor(MAX_PARAMS / cols));
	for (let i = 0; i < rows.length; i += size) {
		await db.insert(table).values(rows.slice(i, i + size));
	}
}
