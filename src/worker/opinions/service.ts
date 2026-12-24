// Ratings, reviews and tier lists: loaders and mutations.
import type { Audience } from "../groups/scope.ts";
import { audienceSql } from "../groups/scope.ts";
import { HTTPException } from "hono/http-exception";
import type { OpinionTarget, RatingSummary, Review, Tier, TierItem } from "../../shared/api.ts";
import { TIERS } from "../../shared/api.ts";
import type { CatalogSeasonRecord, CatalogTitleRecord } from "../watch/load.ts";
import { loadLogs, loadSeasons, loadTitles, todayUtc } from "../watch/load.ts";
import { resolveTarget } from "../watch/service.ts";
import { emptyLogs, listUnits, watchedUnitKeys } from "../watch/stats.ts";
import { averageStars } from "./tiers.ts";

export const targetKey = (t: OpinionTarget) => `${t.targetType}:${t.targetId}`;

// ---------- Watched units ----------

export type Catalog = { titles: Array<CatalogTitleRecord>; seasons: Array<CatalogSeasonRecord> };

export async function loadCatalogRecords(d1: D1Database): Promise<Catalog> {
	const [titles, seasons] = await Promise.all([loadTitles(d1), loadSeasons(d1)]);
	return { titles, seasons };
}

/** Keys of everything a user has watched that can be rated or ranked. */
export async function watchedKeys(
	d1: D1Database,
	userId: number,
	catalog: Catalog,
): Promise<Set<string>> {
	const logs = (await loadLogs(d1, { userId })).get(userId) ?? emptyLogs();
	const units = listUnits(catalog.titles, catalog.seasons, todayUtc());
	return watchedUnitKeys(units, new Map(catalog.seasons.map((s) => [s.id, s])), logs);
}

/** Display info for every rankable unit, keyed like targetKey. */
const yearOf = (date: string | null): number | null => {
	const year = date ? Number(date.slice(0, 4)) : Number.NaN;
	return Number.isInteger(year) && year > 0 ? year : null;
};

export function itemIndex(catalog: Catalog): Map<string, TierItem> {
	const titles = new Map(catalog.titles.map((t) => [t.id, t]));
	const items = new Map<string, TierItem>();
	for (const t of catalog.titles) {
		if (t.kind !== "show") {
			items.set(`title:${t.id}`, {
				targetType: "title",
				targetId: t.id,
				slug: t.slug,
				name: t.shortName ?? t.name,
				seasonNumber: null,
				posterPath: t.posterPath,
				franchise: t.franchise,
				releaseOrder: t.releaseOrder,
				chronoOrder: t.chronoOrder ?? t.releaseOrder,
				year: yearOf(t.releaseDate),
			});
		}
	}
	for (const s of catalog.seasons) {
		const t = titles.get(s.titleId);
		if (t?.kind === "show") {
			items.set(`season:${s.id}`, {
				targetType: "season",
				targetId: s.id,
				slug: t.slug,
				name: t.shortName ?? t.name,
				seasonNumber: s.number,
				posterPath: t.posterPath,
				franchise: t.franchise,
				releaseOrder: t.releaseOrder,
				chronoOrder: t.chronoOrder ?? t.releaseOrder,
				year: yearOf(s.releaseDate ?? t.releaseDate),
			});
		}
	}
	return items;
}

export const byRelease = (a: TierItem, b: TierItem) =>
	a.releaseOrder - b.releaseOrder || (a.seasonNumber ?? 0) - (b.seasonNumber ?? 0);

// ---------- Ratings ----------

/** Rates (and optionally reviews) something the user has watched. Creates or replaces. */
export async function saveRating(
	d1: D1Database,
	userId: number,
	input: OpinionTarget & { stars: number; review?: string | null; hasSpoilers?: boolean },
): Promise<void> {
	const info = await resolveTarget(d1, input);
	if (input.targetType === "title" && info.kind === "show") {
		throw new HTTPException(400, { message: "Rate a show by season" });
	}
	const catalog = { titles: await loadTitles(d1), seasons: await loadSeasons(d1, info.titleId) };
	if (!(await watchedKeys(d1, userId, catalog)).has(targetKey(input))) {
		throw new HTTPException(400, { message: "Log a watch before rating it" });
	}

	const review = input.review?.trim() || null;
	const hasSpoilers = review !== null && input.hasSpoilers === true;
	const previous = await d1
		.prepare(
			"SELECT review FROM ratings WHERE user_id = ?1 AND target_type = ?2 AND target_id = ?3",
		)
		.bind(userId, input.targetType, input.targetId)
		.first<{ review: string | null }>();
	// Feed events: first rating, or a review added to a rating. Never the review text itself.
	const event = !previous
		? review
			? "reviewed"
			: "rated"
		: !previous.review && review
			? "reviewed"
			: null;

	const statements = [
		d1
			.prepare(
				`INSERT INTO ratings (user_id, target_type, target_id, stars, review, has_spoilers, updated_at)
				VALUES (?1, ?2, ?3, ?4, ?5, ?6, unixepoch('subsec') * 1000)
				ON CONFLICT (user_id, target_type, target_id) DO UPDATE SET stars = excluded.stars,
					review = excluded.review, has_spoilers = excluded.has_spoilers, updated_at = excluded.updated_at`,
			)
			.bind(userId, input.targetType, input.targetId, input.stars, review, hasSpoilers ? 1 : 0),
	];
	if (event) {
		statements.push(
			d1
				.prepare(
					"INSERT INTO activity (user_id, type, target_type, target_id, payload) VALUES (?1, ?2, ?3, ?4, ?5)",
				)
				.bind(
					userId,
					event,
					input.targetType,
					input.targetId,
					JSON.stringify({ stars: input.stars, hasSpoilers }),
				),
		);
	}
	await d1.batch(statements);
}

