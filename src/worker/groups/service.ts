// Friend groups: creating and running them, members and roles, invite links, and asking friends
// to join. What a group scopes (queue, polls, chat…) lives with each feature; see ./scope.ts.

import { HTTPException } from "hono/http-exception";
import type {
	GroupDetail,
	GroupInviteLink,
	GroupMember,
	GroupRequest,
	GroupRole,
	GroupsPage,
	Member,
} from "../../shared/api.ts";
import { GROUP_LIMIT, GROUP_SIZE_MAX } from "../../shared/api.ts";
import { areFriends } from "../friends/service.ts";
import type { GroupCtx } from "./scope.ts";

/** Who's acting: id, site role and their groups. */
export type Actor = { id: number; role: "admin" | "member"; groups: ReadonlyArray<GroupCtx> };

type GroupRow = { id: number; name: string; emoji: string; createdAt: number };

const MEMBER_COLUMNS = `u.id, u.username, u.display_name AS displayName, u.emoji,
	u.avatar_url AS avatarUrl, u.role`;

type MemberRow = Omit<Member, "claimed">;
const toMember = (m: MemberRow): Member => ({ ...m, claimed: m.username !== null });

async function requireGroup(d1: D1Database, groupId: number): Promise<GroupRow> {
	const g = await d1
		.prepare("SELECT id, name, emoji, created_at AS createdAt FROM groups WHERE id = ?1")
		.bind(groupId)
		.first<GroupRow>();
	if (!g) {
		throw new HTTPException(404, { message: "Group not found" });
	}
	return g;
}

const roleIn = (actor: Actor, groupId: number): GroupRole | null =>
	actor.groups.find((g) => g.id === groupId)?.role ?? null;

/** A group the actor is in (site admins see any). 404 for everyone else. */
async function visibleGroup(d1: D1Database, actor: Actor, groupId: number) {
	const role = roleIn(actor, groupId);
	if (role === null && actor.role !== "admin") {
		throw new HTTPException(404, { message: "Group not found" });
	}
	return { group: await requireGroup(d1, groupId), role, member: role !== null };
}

/** Group admins (and site admins) only. */
async function adminGroup(d1: D1Database, actor: Actor, groupId: number) {
	const seen = await visibleGroup(d1, actor, groupId);
	if (seen.role !== "admin" && actor.role !== "admin") {
		throw new HTTPException(403, { message: "Only the group's admins can do that" });
	}
	return seen;
}

async function memberCount(d1: D1Database, groupId: number): Promise<number> {
	const r = await d1
		.prepare("SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?1")
		.bind(groupId)
		.first<{ n: number }>();
	return r?.n ?? 0;
}

async function groupCount(d1: D1Database, userId: number): Promise<number> {
	const r = await d1
		.prepare("SELECT COUNT(*) AS n FROM group_members WHERE user_id = ?1")
		.bind(userId)
		.first<{ n: number }>();
	return r?.n ?? 0;
}

/**
 * Statements that put someone in a group (if there's room for them and the group), clear any
 * request for it, and post that they joined. Guarded, so it's a no-op when they're already in.
 */
export function joinStatements(
	d1: D1Database,
	groupId: number,
	userId: number,
	role: GroupRole = "member",
	now = Date.now(),
): Array<D1PreparedStatement> {
	return [
		d1
			.prepare(
				`INSERT INTO activity (user_id, group_id, type, created_at)
				SELECT ?2, ?1, 'joined', ?3
				WHERE NOT EXISTS (SELECT 1 FROM group_members WHERE group_id = ?1 AND user_id = ?2)`,
			)
			.bind(groupId, userId, now),
		d1
			.prepare(
				`INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?1, ?2, ?3, ?4)
				ON CONFLICT DO NOTHING`,
			)
			.bind(groupId, userId, role, now),
		d1
			.prepare("DELETE FROM group_requests WHERE group_id = ?1 AND user_id = ?2")
			.bind(groupId, userId),
	];
}

