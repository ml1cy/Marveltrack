// "What should we watch?": ranks things for the people watching tonight. Pure, so it's easy to
// test; the route loads the rows.
//
// New to us: things at least one of them hasn't seen, ranked mostly by how many haven't, then by
// what the crew thought of it (everyone's ratings, absent members included, shrunk toward the
// crew's overall average so one rave doesn't win outright), with nudges for the group queue,
// their own lists, and the next season of a show they're all on. A season some of them can't
// follow yet (they haven't seen the one before) is pushed down.
// Rewatch: things all of them have seen, ranked by what they themselves rated it.

import type { CatalogItem, PickKind, PickMode, PickResult } from "../../shared/api.ts";

export type PickItem = CatalogItem & { minutes: number | null };
export type PickRating = { userId: number; key: string; stars: number };

export type PickInput = {
	items: Array<PickItem>;
	present: Array<number>;
	ratings: Array<PickRating>;
	queue: Set<string>;
	// Personal list keys by owner.
	lists: Map<number, Set<string>>;
	mode: PickMode;
	kind: PickKind;
	franchise: string | null;
	maxMinutes: number | null;
};

export const PICK_LIMIT = 24;
// Ratings are stored 1-10; with none at all, assume 3.5 stars.
const DEFAULT_PRIOR = 7;
// How many "average" ratings every item starts with.
const PRIOR_WEIGHT = 2;

const keyOf = (i: Pick<CatalogItem, "targetType" | "targetId">) => `${i.targetType}:${i.targetId}`;
const round = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places;

// The highest rating, worth quoting ("Lucas gave it 4.5 ★").
function topRater(rows: Array<PickRating>): { userId: number; stars: number } | null {
	let best: PickRating | null = null;
	for (const r of rows) {
		if (!best || r.stars > best.stars || (r.stars === best.stars && r.userId < best.userId)) {
			best = r;
		}
	}
	return best ? { userId: best.userId, stars: best.stars } : null;
}

export function pickItems(input: PickInput): Array<PickResult> {
	const present = new Set(input.present);
	const byKey = Map.groupBy(input.ratings, (r) => r.key);
	const prior =
		input.ratings.length === 0
			? DEFAULT_PRIOR
			: input.ratings.reduce((n, r) => n + r.stars, 0) / input.ratings.length;
	// Seasons of the same show, to find the one before.
	const seasonsByShow = new Map<string, Map<number, PickItem>>();
	for (const i of input.items) {
		if (i.targetType === "season" && i.seasonNumber !== null) {
			const show = seasonsByShow.get(i.slug) ?? new Map<number, PickItem>();
			show.set(i.seasonNumber, i);
			seasonsByShow.set(i.slug, show);
		}
	}

	const results: Array<PickResult> = [];
	for (const item of input.items) {
		if (!item.released) {
			continue;
		}
		if (input.kind === "movies" && item.targetType === "season") {
			continue;
		}
		if (input.kind === "seasons" && item.targetType !== "season") {
			continue;
		}
		if (input.franchise && item.franchise !== input.franchise) {
			continue;
		}
		if (input.maxMinutes !== null && item.minutes !== null && item.minutes > input.maxMinutes) {
			continue;
		}
		const seenBy = input.present.filter((id) => item.seenBy.includes(id));
		const unseenBy = input.present.filter((id) => !item.seenBy.includes(id));
		if (input.mode === "fresh" ? unseenBy.length === 0 : unseenBy.length > 0) {
			continue;
		}

		const key = keyOf(item);
		const rows = byKey.get(key) ?? [];
		const sum = rows.reduce((n, r) => n + r.stars, 0);
		const shrunk = (sum + prior * PRIOR_WEIGHT) / (rows.length + PRIOR_WEIGHT);
		const theirs = rows.filter((r) => present.has(r.userId));
		const theirAverage =
			theirs.length === 0 ? null : theirs.reduce((n, r) => n + r.stars, 0) / theirs.length;
		const onQueue = input.queue.has(key);
		const listedBy = input.present.filter((id) => input.lists.get(id)?.has(key));

		// A later season: who hasn't seen it and hasn't seen the season before either.
		const previous =
			item.targetType === "season" && item.seasonNumber !== null && item.seasonNumber > 1
				? seasonsByShow.get(item.slug)?.get(item.seasonNumber - 1)
				: undefined;
		const needsEarlier = previous ? unseenBy.filter((id) => !previous.seenBy.includes(id)) : [];
		const nextSeason = previous !== undefined && unseenBy.length > 0 && needsEarlier.length === 0;

		let score: number;
		if (input.mode === "fresh") {
			score =
				// Someone who'd be lost (missed the season before) isn't seeing it fresh: they count against it.
				3 * ((unseenBy.length - needsEarlier.length) / input.present.length) +
				(shrunk - prior) / 2 +
				(onQueue ? 0.6 : 0) +
				0.4 * Math.min(2, listedBy.length) +
				(nextSeason ? 0.5 : 0) -
				2 * (needsEarlier.length / input.present.length);
		} else {
			score =
				((theirAverage ?? shrunk) - prior) / 2 +
				0.1 * theirs.length +
				(onQueue ? 0.3 : 0) +
				0.2 * Math.min(2, listedBy.length);
		}

		results.push({
			item,
			minutes: item.minutes,
			score: round(score),
			seenBy,
			unseenBy,
			rating:
				rows.length === 0 ? null : { average: round(sum / rows.length, 1), count: rows.length },
			theirRating:
				theirAverage === null ? null : { average: round(theirAverage, 1), count: theirs.length },
			// Highest first: the endorsement worth quoting.
			topRater: topRater(rows),
			onQueue,
			listedBy,
			nextSeason,
			needsEarlier,
		});
	}
	return results
		.sort((a, b) => b.score - a.score || a.item.releaseOrder - b.item.releaseOrder)
		.slice(0, PICK_LIMIT);
}
