import { activeGroup, circleAudience } from "../groups/scope.ts";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { GroupTierList, TierList } from "../../shared/api.ts";
import { opinionTargetSchema, ratingSchema, saveTiersSchema } from "../../shared/schemas.ts";
import { requireUser } from "../auth/session.ts";
import type { AppEnv } from "../env.ts";
import { parseBody } from "../lib/http.ts";
import {
	byRelease,
	deleteRating,
	itemIndex,
	loadCatalogRecords,
	loadTierEntries,
	saveRating,
	saveTiers,
	targetKey,
	watchedKeys,
} from "../opinions/service.ts";
import { MIN_GROUP_PLACEMENTS, groupTiers } from "../opinions/tiers.ts";
import { findMember, loadMembers } from "../watch/load.ts";

// Mounted at the API root (see catalog.ts): requireUser goes on each route.
export const opinionRoutes = new Hono<AppEnv>();

const viewer = (c: { var: AppEnv["Variables"] }) => {
	if (!c.var.user) {
		throw new HTTPException(401, { message: "Sign in first" });
	}
	return c.var.user;
};

opinionRoutes.put("/ratings", requireUser, async (c) => {
	const body = await parseBody(c, ratingSchema);
	c.set("touched", [viewer(c).id]);
	await saveRating(c.env.DB, viewer(c).id, body);
	return c.json({ ok: true });
});

opinionRoutes.post("/ratings/remove", requireUser, async (c) => {
	const target = await parseBody(c, opinionTargetSchema);
	return c.json({ removed: await deleteRating(c.env.DB, viewer(c).id, target) });
});

opinionRoutes.put("/tiers", requireUser, async (c) => {
	const { entries } = await parseBody(c, saveTiersSchema);
	await saveTiers(c.env.DB, viewer(c).id, entries);
	return c.json({ ok: true });
});

opinionRoutes.get("/group-tiers", requireUser, async (c) => {
	const d1 = c.env.DB;
	// The active group's tier list.
	const audience = { group: activeGroup(c).id };
	const [members, catalog, entries] = await Promise.all([
		loadMembers(d1, audience),
		loadCatalogRecords(d1),
		loadTierEntries(d1, audience),
	]);
	const items = itemIndex(catalog);
	return c.json<GroupTierList>({
		members,
		minPlacements: MIN_GROUP_PLACEMENTS,
		items: groupTiers(entries).flatMap((g) => {
			const item = items.get(targetKey(g));
			return item ? [{ ...item, ...g }] : [];
		}),
	});
});

opinionRoutes.get("/tiers/:user", requireUser, async (c) => {
	const d1 = c.env.DB;
	// Anyone in your circle; strangers are 404.
	const member = findMember(await loadMembers(d1, circleAudience(c)), c.req.param("user"));
	if (!member) {
		throw new HTTPException(404, { message: "Member not found" });
	}
	const [catalog, entries] = await Promise.all([
		loadCatalogRecords(d1),
		loadTierEntries(d1, member.id),
	]);
	const items = itemIndex(catalog);
	const placed = entries.flatMap((e) => {
		const item = items.get(targetKey(e));
		return item ? [{ ...item, tier: e.tier }] : [];
	});

	let tray: TierList["tray"] = [];
	if (member.id === viewer(c).id) {
		const placedKeys = new Set(placed.map(targetKey));
		const watched = await watchedKeys(d1, member.id, catalog);
		tray = [...watched]
			.filter((k) => !placedKeys.has(k))
			.flatMap((k) => {
				const item = items.get(k);
				return item ? [item] : [];
			})
			.sort(byRelease);
	}
	return c.json<TierList>({ member, placed, tray });
});
