import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { GROUP_LIMIT } from "../src/shared/api.ts";
import type { Fixture } from "./helpers.ts";
import { accept, call, seedCatalog, tokenFrom, twoMembers, userIdByName } from "./helpers.ts";

let admin: string;
let adminId: number;
let lucas: string;
let lucasId: number;
let fx: Fixture;

beforeEach(async () => {
	({ admin, adminId, lucas, lucasId } = await twoMembers());
	fx = await seedCatalog();
});

async function newGroup(cookie: string, name: string): Promise<number> {
	const res = await call("POST", "/api/groups", { cookie, body: { name, emoji: "🎬" } });
	expect(res.status).toBe(201);
	return res.body.id;
}

async function groupLink(cookie: string, groupId: number): Promise<string> {
	const res = await call("POST", `/api/groups/${groupId}/invites`, { cookie, body: {} });
	expect(res.status).toBe(201);
	return tokenFrom(res.body.link);
}

/** A brand-new person who signs up through a group's invite link. */
async function newcomer(inviter: string, groupId: number, username: string) {
	const res = await accept(await groupLink(inviter, groupId), username, "brand-new-pass-1");
	expect(res.status).toBe(200);
	return { cookie: res.cookie!, id: res.body.user.id as number };
}

const watch = (cookie: string, targetId: number) =>
	call("POST", "/api/watch", { cookie, body: { targetType: "title", targetId } });