/** Checks there's room: the group isn't full and the person isn't in too many groups. */
export async function checkRoom(d1: D1Database, groupId: number, userId: number): Promise<void> {
	const [size, theirs, already] = await Promise.all([
		memberCount(d1, groupId),
		groupCount(d1, userId),
		d1
			.prepare("SELECT 1 AS x FROM group_members WHERE group_id = ?1 AND user_id = ?2")
			.bind(groupId, userId)
			.first(),
	]);
	if (already) {
		throw new HTTPException(409, { message: "Already in the group" });
	}
	if (size >= GROUP_SIZE_MAX) {
		throw new HTTPException(409, { message: `A group can have up to ${GROUP_SIZE_MAX} people` });
	}
	if (theirs >= GROUP_LIMIT) {
		throw new HTTPException(409, { message: `Someone can be in up to ${GROUP_LIMIT} groups` });
	}
}

// ---------- Reading ----------

export async function loadGroups(d1: D1Database, actor: Actor): Promise<GroupsPage> {
	const [mine, asked, inviters] = await Promise.all([
		d1
			.prepare(
				`SELECT g.id, g.name, g.emoji, gm.role,
					(SELECT COUNT(*) FROM group_members x WHERE x.group_id = g.id) AS members
				FROM group_members gm JOIN groups g ON g.id = gm.group_id
				WHERE gm.user_id = ?1 ORDER BY gm.joined_at, g.id`,
			)
			.bind(actor.id)
			.all<{ id: number; name: string; emoji: string; role: GroupRole; members: number }>(),
		d1
			.prepare(
				`SELECT g.id, g.name, g.emoji, r.created_at AS createdAt,
					(SELECT COUNT(*) FROM group_members x WHERE x.group_id = g.id) AS members
				FROM group_requests r JOIN groups g ON g.id = r.group_id
				WHERE r.user_id = ?1 ORDER BY r.created_at DESC`,
			)
			.bind(actor.id)
			.all<{ id: number; name: string; emoji: string; createdAt: number; members: number }>(),
		d1
			.prepare(
				`SELECT r.group_id AS groupId, ${MEMBER_COLUMNS} FROM group_requests r
				JOIN users u ON u.id = r.invited_by WHERE r.user_id = ?1`,
			)
			.bind(actor.id)
			.all<MemberRow & { groupId: number }>(),
	]);
	const inviterOf = new Map(inviters.results.map(({ groupId, ...m }) => [groupId, toMember(m)]));
	const requests: Array<GroupRequest> = asked.results.map((g) => ({
		group: { id: g.id, name: g.name, emoji: g.emoji, members: g.members },
		invitedBy: inviterOf.get(g.id) ?? null,
		createdAt: g.createdAt,
	}));
	return { groups: mine.results, requests };
}

export async function loadGroup(
	d1: D1Database,
	actor: Actor,
	groupId: number,
	now = Date.now(),
): Promise<GroupDetail> {
	const { group, role, member } = await visibleGroup(d1, actor, groupId);
	const runs = role === "admin" || actor.role === "admin";
	const [members, invites, pending, friends] = await Promise.all([
		d1
			.prepare(
				`SELECT ${MEMBER_COLUMNS}, gm.role AS groupRole, gm.joined_at AS joinedAt
				FROM group_members gm JOIN users u ON u.id = gm.user_id
				WHERE gm.group_id = ?1 ORDER BY gm.role = 'admin' DESC, u.display_name COLLATE NOCASE, u.id`,
			)
			.bind(groupId)
			.all<MemberRow & { groupRole: GroupRole; joinedAt: number }>(),
		runs
			? d1
					.prepare(
						`SELECT id, display_name AS displayName, emoji, expires_at AS expiresAt FROM invites
						WHERE group_id = ?1 AND kind = 'invite' AND user_id IS NULL AND used_at IS NULL
							AND revoked_at IS NULL AND expires_at > ?2
						ORDER BY id DESC`,
					)
					.bind(groupId, now)
					.all<GroupInviteLink>()
			: { results: [] },
		runs
			? d1
					.prepare(
						`SELECT ${MEMBER_COLUMNS} FROM group_requests r JOIN users u ON u.id = r.user_id
						WHERE r.group_id = ?1 ORDER BY r.created_at`,
					)
					.bind(groupId)
					.all<MemberRow>()
			: { results: [] },
		// Friends of the viewer who aren't in the group and haven't been asked yet.
		runs
			? d1
					.prepare(
						`SELECT ${MEMBER_COLUMNS} FROM friendships f
						JOIN users u ON u.id = CASE WHEN f.user_low = ?2 THEN f.user_high ELSE f.user_low END
						WHERE f.status = 'accepted' AND (f.user_low = ?2 OR f.user_high = ?2)
							AND u.id NOT IN (SELECT user_id FROM group_members WHERE group_id = ?1)
							AND u.id NOT IN (SELECT user_id FROM group_requests WHERE group_id = ?1)
						ORDER BY u.display_name COLLATE NOCASE`,
					)
					.bind(groupId, actor.id)
					.all<MemberRow>()
			: { results: [] },
	]);
	return {
		group,
		role: role ?? "admin",
		member,
		members: members.results.map((m): GroupMember => ({
			...toMember(m),
			groupRole: m.groupRole,
			joinedAt: m.joinedAt,
		})),
		invites: invites.results,
		pending: pending.results.map(toMember),
		friendsToAdd: friends.results.map(toMember),
	};
}

