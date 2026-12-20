// Linking catalog titles to TMDB: the auto-matcher for titles imported without TMDB, manual
// search and linking, and adding new titles straight from TMDB.

import type { AdminCatalogTitle, ImportCandidate, TmdbType } from "../../shared/api.ts";
import { decide, scoreCandidates } from "../import/matcher.ts";
import { SEED_LIST } from "../import/seed-list.ts";
import type { Tmdb } from "../import/tmdb.ts";
import { tmdbTypeFor } from "./rules.ts";

// Each title costs up to two searches; keep a batch well under the subrequest limit.
export const MATCH_BATCH = 8;

type MatchRow = {
	id: number;
	name: string;
	kind: string;
	status: "released" | "upcoming";
	releaseDate: string | null;
	rowNo: number | null;
	importYear: number | null;
	importType: TmdbType | null;
};

/** What to search for: the original list's TMDB query and year where the title came from it. */
function searchTerms(t: MatchRow) {
	const seed = t.rowNo === null ? undefined : SEED_LIST.find((s) => s.no === t.rowNo);
	const yearFromDate = t.releaseDate ? Number(t.releaseDate.slice(0, 4)) : null;
	return {
		type: t.importType ?? tmdbTypeFor(t.kind),
		query: seed?.query ?? t.name,
		names: [t.name, seed?.query ?? t.name],
		year: seed?.year ?? t.importYear ?? yearFromDate,
	};
}

export async function searchCandidates(
	tmdb: Tmdb,
	type: TmdbType,
	query: string,
	year: number | null,
	names: Array<string> = [query],
): Promise<Array<ImportCandidate>> {
	let results = await tmdb.search(type, query, year ?? undefined);
	if (results.length === 0 && year !== null) {
		results = await tmdb.search(type, query);
	}
	return scoreCandidates(names, year, results);
}

/** The title already linked to a TMDB entry, if any. */
async function linkedTo(d1: D1Database, type: TmdbType, id: number, except?: number) {
	return d1
		.prepare("SELECT id, name FROM titles WHERE tmdb_type = ?1 AND tmdb_id = ?2 AND id != ?3")
		.bind(type, id, except ?? 0)
		.first<{ id: number; name: string }>();
}

export class LinkError extends Error {}

/** Links a title to a TMDB entry and marks it due for a sync. */
export async function linkTitle(
	d1: D1Database,
	title: { id: number; kind: string },
	type: TmdbType,
	tmdbId: number,
): Promise<void> {
	if (tmdbTypeFor(title.kind) !== type) {
		throw new LinkError(
			title.kind === "show" ? "Shows link to TMDB TV entries" : "Link this to a TMDB movie",
		);
	}
	const other = await linkedTo(d1, type, tmdbId, title.id);
	if (other) {
		throw new LinkError(`That TMDB entry is already linked to ${other.name}`);
	}
	await d1.batch([
		d1
			.prepare(
				"UPDATE titles SET tmdb_type = ?2, tmdb_id = ?3, synced_at = NULL, sync_error = NULL WHERE id = ?1",
			)
			.bind(title.id, type, tmdbId),
		d1.prepare("DELETE FROM tmdb_matches WHERE title_id = ?1").bind(title.id),
	]);
}

/** Unlinks a title. Its data (seasons, episodes, dates) stays; streaming info goes. */
export async function unlinkTitle(d1: D1Database, id: number): Promise<void> {
	await d1.batch([
		d1
			.prepare(
				"UPDATE titles SET tmdb_type = NULL, tmdb_id = NULL, synced_at = NULL, sync_error = NULL WHERE id = ?1",
			)
			.bind(id),
		d1.prepare("DELETE FROM provider_cache WHERE title_id = ?1").bind(id),
	]);
}

const MATCH_COLUMNS = `t.id, t.name, t.kind, t.status, t.release_date AS releaseDate, r.row_no AS rowNo,
	r.year AS importYear, r.tmdb_type AS importType`;

/**
 * Tries the next unlinked titles the matcher hasn't looked at yet. Confident, unambiguous
 * matches link straight away (and get synced later); the rest keep their candidates for review.
 */