describe("groups", () => {
	it("makes the creator admin and lists your groups, the first as the active one", async () => {
		const g = await newGroup(lucas, "Lucas's mates");
		const me = await call("GET", "/api/me", { cookie: lucas });
		expect(me.body.groups.map((x: any) => [x.id, x.role])).toEqual([
			[1, "member"],
			[g, "admin"],
		]);
		expect(me.body.group).toBe(1);
		const picked = await call("GET", "/api/me", { cookie: lucas, group: g });
		expect(picked.body.group).toBe(g);
		expect(picked.body.groups[1]).toMatchObject({ id: g, name: "Lucas's mates", role: "admin" });
		// A group you're not in falls back to your first.
		expect((await call("GET", "/api/me", { cookie: admin, group: g })).body.group).toBe(1);

		expect((await call("POST", "/api/groups", { cookie: lucas, body: { name: " " } })).status).toBe(
			400,
		);
		expect((await call("GET", `/api/groups/${g}`, { cookie: lucas })).body).toMatchObject({
			role: "admin",
			member: true,
			members: [{ id: lucasId, groupRole: "admin" }],
		});
	});

	it("caps how many groups someone is in", async () => {
		for (let i = 1; i < GROUP_LIMIT; i++) {
			await newGroup(lucas, `g${i}`);
		}
		expect(
			(await call("POST", "/api/groups", { cookie: lucas, body: { name: "one more" } })).status,
		).toBe(409);
	});

	it("keeps each group's queue, polls, parties, feed and leaderboards to itself", async () => {
		const g = await newGroup(lucas, "Side crew");
		const sam = await newcomer(lucas, g, "sam");

		// The new member landed in that group only, with a "joined" post there.
		const samMe = await call("GET", "/api/me", { cookie: sam.cookie });
		expect(samMe.body.groups.map((x: any) => x.id)).toEqual([g]);

		await call("POST", "/api/lists/items", {
			cookie: lucas,
			group: g,
			body: { list: "group", targetType: "title", targetId: fx.ironMan },
		});
		const side = await call("GET", "/api/lists", { cookie: sam.cookie });
		expect(side.body.group.items.map((i: any) => i.item.targetId)).toEqual([fx.ironMan]);
		const crew = await call("GET", "/api/lists", { cookie: admin });
		expect(crew.body.group.items).toEqual([]);

		const poll = await call("POST", "/api/polls", {
			cookie: sam.cookie,
			body: {
				question: "Tonight?",
				options: [
					{ targetType: "title", targetId: fx.ironMan },
					{ targetType: "season", targetId: fx.s1 },
				],
			},
		});
		expect(poll.status).toBe(201);
		expect((await call("GET", "/api/polls", { cookie: admin })).body.open).toEqual([]);
		// The crew can't vote in, or even see, another group's poll.
		const pollId = poll.body.id;
		expect(
			(
				await call("POST", `/api/polls/${pollId}/vote`, {
					cookie: admin,
					body: { optionId: 1 },
				})
			).status,
		).toBe(404);

		await watch(sam.cookie, fx.ironMan);
		const crewFeed = await call("GET", "/api/activity", { cookie: admin });
		expect(crewFeed.body.events.some((e: any) => e.userId === sam.id)).toBe(false);
		const sideFeed = await call("GET", "/api/activity", { cookie: lucas, group: g });
		expect(sideFeed.body.events.map((e: any) => e.type)).toEqual(
			expect.arrayContaining(["watched", "joined", "poll_opened"]),
		);
		// Personal events show in every group of yours: Lucas's watch is in both feeds.
		await watch(lucas, fx.ironMan);
		for (const [cookie, group] of [
			[admin, 1],
			[sam.cookie, g],
		] as const) {
			const feed = await call("GET", "/api/activity", { cookie, group });
			expect(feed.body.events.some((e: any) => e.userId === lucasId && e.type === "watched")).toBe(
				true,
			);
		}

		const board = await call("GET", "/api/leaderboards", { cookie: lucas, group: g });
		expect(new Set(board.body.watched.map((r: any) => r.userId))).toEqual(
			new Set([lucasId, sam.id]),
		);
		const crewBoard = await call("GET", "/api/leaderboards", { cookie: admin });
		expect(crewBoard.body.watched.some((r: any) => r.userId === sam.id)).toBe(false);
	});

	it("keeps each group's chat room apart", async () => {
		const g = await newGroup(lucas, "Side crew");
		const sam = await newcomer(lucas, g, "sam");
		await call("POST", "/api/chat/threads/crew/messages", {
			cookie: sam.cookie,
			body: { body: "side room" },
		});
		await call("POST", "/api/chat/threads/crew/messages", {
			cookie: admin,
			body: { body: "main room" },
		});
		const side = await call("GET", "/api/chat/threads/crew", { cookie: lucas, group: g });
		expect(side.body.messages.map((m: any) => m.body)).toEqual(["side room"]);
		const main = await call("GET", "/api/chat/threads/crew", { cookie: lucas });
		expect(main.body.messages.map((m: any) => m.body)).toEqual(["main room"]);
		// Lucas's inbox counts both rooms.
		const inbox = await call("GET", "/api/chat", { cookie: lucas });
		expect(inbox.body.groups).toEqual(
			expect.arrayContaining([
				{ id: 1, unread: 1 },
				{ id: g, unread: 1 },
			]),
		);
		// Sam and Ijaz share no group and aren't friends: no DMs.
		expect(
			(
				await call("POST", `/api/chat/threads/dm:${adminId}/messages`, {
					cookie: sam.cookie,
					body: { body: "hi" },
				})
			).status,
		).toBe(404);
	});

	it("hides strangers' profiles, tier lists, lists and reviews", async () => {
		const g = await newGroup(lucas, "Side crew");
		const sam = await newcomer(lucas, g, "sam");
		await watch(sam.cookie, fx.ironMan);
		await call("PUT", "/api/ratings", {
			cookie: sam.cookie,
			body: { targetType: "title", targetId: fx.ironMan, stars: 9, review: "Loved it" },
		});

		for (const path of [
			`/api/users/sam`,
			`/api/tiers/sam`,
			`/api/lists?user=sam`,
			`/api/activity?user=sam`,
			`/api/review/2026/sam`,
		]) {
			expect((await call("GET", path, { cookie: admin })).status, path).toBe(404);
		}
		const title = await call("GET", "/api/titles/iron-man", { cookie: admin });
		expect(JSON.stringify(title.body)).not.toContain("Loved it");
		// Lucas shares a group with both.
		expect((await call("GET", "/api/users/sam", { cookie: lucas })).status).toBe(200);
		expect((await call("GET", "/api/users/ijaz", { cookie: lucas })).status).toBe(200);
		const lucasView = await call("GET", "/api/titles/iron-man", { cookie: lucas, group: g });
		expect(JSON.stringify(lucasView.body)).toContain("Loved it");
	});

	it("lets someone who's already a member join through a link", async () => {
		const g = await newGroup(admin, "Second");
		const token = await groupLink(admin, g);
		expect(
			(await call("POST", "/api/auth/invite/preview", { body: { token } })).body.group,
		).toMatchObject({ id: g, name: "Second" });
		const join = await call("POST", "/api/auth/invite/join", { cookie: lucas, body: { token } });
		expect(join.status).toBe(200);
		expect(join.body).toEqual({ groupId: g });
		// Single use.
		expect(
			(await call("POST", "/api/auth/invite/join", { cookie: lucas, body: { token } })).status,
		).toBe(400);
		// Only group admins make links.
		expect(
			(await call("POST", `/api/groups/${g}/invites`, { cookie: lucas, body: {} })).status,
		).toBe(403);
	});

	it("hands over, removes and leaves", async () => {
		const g = await newGroup(lucas, "Side crew");
		const sam = await newcomer(lucas, g, "sam");
		expect((await call("POST", `/api/groups/${g}/leave`, { cookie: lucas })).status).toBe(409);
		expect(
			(
				await call("PATCH", `/api/groups/${g}/members/${sam.id}`, {
					cookie: sam.cookie,
					body: { role: "admin" },
				})
			).status,
		).toBe(403);
		expect(
			(
				await call("PATCH", `/api/groups/${g}/members/${sam.id}`, {
					cookie: lucas,
					body: { role: "admin" },
				})
			).status,
		).toBe(200);
		expect((await call("POST", `/api/groups/${g}/leave`, { cookie: lucas })).status).toBe(200);
		// Sam is the only one left; demoting the last admin is refused.
		expect(
			(
				await call("PATCH", `/api/groups/${g}/members/${sam.id}`, {
					cookie: sam.cookie,
					body: { role: "member" },
				})
			).status,
		).toBe(409);
		await call("POST", "/api/chat/threads/crew/messages", {
			cookie: sam.cookie,
			body: { body: "last one here" },
		});
		// The last one out deletes the group and its chat.
		expect((await call("POST", `/api/groups/${g}/leave`, { cookie: sam.cookie })).status).toBe(200);
		expect(await env.DB.prepare("SELECT id FROM groups WHERE id = ?1").bind(g).first()).toBeNull();
		expect(
			await env.DB.prepare("SELECT id FROM chat_messages WHERE thread = ?1")
				.bind(`crew:${g}`)
				.first(),
		).toBeNull();
	});

	it("deletes a group with everything in it (admins only)", async () => {
		const g = await newGroup(lucas, "Doomed");
		await call("POST", "/api/lists/items", {
			cookie: lucas,
			group: g,
			body: { list: "group", targetType: "title", targetId: fx.ironMan },
		});
		expect((await call("DELETE", `/api/groups/${g}`, { cookie: lucas })).status).toBe(200);
		expect(
			await env.DB.prepare("SELECT id FROM lists WHERE group_id = ?1").bind(g).first(),
		).toBeNull();
		expect((await call("GET", `/api/groups/${g}`, { cookie: lucas })).status).toBe(404);
	});

	it("keeps each group's Discord settings apart", async () => {
		const g = await newGroup(lucas, "Side crew");
		const hook = "https://discord.com/api/webhooks/123/abc-DEF";
		expect(
			(
				await call("PUT", `/api/groups/${g}/discord`, {
					cookie: lucas,
					body: { webhookUrl: hook, events: ["watched"] },
				})
			).status,
		).toBe(200);
		expect((await call("GET", "/api/groups/1/discord", { cookie: admin })).body.configured).toBe(
			false,
		);
		expect((await call("GET", "/api/groups/1/discord", { cookie: lucas })).status).toBe(403);
	});
});

