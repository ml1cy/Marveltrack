import type { Context } from "hono";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type {
	CreatedLink,
	DiscordSettings,
	FoundPerson,
	FriendsPage,
	GroupDetail,
	GroupsPage,
} from "../../shared/api.ts";
import {
	discordSettingsSchema,
	editGroupSchema,
	friendRequestSchema,
	groupAddSchema,
	groupInviteSchema,
	groupRoleSchema,
	newGroupSchema,
} from "../../shared/schemas.ts";
import { LIMITS, hit } from "../auth/rate-limit.ts";
import { currentUser, requireUser } from "../auth/session.ts";
import { notifyFriend, notifyGroupAsk } from "../push/events.ts";
import type { AppEnv } from "../env.ts";
import {
	acceptFriend,
	findPerson,
	loadFriends,
	removeFriend,
	requestFriend,
} from "../friends/service.ts";
import type { Actor } from "../groups/service.ts";
import {
	answerAsk,
	askToJoin,
	cancelAsk,
	createGroup,
	deleteGroup,
	editGroup,
	leaveGroup,
	loadGroup,
	loadGroups,
	removeMember,
	requireInviteRights,
	setMemberRole,
} from "../groups/service.ts";
import { parseBody, parseId } from "../lib/http.ts";
import { getDiscordSettings, saveDiscordSettings, sendTest } from "../social/discord.ts";
import { INVITE_TTL_MS, createLink } from "./admin.ts";

function actor(c: Context<AppEnv>): Actor {
	const user = c.var.user;
	if (!user) {
		throw new HTTPException(401, { message: "Sign in required" });
	}
	return { id: user.id, role: user.role, groups: c.var.groups };
}

async function limited(c: Context<AppEnv>, key: string, rule: { limit: number; windowMs: number }) {
	if (!(await hit(c.env.DB, key, rule.limit, rule.windowMs))) {
		throw new HTTPException(429, { message: "Too many tries. Give it a few minutes." });
	}
}

