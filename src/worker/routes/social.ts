import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ActivityPage, Leaderboards } from "../../shared/api.ts";
import { isFranchise, isPeriod } from "../../shared/api.ts";
import { requireUser, currentUser } from "../auth/session.ts";
import type { AppEnv } from "../env.ts";
import { loadActivity, loadLeaderboards } from "../social/service.ts";
import { activeGroup, circleAudience } from "../groups/scope.ts";
import type { FeedScope } from "../social/service.ts";
import type { MemberRecord } from "../watch/load.ts";
import { findMember, loadMembers } from "../watch/load.ts";

// Mounted at the API root (see catalog.ts): requireUser goes on each route.
export const socialRoutes = new Hono<AppEnv>();

socialRoutes.get("/leaderboards", requireUser, async (c) => {
	const period = c.req.query("period") ?? "all";
	const franchise = c.req.query("franchise") ?? null;
	if (!isPeriod(period)) {
		throw new HTTPException(400, { message: "period must be all, year or month" });
	}
	if (franchise !== null && !isFranchise(franchise)) {
		throw new HTTPException(400, { message: "Unknown franchise" });
	}
	return c.json<Leaderboards>(
		await loadLeaderboards(c.env.DB, activeGroup(c).id, { period, franchise }),
	);
});

const ACTIVITY_PAGE_MAX = 50;

// The active group's feed; ?user= one person in your circle; ?scope=friends your friends'.
socialRoutes.get("/activity", requireUser, async (c) => {
	const d1 = c.env.DB;
	const me = currentUser(c);
	const before = Number(c.req.query("before"));
	const limit = Number(c.req.query("limit") ?? 20);
	const userKey = c.req.query("user");
	const friends = c.req.query("scope") === "friends";
	let members: Array<MemberRecord>;
	let scope: FeedScope;
	if (userKey || friends) {
		members = await loadMembers(d1, circleAudience(c));
		const member = userKey ? findMember(members, userKey) : undefined;
		if (userKey && !member) {
			throw new HTTPException(404, { message: "Member not found" });
		}
		scope = member
			? { user: member.id, viewerGroups: c.var.groups.map((g) => g.id) }
			: { friendsOf: me.id };
	} else {
		const group = activeGroup(c);
		members = await loadMembers(d1, { group: group.id });
		scope = { group: group.id };
	}
	const page = await loadActivity(d1, {
		before: Number.isInteger(before) && before > 0 ? before : undefined,
		scope,
		limit: Number.isInteger(limit) ? Math.min(Math.max(limit, 1), ACTIVITY_PAGE_MAX) : 20,
	});
	return c.json<ActivityPage>({ members, events: page.events, nextBefore: page.nextBefore });
});