export async function autoMatchBatch(d1: D1Database, tmdb: Tmdb, now = Date.now()) {
	const { results } = await d1
		.prepare(
			`SELECT ${MATCH_COLUMNS} FROM titles t LEFT JOIN import_rows r ON r.title_id = t.id
			WHERE t.tmdb_id IS NULL AND t.id NOT IN (SELECT title_id FROM tmdb_matches)
			ORDER BY t.release_order LIMIT ?1`,
		)
		.bind(MATCH_BATCH)
		.all<MatchRow>();
	let linked = 0;
	for (const t of results) {
		const terms = searchTerms(t);
		const candidates = await searchCandidates(
			tmdb,
			terms.type,
			terms.query,
			terms.year,
			terms.names,
		);
		const decision = decide(
			{ kind: t.kind, year: terms.year, upcoming: t.status === "upcoming" },
			candidates,
		);
		let note = decision.note;
		if (decision.status === "matched" && decision.tmdbId !== null) {
			const other = await linkedTo(d1, terms.type, decision.tmdbId, t.id);
			if (!other) {
				await linkTitle(d1, t, terms.type, decision.tmdbId);
				linked++;
				continue;
			}
			note = `best match is already linked to ${other.name}`;
		}
		await d1
			.prepare(
				`INSERT INTO tmdb_matches (title_id, candidates, note, checked_at) VALUES (?1, ?2, ?3, ?4)
				ON CONFLICT (title_id) DO UPDATE SET candidates = excluded.candidates, note = excluded.note,
					checked_at = excluded.checked_at`,
			)
			.bind(t.id, JSON.stringify(candidates), note, now)
			.run();
	}
	const left = await d1
		.prepare(
			"SELECT COUNT(*) AS n FROM titles WHERE tmdb_id IS NULL AND id NOT IN (SELECT title_id FROM tmdb_matches)",
		)
		.first<{ n: number }>();
	return { processed: results.length, linked, remaining: left?.n ?? 0 };
}

/** Lets the matcher look at every unlinked title again. */
export async function resetMatches(d1: D1Database): Promise<void> {
	await d1.prepare("DELETE FROM tmdb_matches").run();
}

type CatalogRow = Omit<AdminCatalogTitle, "match"> & {
	candidates: string | null;
	note: string | null;
};

export async function loadAdminCatalog(d1: D1Database): Promise<Array<AdminCatalogTitle>> {
	const { results } = await d1
		.prepare(
			`SELECT t.id, t.slug, t.name, t.kind, t.franchise, t.release_date AS releaseDate, t.status,
				t.release_order AS releaseOrder, t.chrono_order AS chronoOrder, t.poster_path AS posterPath,
				t.tmdb_id AS tmdbId, t.tmdb_type AS tmdbType, t.synced_at AS syncedAt, t.sync_error AS syncError,
				(SELECT COUNT(*) FROM seasons s WHERE s.title_id = t.id) AS seasons,
				(SELECT COUNT(*) FROM episodes e JOIN seasons s ON s.id = e.season_id WHERE s.title_id = t.id) AS episodes,
				m.candidates, m.note
			FROM titles t LEFT JOIN tmdb_matches m ON m.title_id = t.id
			ORDER BY t.release_order, t.id`,
		)
		.all<CatalogRow>();
	return results.map(({ candidates, note, ...t }) => ({
		...t,
		match:
			t.tmdbId === null && candidates !== null
				? { candidates: parseCandidates(candidates), note }
				: null,
	}));
}

function parseCandidates(json: string): Array<ImportCandidate> {
	try {
		const value: unknown = JSON.parse(json);
		return Array.isArray(value) ? value.filter(isCandidate) : [];
	} catch {
		return [];
	}
}

function isCandidate(v: unknown): v is ImportCandidate {
	return (
		typeof v === "object" &&
		v !== null &&
		"id" in v &&
		typeof v.id === "number" &&
		"name" in v &&
		typeof v.name === "string" &&
		"score" in v &&
		typeof v.score === "number"
	);
}
