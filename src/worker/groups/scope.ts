// Who a request can see. The active group (picked in the header, sent as X-Group) scopes the
// shared things: queue, polls, parties, chat, feed, leaderboards, quizzes. A person's circle
// (everyone in any of their groups, plus their friends) decides whose profile, watches and
// reviews they can see at all. Everyone else is a stranger and hidden.

import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { GroupRole } from "../../shared/api.ts";
import type { AppEnv } from "../env.ts";

export type GroupCtx = { id: number; name: string; emoji: string; role: GroupRole };

/** Who a list of people is drawn from. */
export type Audience =
	| { group: number }
	| { circle: number }
	| { ids: ReadonlyArray<number> }
	// Everyone on the site: only for jobs like awarding badges, never for what a person sees.
	| { everyone: true };

/** SQL for the user ids in a group, with the group id bound at `p` (e.g. "?3"). */
export function groupIdsSql(p: string): string {
	return `(SELECT user_id FROM group_members WHERE group_id = ${p})`;
}

/** SQL for a person's circle: themselves, everyone in their groups, and their friends. */
export function circleIdsSql(p: string): string {
	return `(SELECT ${p} UNION SELECT gm2.user_id FROM group_members gm1
		JOIN group_members gm2 ON gm2.group_id = gm1.group_id WHERE gm1.user_id = ${p}
		UNION SELECT CASE WHEN f.user_low = ${p} THEN f.user_high ELSE f.user_low END
		FROM friendships f WHERE f.status = 'accepted' AND (f.user_low = ${p} OR f.user_high = ${p}))`;
}

/**
 * An audience as an SQL `IN (…)` operand plus its bind value, numbered from `next` (the next free
 * placeholder). Explicit id lists are inlined (they're validated integers).
 */
export function audienceSql(
	audience: Audience,
	next: number,
): { sql: string; binds: Array<number> } {
	if ("group" in audience) {
		return { sql: groupIdsSql(`?${next}`), binds: [audience.group] };
	}
	if ("circle" in audience) {
		return { sql: circleIdsSql(`?${next}`), binds: [audience.circle] };
	}
	if ("everyone" in audience) {
		return { sql: "(SELECT id FROM users)", binds: [] };
	}
	const ids = audience.ids.filter((id) => Number.isSafeInteger(id));
	return { sql: `(${ids.length ? ids.join(", ") : "NULL"})`, binds: [] };
}

export async function groupMemberIds(d1: D1Database, groupId: number): Promise<Array<number>> {
	const { results } = await d1
		.prepare("SELECT user_id AS id FROM group_members WHERE group_id = ?1 ORDER BY user_id")
		.bind(groupId)
		.all<{ id: number }>();
	return results.map((r) => r.id);
}

export async function circleIds(d1: D1Database, userId: number): Promise<Set<number>> {
	const { results } = await d1
		.prepare(`SELECT id FROM users WHERE id IN ${circleIdsSql("?1")}`)
		.bind(userId)
		.all<{ id: number }>();
	return new Set(results.map((r) => r.id));
}

/** True if `other` is the viewer, shares a group with them, or is their friend. */
export async function inCircle(d1: D1Database, viewerId: number, other: number): Promise<boolean> {
	if (viewerId === other) {
		return true;
	}
	const row = await d1
		.prepare(`SELECT 1 AS x WHERE ?2 IN ${circleIdsSql("?1")}`)
		.bind(viewerId, other)
		.first();
	return row !== null;
}

export async function loadMyGroups(d1: D1Database, userId: number): Promise<Array<GroupCtx>> {
	const { results } = await d1
		.prepare(
			`SELECT g.id, g.name, g.emoji, gm.role FROM group_members gm JOIN groups g ON g.id = gm.group_id
			WHERE gm.user_id = ?1 ORDER BY gm.joined_at, g.id`,
		)
		.bind(userId)
		.all<GroupCtx>();
	return results;
}

export const GROUP_HEADER = "X-Group";

/**
 * Loads the signed-in member's groups and picks the active one: the X-Group header if they're in
 * it, otherwise the group they joined first. Null when they're in no group.
 */
export const loadGroup: MiddlewareHandler<AppEnv> = async (c, next) => {
	c.set("groups", []);
	c.set("group", null);
	const user = c.var.user;
	if (user) {
		const groups = await loadMyGroups(c.env.DB, user.id);
		const asked = Number(c.req.header(GROUP_HEADER));
		c.set("groups", groups);
		c.set("group", groups.find((g) => g.id === asked) ?? groups[0] ?? null);
	}
	await next();
};

/** The active group, or a 409 the app shows as "join or start a group". */
export function activeGroup(c: { var: { group: GroupCtx | null } }): GroupCtx {
	const group = c.var.group;
	if (!group) {
		throw new HTTPException(409, {
			message: "You're not in a group yet. Start one or ask for an invite.",
		});
	}
	return group;
}

/** Group admins, and site admins, run a group. */
export function canRunGroup(
	c: { var: { user: { role: string } | null } },
	group: { role: GroupRole } | null,
): boolean {
	return c.var.user?.role === "admin" || group?.role === "admin";
}

/** The active group's members, or just the viewer when they're in no group. */
export function groupAudience(c: {
	var: { group: GroupCtx | null; user: { id: number } | null };
}): Audience {
	if (c.var.group) {
		return { group: c.var.group.id };
	}
	return { ids: c.var.user ? [c.var.user.id] : [] };
}

/** Everyone the viewer can see. */
export function circleAudience(c: { var: { user: { id: number } | null } }): Audience {
	return c.var.user ? { circle: c.var.user.id } : { ids: [] };
}