// Mounted at the API root: requireUser goes on each route.
export const groupRoutes = new Hono<AppEnv>()
	// ----- Groups -----

	.get("/groups", requireUser, async (c) =>
		c.json<GroupsPage>(await loadGroups(c.env.DB, actor(c))),
	)

	.post("/groups", requireUser, async (c) => {
		const body = await parseBody(c, newGroupSchema);
		return c.json({ id: await createGroup(c.env.DB, actor(c), body) }, 201);
	})

	.get("/groups/:id", requireUser, async (c) =>
		c.json<GroupDetail>(await loadGroup(c.env.DB, actor(c), parseId(c.req.param("id")))),
	)

	.patch("/groups/:id", requireUser, async (c) => {
		const body = await parseBody(c, editGroupSchema);
		await editGroup(c.env.DB, actor(c), parseId(c.req.param("id")), body);
		return c.json({ ok: true });
	})

	.delete("/groups/:id", requireUser, async (c) => {
		await deleteGroup(c.env.DB, actor(c), parseId(c.req.param("id")));
		return c.json({ ok: true });
	})

	.post("/groups/:id/leave", requireUser, async (c) => {
		await leaveGroup(c.env.DB, actor(c), parseId(c.req.param("id")));
		return c.json({ ok: true });
	})

	.patch("/groups/:id/members/:userId", requireUser, async (c) => {
		const { role } = await parseBody(c, groupRoleSchema);
		await setMemberRole(
			c.env.DB,
			actor(c),
			parseId(c.req.param("id")),
			parseId(c.req.param("userId")),
			role,
		);
		return c.json({ ok: true });
	})

	.delete("/groups/:id/members/:userId", requireUser, async (c) => {
		await removeMember(
			c.env.DB,
			actor(c),
			parseId(c.req.param("id")),
			parseId(c.req.param("userId")),
		);
		return c.json({ ok: true });
	})

	// Invite links for people who aren't on the site yet (or who are, but not friends).
	.post("/groups/:id/invites", requireUser, async (c) => {
		const groupId = parseId(c.req.param("id"));
		const body = await parseBody(c, groupInviteSchema);
		await requireInviteRights(c.env.DB, actor(c), groupId);
		const link = await createLink(c, {
			kind: "invite",
			userId: null,
			groupId,
			displayName: body.displayName,
			emoji: body.emoji,
			ttlMs: INVITE_TTL_MS,
		});
		return c.json<CreatedLink>(link, 201);
	})

	.post("/groups/:id/invites/:inviteId/revoke", requireUser, async (c) => {
		const groupId = parseId(c.req.param("id"));
		await requireInviteRights(c.env.DB, actor(c), groupId);
		await c.env.DB.prepare(
			`UPDATE invites SET revoked_at = ?1
			WHERE id = ?2 AND group_id = ?3 AND used_at IS NULL AND revoked_at IS NULL`,
		)
			.bind(Date.now(), parseId(c.req.param("inviteId")), groupId)
			.run();
		return c.json({ ok: true });
	})

	// Asking a friend to join (they accept or decline from their groups page).
	.post("/groups/:id/requests", requireUser, async (c) => {
		const { userId } = await parseBody(c, groupAddSchema);
		const groupId = parseId(c.req.param("id"));
		await askToJoin(c.env.DB, actor(c), groupId, userId);
		await notifyGroupAsk(c.env.DB, currentUser(c), userId, groupId);
		return c.json({ ok: true }, 201);
	})

	.delete("/groups/:id/requests/:userId", requireUser, async (c) => {
		await cancelAsk(c.env.DB, actor(c), parseId(c.req.param("id")), parseId(c.req.param("userId")));
		return c.json({ ok: true });
	})

	.post("/groups/:id/accept", requireUser, async (c) => {
		await answerAsk(c.env.DB, actor(c), parseId(c.req.param("id")), true);
		return c.json({ ok: true });
	})

	.post("/groups/:id/decline", requireUser, async (c) => {
		await answerAsk(c.env.DB, actor(c), parseId(c.req.param("id")), false);
		return c.json({ ok: true });
	})

	// ----- A group's Discord channel (its admins) -----

	.get("/groups/:id/discord", requireUser, async (c) => {
		const groupId = parseId(c.req.param("id"));
		await requireInviteRights(c.env.DB, actor(c), groupId);
		return c.json<DiscordSettings>(await getDiscordSettings(c.env.DB, groupId));
	})

	.put("/groups/:id/discord", requireUser, async (c) => {
		const groupId = parseId(c.req.param("id"));
		const body = await parseBody(c, discordSettingsSchema);
		await requireInviteRights(c.env.DB, actor(c), groupId);
		await saveDiscordSettings(c.env.DB, groupId, body, new URL(c.req.url).origin);
		return c.json<DiscordSettings>(await getDiscordSettings(c.env.DB, groupId));
	})

	.post("/groups/:id/discord/test", requireUser, async (c) => {
		const groupId = parseId(c.req.param("id"));
		await requireInviteRights(c.env.DB, actor(c), groupId);
		if (!(await sendTest(c.env.DB, groupId))) {
			throw new HTTPException(502, {
				message: "Discord didn't accept the message. Check the webhook URL.",
			});
		}
		return c.json({ ok: true });
	})

	// ----- Friends -----

	.get("/friends", requireUser, async (c) =>
		c.json<FriendsPage>(await loadFriends(c.env.DB, actor(c).id)),
	)

	// Exact username only, rate limited: enough to add someone you know, not to browse people.
	.get("/friends/find", requireUser, async (c) => {
		const me = actor(c);
		const username = (c.req.query("username") ?? "").trim().toLowerCase();
		if (!username) {
			return c.json<FoundPerson>({ person: null, relation: "none" });
		}
		await limited(c, `friend-find:${me.id}`, LIMITS.friendLookupPerUser);
		return c.json<FoundPerson>(await findPerson(c.env.DB, me.id, username));
	})

	.post("/friends/requests", requireUser, async (c) => {
		const me = actor(c);
		const { username } = await parseBody(c, friendRequestSchema);
		await limited(c, `friend-ask:${me.id}`, LIMITS.friendRequestPerUser);
		const result = await requestFriend(c.env.DB, me.id, username);
		if (result.created) {
			await notifyFriend(c.env.DB, "asked", currentUser(c), result.userId);
		} else if (result.accepted) {
			await notifyFriend(c.env.DB, "accepted", currentUser(c), result.userId);
		}
		return c.json({ userId: result.userId, relation: result.relation }, 201);
	})

	.post("/friends/:userId/accept", requireUser, async (c) => {
		const other = parseId(c.req.param("userId"));
		await acceptFriend(c.env.DB, actor(c).id, other);
		await notifyFriend(c.env.DB, "accepted", currentUser(c), other);
		return c.json({ ok: true });
	})

	// Declines a request, cancels yours, or unfriends.
	.delete("/friends/:userId", requireUser, async (c) => {
		await removeFriend(c.env.DB, actor(c).id, parseId(c.req.param("userId")));
		return c.json({ ok: true });
	});