export async function deleteRating(
	d1: D1Database,
	userId: number,
	target: OpinionTarget,
): Promise<boolean> {
	const res = await d1
		.prepare("DELETE FROM ratings WHERE user_id = ?1 AND target_type = ?2 AND target_id = ?3")
		.bind(userId, target.targetType, target.targetId)
		.run();
	return res.meta.changes > 0;
}

type RatingRow = Review & OpinionTarget & { hasSpoilers: number | boolean };

/** Ratings for a title and its seasons, grouped by targetKey, newest first. */
/** Ratings and reviews of a title and its seasons by the people in an audience. */
export async function loadTitleRatings(
	d1: D1Database,
	titleId: number,
	audience: Audience,
): Promise<Map<string, Array<Review>>> {
	const a = audienceSql(audience, 2);
	const { results } = await d1
		.prepare(
			`SELECT user_id AS userId, target_type AS targetType, target_id AS targetId, stars, review,
				has_spoilers AS hasSpoilers, updated_at AS updatedAt
			FROM ratings WHERE ((target_type = 'title' AND target_id = ?1)
				OR (target_type = 'season' AND target_id IN (SELECT id FROM seasons WHERE title_id = ?1)))
				AND user_id IN ${a.sql}
			ORDER BY updated_at DESC`,
		)
		.bind(titleId, ...a.binds)
		.all<RatingRow>();
	const out = new Map<string, Array<Review>>();
	for (const r of results) {
		const key = targetKey(r);
		const list = out.get(key) ?? [];
		list.push({
			userId: r.userId,
			stars: r.stars,
			review: r.review,
			hasSpoilers: Boolean(r.hasSpoilers),
			updatedAt: r.updatedAt,
		});
		out.set(key, list);
	}
	return out;
}

export function ratingSummary(
	reviews: Array<Review>,
	viewerId: number,
	viewerWatched: boolean,
): RatingSummary {
	return {
		average: averageStars(reviews.map((r) => r.stars)),
		count: reviews.length,
		viewerWatched,
		mine: reviews.find((r) => r.userId === viewerId) ?? null,
		reviews,
	};
}

// ---------- Tier lists ----------

const tierIndex = (t: Tier) => TIERS.indexOf(t);

type EntryRow = OpinionTarget & { userId: number; tier: Tier; position: number };

/** Tier placements of one person, or of everyone in an audience (the group tier list). */
export async function loadTierEntries(
	d1: D1Database,
	who: number | Audience,
): Promise<Array<EntryRow>> {
	const a = audienceSql(typeof who === "number" ? { ids: [who] } : who, 1);
	const { results } = await d1
		.prepare(
			`SELECT user_id AS userId, target_type AS targetType, target_id AS targetId, tier, position
			FROM tier_entries WHERE user_id IN ${a.sql}`,
		)
		.bind(...a.binds)
		.all<EntryRow>();
	return results.sort(
		(a, b) =>
			a.userId - b.userId || tierIndex(a.tier) - tierIndex(b.tier) || a.position - b.position,
	);
}

const TIER_ROW_PARAMS = 5;
const ROWS_PER_INSERT = Math.floor(100 / TIER_ROW_PARAMS);

/**
 * Replaces a user's tier list. New placements must be things they've watched; items already
 * placed may stay even if their watches were since removed.
 */
export async function saveTiers(
	d1: D1Database,
	userId: number,
	entries: Array<OpinionTarget & { tier: Tier }>,
): Promise<void> {
	const keys = entries.map(targetKey);
	if (new Set(keys).size !== keys.length) {
		throw new HTTPException(400, { message: "An item can only be placed once" });
	}
	const existing = new Set((await loadTierEntries(d1, userId)).map(targetKey));
	const watched = await watchedKeys(d1, userId, await loadCatalogRecords(d1));
	const invalid = entries.find((e) => !existing.has(targetKey(e)) && !watched.has(targetKey(e)));
	if (invalid) {
		throw new HTTPException(400, { message: "Only things you've watched can be placed" });
	}

	const positions = new Map<Tier, number>();
	const rows = entries.map((e) => {
		const position = positions.get(e.tier) ?? 0;
		positions.set(e.tier, position + 1);
		return [userId, e.targetType, e.targetId, e.tier, position] as const;
	});
	const statements = [d1.prepare("DELETE FROM tier_entries WHERE user_id = ?1").bind(userId)];
	for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
		const chunk = rows.slice(i, i + ROWS_PER_INSERT);
		statements.push(
			d1
				.prepare(
					`INSERT INTO tier_entries (user_id, target_type, target_id, tier, position) VALUES ${chunk
						.map(() => "(?, ?, ?, ?, ?)")
						.join(", ")}`,
				)
				.bind(...chunk.flat()),
		);
	}
	// One batch = one transaction: the list is never left half-written.
	await d1.batch(statements);
}
