// Loads what the picker needs and runs ./pick.ts.

import { HTTPException } from "hono/http-exception";
import type { Franchise, PickKind, PickMode, PickPage } from "../../shared/api.ts";
import { loadCatalogRecords } from "../opinions/service.ts";
import { loadMembers } from "../watch/load.ts";
import { pickItems } from "./pick.ts";
import { loadItems } from "./service.ts";

export async function loadPick(
	d1: D1Database,
	opts: {
		with: Array<number>;
		mode: PickMode;
		kind: PickKind;
		franchise?: Franchise;
		max?: number;
	},
): Promise<PickPage> {
	const members = await loadMembers(d1);
	const ids = new Set(members.map((m) => m.id));
	if (opts.with.some((id) => !ids.has(id))) {
		throw new HTTPException(400, { message: "Pick who's watching from the crew" });
	}
	const catalog = await loadCatalogRecords(d1);
	const [items, ratings, listed] = await Promise.all([
		loadItems(d1, catalog),
		d1
			.prepare(
				"SELECT user_id AS userId, target_type || ':' || target_id AS key, stars FROM ratings",
			)
			.all<{ userId: number; key: string; stars: number }>(),
		d1
			.prepare(
				`SELECT l.kind, l.owner_id AS ownerId, i.target_type || ':' || i.target_id AS key
				FROM list_items i JOIN lists l ON l.id = i.list_id`,
			)
			.all<{ kind: "group" | "personal"; ownerId: number | null; key: string }>(),
	]);

	const runtime = new Map(catalog.titles.map((t) => [t.id, t.runtimeMin]));
	const seasonMinutes = new Map(catalog.seasons.map((s) => [s.id, s.minutes]));
	const queue = new Set<string>();
	const lists = new Map<number, Set<string>>();
	for (const r of listed.results) {
		if (r.kind === "group") {
			queue.add(r.key);
		} else if (r.ownerId !== null) {
			const own = lists.get(r.ownerId) ?? new Set<string>();
			own.add(r.key);
			lists.set(r.ownerId, own);
		}
	}

	return {
		members,
		present: opts.with,
		results: pickItems({
			items: [...items.values()].map((i) => ({
				...i,
				// Seasons without episode rows have no known length.
				minutes:
					i.targetType === "season"
						? seasonMinutes.get(i.targetId) || null
						: (runtime.get(i.targetId) ?? null),
			})),
			present: opts.with,
			ratings: ratings.results,
			queue,
			lists,
			mode: opts.mode,
			kind: opts.kind,
			franchise: opts.franchise ?? null,
			maxMinutes: opts.max ?? null,
		}),
	};
}