// ---------- Changing ----------

export async function createGroup(
	d1: D1Database,
	actor: Actor,
	input: { name: string; emoji?: string },
	now = Date.now(),
): Promise<number> {
	if ((await groupCount(d1, actor.id)) >= GROUP_LIMIT) {
		throw new HTTPException(409, { message: `You can be in up to ${GROUP_LIMIT} groups` });
	}
	const row = await d1
		.prepare(
			"INSERT INTO groups (name, emoji, created_by, created_at) VALUES (?1, ?2, ?3, ?4) RETURNING id",
		)
		.bind(input.name.trim(), input.emoji ?? "🍿", actor.id, now)
		.first<{ id: number }>();
	if (!row) {
		throw new HTTPException(500, { message: "Couldn't make the group" });
	}
	await d1.batch(joinStatements(d1, row.id, actor.id, "admin", now));
	return row.id;
}

export async function editGroup(
	d1: D1Database,
	actor: Actor,
	groupId: number,
	input: { name?: string; emoji?: string },
): Promise<void> {
	await adminGroup(d1, actor, groupId);
	await d1
		.prepare(
			"UPDATE groups SET name = COALESCE(?2, name), emoji = COALESCE(?3, emoji) WHERE id = ?1",
		)
		.bind(groupId, input.name?.trim() ?? null, input.emoji ?? null)
		.run();
}

/** Everything a group owns goes with it. Watches logged at its parties stay with the people. */
function deleteStatements(d1: D1Database, groupId: number): Array<D1PreparedStatement> {
	const threads = [`crew:${groupId}`, `title:${groupId}:%`, `season:${groupId}:%`];
	return [
		d1
			.prepare(
				`DELETE FROM chat_reactions WHERE message_id IN (SELECT id FROM chat_messages
				WHERE thread = ?1 OR thread LIKE ?2 OR thread LIKE ?3)`,
			)
			.bind(...threads),
		d1
			.prepare("DELETE FROM chat_messages WHERE thread = ?1 OR thread LIKE ?2 OR thread LIKE ?3")
			.bind(...threads),
		d1
			.prepare("DELETE FROM chat_reads WHERE thread = ?1 OR thread LIKE ?2 OR thread LIKE ?3")
			.bind(...threads),
		d1
			.prepare("DELETE FROM settings WHERE key IN (?1, ?2, ?3)")
			.bind(
				`discord_webhook_url:${groupId}`,
				`discord_events:${groupId}`,
				`discord_cursor:${groupId}`,
			),
		// Lists, polls, parties, quiz games, activity, invites, members and requests cascade.
		d1.prepare("DELETE FROM groups WHERE id = ?1").bind(groupId),
	];
}

export async function deleteGroup(d1: D1Database, actor: Actor, groupId: number): Promise<void> {
	await adminGroup(d1, actor, groupId);
	await d1.batch(deleteStatements(d1, groupId));
}

async function adminCount(d1: D1Database, groupId: number, except: number): Promise<number> {
	const r = await d1
		.prepare(
			"SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?1 AND role = 'admin' AND user_id <> ?2",
		)
		.bind(groupId, except)
		.first<{ n: number }>();
	return r?.n ?? 0;
}