describe("friends", () => {
	it("asks by exact username, accepts, and unfriends", async () => {
		const g = await newGroup(lucas, "Side crew");
		const sam = await newcomer(lucas, g, "sam");

		expect((await call("GET", "/api/friends/find?username=sa", { cookie: admin })).body).toEqual({
			person: null,
			relation: "none",
		});
		const found = await call("GET", "/api/friends/find?username=SAM", { cookie: admin });
		expect(found.body).toEqual({
			person: {
				id: sam.id,
				username: "sam",
				displayName: expect.any(String),
				emoji: expect.any(String),
			},
			relation: "none",
		});
		expect(
			(await call("POST", "/api/friends/requests", { cookie: admin, body: { username: "ijaz" } }))
				.status,
		).toBe(400);
		const ask = await call("POST", "/api/friends/requests", {
			cookie: admin,
			body: { username: "sam" },
		});
		expect(ask.body).toEqual({ userId: sam.id, relation: "outgoing" });
		// Asking isn't enough to see them.
		expect((await call("GET", "/api/users/sam", { cookie: admin })).status).toBe(404);
		expect((await call("GET", "/api/friends", { cookie: sam.cookie })).body.incoming).toMatchObject(
			[{ id: adminId }],
		);
		// You can't accept your own request.
		expect((await call("POST", `/api/friends/${sam.id}/accept`, { cookie: admin })).status).toBe(
			404,
		);
		expect(
			(await call("POST", `/api/friends/${adminId}/accept`, { cookie: sam.cookie })).status,
		).toBe(200);

		const profile = await call("GET", "/api/users/sam", { cookie: admin });
		expect(profile.status).toBe(200);
		expect(profile.body.relation).toBe("friend");
		// Friends can DM.
		expect(
			(
				await call("POST", `/api/chat/threads/dm:${sam.id}/messages`, {
					cookie: admin,
					body: { body: "welcome" },
				})
			).status,
		).toBe(201);

		// The friends feed has their watches, not their group's events.
		await watch(sam.cookie, fx.ironMan);
		const feed = await call("GET", "/api/activity?scope=friends", { cookie: admin });
		expect(feed.body.events.map((e: any) => [e.type, e.userId])).toEqual([["watched", sam.id]]);

		expect((await call("DELETE", `/api/friends/${sam.id}`, { cookie: admin })).status).toBe(200);
		expect((await call("GET", "/api/users/sam", { cookie: admin })).status).toBe(404);
	});

	it("accepts when both ask", async () => {
		const g = await newGroup(lucas, "Side crew");
		const sam = await newcomer(lucas, g, "sam");
		await call("POST", "/api/friends/requests", { cookie: admin, body: { username: "sam" } });
		const back = await call("POST", "/api/friends/requests", {
			cookie: sam.cookie,
			body: { username: "ijaz" },
		});
		expect(back.body).toEqual({ userId: adminId, relation: "friend" });
	});

	it("lets group admins ask friends to join, and only friends", async () => {
		const g = await newGroup(lucas, "Side crew");
		const sam = await newcomer(lucas, g, "sam");
		const g2 = await newGroup(admin, "Ijaz's other group");
		expect(
			(
				await call("POST", `/api/groups/${g2}/requests`, {
					cookie: admin,
					body: { userId: sam.id },
				})
			).status,
		).toBe(403);
		await call("POST", "/api/friends/requests", { cookie: admin, body: { username: "sam" } });
		await call("POST", `/api/friends/${adminId}/accept`, { cookie: sam.cookie });
		expect(
			(await call("GET", `/api/groups/${g2}`, { cookie: admin })).body.friendsToAdd.map(
				(m: any) => m.id,
			),
		).toEqual([sam.id]);
		expect(
			(
				await call("POST", `/api/groups/${g2}/requests`, {
					cookie: admin,
					body: { userId: sam.id },
				})
			).status,
		).toBe(201);
		const page = await call("GET", "/api/groups", { cookie: sam.cookie });
		expect(page.body.requests).toMatchObject([
			{ group: { id: g2, name: "Ijaz's other group", members: 1 }, invitedBy: { id: adminId } },
		]);
		expect((await call("POST", `/api/groups/${g2}/accept`, { cookie: sam.cookie })).status).toBe(
			200,
		);
		const after = await call("GET", "/api/groups", { cookie: sam.cookie });
		expect(after.body.groups.map((x: any) => x.id)).toEqual([g, g2]);
		expect(after.body.requests).toEqual([]);
		void (await userIdByName("Lucas"));
	});
});
