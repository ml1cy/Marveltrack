import type { ImportCandidate } from "../../shared/api.ts";
import type { TmdbSearchResult } from "./tmdb.ts";

export const AUTO_MATCH_SCORE = 85;
export const AUTO_MATCH_MARGIN = 10;

export function normalizeTitle(s: string): string {
	return s
		.toLowerCase()
		.normalize("NFKD")
		.replaceAll(/[\u0300-\u036f]/g, "")
		.replaceAll("(netflix)", "")
		.replace(/^marvel(?:'s|s)?\s+/, "")
		.replace(/^(?:marvel )?one-shot:\s*/, "")
		.replaceAll("&", " and ")
		.replaceAll(/\bvol(?:ume)?\.?\s*/g, "vol ")
		.replaceAll(/[^a-z0-9]+/g, " ")
		.trim()
		.replaceAll(/\s+/g, " ");
}

/** Sørensen–Dice similarity over character bigrams (0–1). */
export function similarity(a: string, b: string): number {
	const x = normalizeTitle(a);
	const y = normalizeTitle(b);
	if (x === y) {
		return 1;
	}
	if (x.length < 2 || y.length < 2) {
		return 0;
	}
	const grams = new Map<string, number>();
	for (let i = 0; i < x.length - 1; i++) {
		const g = x.slice(i, i + 2);
		grams.set(g, (grams.get(g) ?? 0) + 1);
	}
	let overlap = 0;
	for (let i = 0; i < y.length - 1; i++) {
		const g = y.slice(i, i + 2);
		const n = grams.get(g) ?? 0;
		if (n > 0) {
			grams.set(g, n - 1);
			overlap++;
		}
	}
	return (2 * overlap) / (x.length - 1 + (y.length - 1));
}

function yearScore(expected: number | null, date: string | null): number {
	if (!expected || !date) {
		return 0.5;
	}
	const diff = Math.abs(Number(date.slice(0, 4)) - expected);
	return diff === 0 ? 1 : diff === 1 ? 0.6 : 0;
}

export function scoreCandidates(
	names: Array<string>,
	year: number | null,
	results: Array<TmdbSearchResult>,
): Array<ImportCandidate> {
	return (
		results
			.slice(0, 8)
			.map((r) => {
				const name = r.title ?? r.name ?? "";
				const date = (r.release_date ?? r.first_air_date) || null;
				const sim = Math.max(...names.map((n) => similarity(n, name)));
				const score = Math.round(100 * (0.7 * sim + 0.3 * yearScore(year, date)));
				return {
					id: r.id,
					name,
					date,
					posterPath: r.poster_path,
					overview: r.overview.length > 240 ? `${r.overview.slice(0, 237)}…` : r.overview,
					score,
				};
			})
			// Stable sort: ties keep TMDB's relevance order.
			.sort((a, b) => b.score - a.score)
	);
}

export type MatchDecision = {
	status: "matched" | "needs_review";
	tmdbId: number | null;
	confidence: number | null;
	note: string | null;
};

/**
 * Auto-accept only confident, unambiguous matches for ordinary movies and shows.
 * One-Shots, specials, recent and upcoming titles always go to review.
 */
export function decide(
	row: { kind: string; year: number | null; upcoming: boolean },
	candidates: Array<ImportCandidate>,
): MatchDecision {
	const [top, second] = candidates;
	if (!top) {
		return { status: "needs_review", tmdbId: null, confidence: null, note: "No TMDB results" };
	}
	const reasons: Array<string> = [];
	if (row.kind === "one_shot" || row.kind === "special") {
		reasons.push(`${row.kind.replace("_", "-")}s are always reviewed`);
	}
	if (row.upcoming || (row.year ?? 0) >= 2025) {
		reasons.push("recent or upcoming title");
	}
	if (top.score < AUTO_MATCH_SCORE) {
		reasons.push("low confidence");
	}
	if (second && top.score - second.score < AUTO_MATCH_MARGIN) {
		reasons.push("close alternatives");
	}
	return {
		status: reasons.length === 0 ? "matched" : "needs_review",
		tmdbId: top.id,
		confidence: top.score,
		note: reasons.length ? reasons.join("; ") : null,
	};
}