/** Leaving: the last person out deletes the group; the last admin has to hand over first. */
export async function leaveGroup(d1: D1Database, actor: Actor, groupId: number): Promise<void> {
	const role = roleIn(actor, groupId);
	if (role === null) {
		throw new HTTPException(404, { message: "Group not found" });
	}
	const size = await memberCount(d1, groupId);
	if (size <= 1) {
		await d1.batch(deleteStatements(d1, groupId));
		return;
	}
	if (role === "admin" && (await adminCount(d1, groupId, actor.id)) === 0) {
		throw new HTTPException(409, { message: "Make someone else an admin before you leave" });
	}
	await d1
		.prepare("DELETE FROM group_members WHERE group_id = ?1 AND user_id = ?2")
		.bind(groupId, actor.id)
		.run();
}

export async function setMemberRole(
	d1: D1Database,
	actor: Actor,
	groupId: number,
	userId: number,
	role: GroupRole,
): Promise<void> {
	await adminGroup(d1, actor, groupId);
	if (role === "member" && (await adminCount(d1, groupId, userId)) === 0) {
		throw new HTTPException(409, { message: "A group needs at least one admin" });
	}
	const done = await d1
		.prepare(
			"UPDATE group_members SET role = ?3 WHERE group_id = ?1 AND user_id = ?2 RETURNING user_id",
		)
		.bind(groupId, userId, role)
		.first();
	if (!done) {
		throw new HTTPException(404, { message: "They aren't in the group" });
	}
}

/** Admins remove members; another admin has to be made a member first. */
export async function removeMember(
	d1: D1Database,
	actor: Actor,
	groupId: number,
	userId: number,
): Promise<void> {
	await adminGroup(d1, actor, groupId);
	if (userId === actor.id) {
		throw new HTTPException(400, { message: "Leave the group instead" });
	}
	const target = await d1
		.prepare("SELECT role FROM group_members WHERE group_id = ?1 AND user_id = ?2")
		.bind(groupId, userId)
		.first<{ role: GroupRole }>();
	if (!target) {
		throw new HTTPException(404, { message: "They aren't in the group" });
	}
	if (target.role === "admin" && actor.role !== "admin") {
		throw new HTTPException(409, { message: "Make them a member first" });
	}
	await d1
		.prepare("DELETE FROM group_members WHERE group_id = ?1 AND user_id = ?2")
		.bind(groupId, userId)
		.run();
}

// ---------- Asking friends to join ----------

/** A group admin asks one of their friends to join. The friend accepts or declines. */
export async function askToJoin(
	d1: D1Database,
	actor: Actor,
	groupId: number,
	userId: number,
	now = Date.now(),
): Promise<void> {
	await adminGroup(d1, actor, groupId);
	if (!(await areFriends(d1, actor.id, userId))) {
		throw new HTTPException(403, {
			message: "You can add friends. Send anyone else an invite link.",
		});
	}
	await checkRoom(d1, groupId, userId);
	await d1
		.prepare(
			`INSERT INTO group_requests (group_id, user_id, invited_by, created_at) VALUES (?1, ?2, ?3, ?4)
			ON CONFLICT DO NOTHING`,
		)
		.bind(groupId, userId, actor.id, now)
		.run();
}

export async function cancelAsk(
	d1: D1Database,
	actor: Actor,
	groupId: number,
	userId: number,
): Promise<void> {
	await adminGroup(d1, actor, groupId);
	await d1
		.prepare("DELETE FROM group_requests WHERE group_id = ?1 AND user_id = ?2")
		.bind(groupId, userId)
		.run();
}

export async function answerAsk(
	d1: D1Database,
	actor: Actor,
	groupId: number,
	accept: boolean,
	now = Date.now(),
): Promise<void> {
	const asked = await d1
		.prepare("SELECT 1 AS x FROM group_requests WHERE group_id = ?1 AND user_id = ?2")
		.bind(groupId, actor.id)
		.first();
	if (!asked) {
		throw new HTTPException(404, { message: "That request is gone" });
	}
	if (!accept) {
		await d1
			.prepare("DELETE FROM group_requests WHERE group_id = ?1 AND user_id = ?2")
			.bind(groupId, actor.id)
			.run();
		return;
	}
	await checkRoom(d1, groupId, actor.id);
	await d1.batch(joinStatements(d1, groupId, actor.id, "member", now));
}

// ---------- Invite links ----------

/** Group admins make single-use links: new people sign up through them, members of the site join. */
export async function requireInviteRights(d1: D1Database, actor: Actor, groupId: number) {
	return adminGroup(d1, actor, groupId);
}
