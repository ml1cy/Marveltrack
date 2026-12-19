import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import {
	canWrapUp,
	isReorder,
	pollWinner,
	validClosesAt,
	validPartyTime,
} from "../src/worker/together/rules.ts";
import { closePolls } from "../src/worker/together/service.ts";
import type { Fixture } from "./helpers.ts";
import { call, seedCatalog, twoMembers, userIdByName } from "./helpers.ts";

describe("rules", () => {
	it("picks the poll winner, first listed on a tie", () => {
		expect(pollWinner([])).toEqual({ winnerOptionId: null, tied: false });
		expect(
			pollWinner([
				{ id: 1, votes: 0 },
				{ id: 2, votes: 0 },
			]),
		).toEqual({ winnerOptionId: null, tied: false });
		expect(
			pollWinner([
				{ id: 1, votes: 1 },
				{ id: 2, votes: 3 },
				{ id: 3, votes: 2 },
			]),
		).toEqual({ winnerOptionId: 2, tied: false });
		expect(
			pollWinner([
				{ id: 1, votes: 2 },
				{ id: 2, votes: 2 },
				{ id: 3, votes: 1 },
			]),
		).toEqual({ winnerOptionId: 1, tied: true });
		// A later, bigger count clears an earlier tie.
		expect(
			pollWinner([
				{ id: 1, votes: 1 },
				{ id: 2, votes: 1 },
				{ id: 3, votes: 2 },
			]),
		).toEqual({ winnerOptionId: 3, tied: false });
	});

	it("checks reorders", () => {
		expect(isReorder([1, 2, 3], [3, 1, 2])).toBe(true);
		expect(isReorder([], [])).toBe(true);
		expect(isReorder([1, 2, 3], [1, 2])).toBe(false);
		expect(isReorder([1, 2], [1, 1])).toBe(false);
		expect(isReorder([1, 2], [1, 4])).toBe(false);
	});

	it("bounds poll and party times", () => {
		const now = 1_800_000_000_000;
		const day = 86_400_000;
		expect(validClosesAt(now, now)).toBe(false);
		expect(validClosesAt(now + day, now)).toBe(true);
		expect(validClosesAt(now + 31 * day, now)).toBe(false);
		expect(validPartyTime(now - 29 * day, now)).toBe(true);
		expect(validPartyTime(now - 31 * day, now)).toBe(false);
		expect(validPartyTime(now + 365 * day, now)).toBe(true);
		expect(validPartyTime(now + 367 * day, now)).toBe(false);
		const hour = 3_600_000;
		expect(canWrapUp(now + 4 * hour, now)).toBe(false);
		expect(canWrapUp(now + 3 * hour, now)).toBe(true);
		expect(canWrapUp(now - day, now)).toBe(true);
	});
});

// API lists of members come back in user-id order.
const byNumber = (a: number, b: number) => a - b;
const byUser = <T extends { userId: number }>(rows: Array<T>) =>
	[...rows].sort((a, b) => a.userId - b.userId);

let fx: Fixture;
let admin: string;
let adminId: number;
let lucas: string;
let lucasId: number;

beforeEach(async () => {
	({ admin, adminId, lucas, lucasId } = await twoMembers());
	fx = await seedCatalog();
});

const add = (cookie: string, list: "group" | "mine", targetType: string, targetId: number) =>
	call("POST", "/api/lists/items", { cookie, body: { list, targetType, targetId } });
const lists = async (cookie: string) => (await call("GET", "/api/lists", { cookie })).body;

describe("lists", () => {
	it("adds to the group queue and personal lists, once each", async () => {
		expect((await add(admin, "group", "title", fx.ironMan)).status).toBe(201);
		expect((await add(lucas, "group", "season", fx.s1)).status).toBe(201);
		expect((await add(lucas, "group", "title", fx.ironMan)).status).toBe(409);
		expect((await add(lucas, "mine", "title", fx.ironMan)).status).toBe(201);
		// Upcoming titles can be queued; shows go by season.
		expect((await add(lucas, "mine", "title", fx.secretWars)).status).toBe(201);
		expect((await add(lucas, "mine", "title", fx.daredevil)).status).toBe(400);

		const body = await lists(admin);
		expect(body.group.items.map((i: any) => [i.item.targetType, i.addedBy])).toEqual([
			["title", adminId],
			["season", lucasId],
		]);
		const lucasList = body.personal.find((l: any) => l.ownerId === lucasId);
		expect(lucasList.items.map((i: any) => i.item.name)).toEqual([
			"Iron Man",
			"Avengers: Secret Wars",
		]);
		expect(lucasList.items[1].item.released).toBe(false);
		// Every member has a personal list, even if it hasn't been made yet.
		expect(body.personal).toHaveLength(body.members.length);
		expect(body.personal.find((l: any) => l.ownerId === adminId).id).toBeNull();
	});

	it("shows who has seen each item", async () => {
		await add(admin, "group", "title", fx.ironMan);
		await call("POST", "/api/watch", {
			cookie: lucas,
			body: { targetType: "title", targetId: fx.ironMan },
		});
		const body = await lists(admin);
		expect(body.group.items[0].item.seenBy).toEqual([lucasId]);
	});

	it("only lets owners edit personal lists; anyone edits the queue", async () => {
		const mine = (await add(lucas, "mine", "title", fx.ironMan)).body.id;
		const queued = (await add(lucas, "group", "title", fx.ironMan)).body.id;
		expect(
			(await call("PATCH", `/api/lists/items/${mine}`, { cookie: admin, body: { note: "hi" } }))
				.status,
		).toBe(403);
		expect((await call("DELETE", `/api/lists/items/${mine}`, { cookie: admin })).status).toBe(403);
		expect(
			(
				await call("PATCH", `/api/lists/items/${queued}`, {
					cookie: admin,
					body: { note: " Movie night " },
				})
			).status,
		).toBe(200);
		expect((await lists(lucas)).group.items[0].note).toBe("Movie night");
		expect((await call("DELETE", `/api/lists/items/${queued}`, { cookie: admin })).status).toBe(
			200,
		);
		expect((await lists(lucas)).group.items).toHaveLength(0);
	});

	it("reorders, refusing stale orders", async () => {
		const a = (await add(admin, "group", "title", fx.ironMan)).body.id;
		const b = (await add(admin, "group", "season", fx.s1)).body.id;
		const c = (await add(admin, "group", "season", fx.s2)).body.id;
		const listId = (await lists(admin)).group.id;
		const order = (cookie: string, itemIds: Array<number>) =>
			call("PUT", `/api/lists/${listId}/order`, { cookie, body: { itemIds } });

		expect((await order(lucas, [c, a, b])).status).toBe(200);
		expect((await lists(admin)).group.items.map((i: any) => i.id)).toEqual([c, a, b]);
		expect((await order(lucas, [c, a])).status).toBe(409);
		expect((await order(lucas, [c, a, a])).status).toBe(409);

		const mine = (await add(lucas, "mine", "title", fx.ironMan)).body.id;
		const myListId = (await lists(lucas)).personal.find((l: any) => l.ownerId === lucasId).id;
		expect(
			(
				await call("PUT", `/api/lists/${myListId}/order`, {
					cookie: admin,
					body: { itemIds: [mine] },
				})
			).status,
		).toBe(403);
	});

	it("flags listed items on the title page", async () => {
		const queued = (await add(admin, "group", "season", fx.s2)).body.id;
		const mine = (await add(lucas, "mine", "season", fx.s2)).body.id;
		const detail = (await call("GET", "/api/titles/daredevil", { cookie: lucas })).body;
		expect(detail.listed).toBeNull();
		expect(detail.seasons.map((s: any) => s.listed)).toEqual([
			{ group: null, mine: null },
			{ group: queued, mine },
		]);
		const adminView = (await call("GET", "/api/titles/daredevil", { cookie: admin })).body;
		expect(adminView.seasons[1].listed).toEqual({ group: queued, mine: null });
	});
});

type Target = { targetType: string; targetId: number };
type PollBody = { question: string; options: Array<Target | undefined>; closesAt?: number };
const createPoll = (cookie: string, body: PollBody) => call("POST", "/api/polls", { cookie, body });
const polls = async (cookie: string) => (await call("GET", "/api/polls", { cookie })).body;

describe("polls", () => {
	const options = () => [
		{ targetType: "title", targetId: fx.ironMan },
		{ targetType: "season", targetId: fx.s1 },
	];

	it("validates options and closing time", async () => {
		expect(
			(await createPoll(admin, { question: "Next?", options: options().slice(0, 1) })).status,
		).toBe(400);
		expect(
			(await createPoll(admin, { question: "Next?", options: [options()[0], options()[0]] }))
				.status,
		).toBe(400);
		expect(
			(
				await createPoll(admin, {
					question: "Next?",
					options: [...options(), { targetType: "title", targetId: fx.daredevil }],
				})
			).status,
		).toBe(400);
		expect(
			(await createPoll(admin, { question: "Next?", options: options(), closesAt: Date.now() - 1 }))
				.status,
		).toBe(400);
		expect((await createPoll(admin, { question: "  ", options: options() })).status).toBe(400);
	});

	it("takes one vote per person, changeable while open", async () => {
		const id = (await createPoll(admin, { question: "Friday?", options: options() })).body.id;
		const [first, second] = (await polls(admin)).open[0].options.map((o: any) => o.id);

		expect(
			(await call("POST", `/api/polls/${id}/vote`, { cookie: lucas, body: { optionId: first } }))
				.status,
		).toBe(200);
		await call("POST", `/api/polls/${id}/vote`, { cookie: lucas, body: { optionId: second } });
		await call("POST", `/api/polls/${id}/vote`, { cookie: admin, body: { optionId: second } });
		let poll = (await polls(lucas)).open[0];
		expect(poll.myVote).toBe(second);
		expect(poll.options.map((o: any) => o.votes)).toEqual([[], [adminId, lucasId].sort(byNumber)]);

		// Another poll's option is refused.
		const other = (await createPoll(lucas, { question: "Other", options: options() })).body.id;
		const otherOption = (await polls(lucas)).open.find((p: any) => p.id === other).options[0].id;
		expect(
			(
				await call("POST", `/api/polls/${id}/vote`, {
					cookie: lucas,
					body: { optionId: otherOption },
				})
			).status,
		).toBe(400);

		expect((await call("DELETE", `/api/polls/${id}/vote`, { cookie: lucas })).status).toBe(200);
		poll = (await polls(lucas)).open.find((p: any) => p.id === id);
		expect(poll.myVote).toBeNull();
	});

	it("closes by hand (creator or admin only) and stores the winner", async () => {
		const id = (await createPoll(lucas, { question: "Friday?", options: options() })).body.id;
		const [, second] = (await polls(admin)).open[0].options.map((o: any) => o.id);
		await call("POST", `/api/polls/${id}/vote`, { cookie: admin, body: { optionId: second } });

		const adminPoll = (await createPoll(admin, { question: "Mine", options: options() })).body.id;
		expect((await call("POST", `/api/polls/${adminPoll}/close`, { cookie: lucas })).status).toBe(
			403,
		);

		expect((await call("POST", `/api/polls/${id}/close`, { cookie: lucas })).status).toBe(200);
		const body = await polls(admin);
		const closed = body.closed.find((p: any) => p.id === id);
		expect(closed.status).toBe("closed");
		expect(closed.winnerOptionId).toBe(second);
		expect(closed.tied).toBe(false);
		expect(
			(await call("POST", `/api/polls/${id}/vote`, { cookie: admin, body: { optionId: second } }))
				.status,
		).toBe(409);

		const events = await env.DB.prepare(
			"SELECT type FROM activity WHERE type LIKE 'poll_%' ORDER BY id",
		).all<{ type: string }>();
		expect(events.results.map((e) => e.type)).toEqual([
			"poll_opened",
			"poll_opened",
			"poll_closed",
		]);
	});

	it("auto-closes polls past their closing time, once", async () => {
		const id = (
			await createPoll(admin, {
				question: "Soon",
				options: options(),
				closesAt: Date.now() + 60_000,
			})
		).body.id;
		const [first] = (await polls(admin)).open[0].options.map((o: any) => o.id);
		await call("POST", `/api/polls/${id}/vote`, { cookie: lucas, body: { optionId: first } });

		await closePolls(env.DB, undefined, Date.now() + 120_000);
		await closePolls(env.DB, undefined, Date.now() + 180_000);
		const closed = (await polls(admin)).closed[0];
		expect(closed.winnerOptionId).toBe(first);
		const n = await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM activity WHERE type = 'poll_closed'",
		).first<{ n: number }>();
		expect(n?.n).toBe(1);
	});

	it("deletes (creator or admin)", async () => {
		const id = (await createPoll(admin, { question: "Oops", options: options() })).body.id;
		expect((await call("DELETE", `/api/polls/${id}`, { cookie: lucas })).status).toBe(403);
		expect((await call("DELETE", `/api/polls/${id}`, { cookie: admin })).status).toBe(200);
		expect((await polls(admin)).open).toHaveLength(0);
	});
});

type PartyBody = Target & { scheduledAt: number; location?: string; pollId?: number };
const createParty = (cookie: string, body: PartyBody) =>
	call("POST", "/api/parties", { cookie, body });
const parties = async (cookie: string) => (await call("GET", "/api/parties", { cookie })).body;
const HOUR = 3_600_000;

describe("watch parties", () => {
	it("schedules with the host going, and takes RSVPs", async () => {
		const res = await createParty(lucas, {
			targetType: "title",
			targetId: fx.ironMan,
			scheduledAt: Date.now() + 24 * HOUR,
			location: " Lucas's place ",
		});
		expect(res.status).toBe(201);
		await call("POST", `/api/parties/${res.body.id}/rsvp`, {
			cookie: admin,
			body: { status: "maybe" },
		});
		const party = (await parties(admin)).upcoming[0];
		expect(party.location).toBe("Lucas's place");
		expect(party.hostId).toBe(lucasId);
		expect(party.rsvps).toEqual(
			byUser([
				{ userId: adminId, status: "maybe" },
				{ userId: lucasId, status: "going" },
			]),
		);
		expect(party.myRsvp).toBe("maybe");
		// Admins can manage anyone's party.
		expect(party.canManage).toBe(true);
		expect((await parties(lucas)).upcoming[0].canManage).toBe(true);
	});

	it("validates target and time", async () => {
		const base = { targetType: "title", targetId: fx.ironMan };
		expect(
			(await createParty(admin, { ...base, scheduledAt: Date.now() + 400 * 24 * HOUR })).status,
		).toBe(400);
		expect(
			(
				await createParty(admin, {
					targetType: "title",
					targetId: fx.daredevil,
					scheduledAt: Date.now(),
				})
			).status,
		).toBe(400);
		// Opening night of an upcoming movie can be planned.
		expect(
			(
				await createParty(admin, {
					targetType: "title",
					targetId: fx.secretWars,
					scheduledAt: Date.now() + HOUR,
				})
			).status,
		).toBe(201);
	});

	it("only the host (or an admin) edits, cancels or completes", async () => {
		const id = (
			await createParty(admin, {
				targetType: "title",
				targetId: fx.ironMan,
				scheduledAt: Date.now(),
			})
		).body.id;
		expect(
			(await call("PATCH", `/api/parties/${id}`, { cookie: lucas, body: { notes: "x" } })).status,
		).toBe(403);
		expect((await call("POST", `/api/parties/${id}/cancel`, { cookie: lucas })).status).toBe(403);
		expect(
			(
				await call("POST", `/api/parties/${id}/complete`, {
					cookie: lucas,
					body: { attendees: [lucasId], watchedOn: "2026-01-01" },
				})
			).status,
		).toBe(403);
		expect(
			(await call("PATCH", `/api/parties/${id}`, { cookie: admin, body: { notes: "Snacks" } }))
				.status,
		).toBe(200);
		expect((await call("POST", `/api/parties/${id}/cancel`, { cookie: admin })).status).toBe(200);
		const body = await parties(admin);
		expect(body.upcoming).toHaveLength(0);
		expect(body.past[0]).toMatchObject({ status: "cancelled", notes: "Snacks" });
		expect(
			(await call("POST", `/api/parties/${id}/rsvp`, { cookie: lucas, body: { status: "going" } }))
				.status,
		).toBe(409);
	});

	it("logs a watch for every attendee on completion, once", async () => {
		const evanId = await userIdByName("Evan");
		const id = (
			await createParty(admin, {
				targetType: "season",
				targetId: fx.s1,
				scheduledAt: Date.now() - HOUR,
			})
		).body.id;
		const complete = (attendees: Array<number>, watchedOn = "2026-03-14") =>
			call("POST", `/api/parties/${id}/complete`, {
				cookie: admin,
				body: { attendees, watchedOn },
			});

		expect((await complete([lucasId, 999_999])).status).toBe(400);
		expect((await complete([lucasId], "2999-01-01")).status).toBe(400);
		// Placeholders who haven't joined yet can be ticked too.
		const res = await complete([lucasId, evanId, lucasId]);
		expect(res.status).toBe(200);
		expect(res.body.logged).toBe(2);
		expect((await complete([lucasId])).status).toBe(409);

		const logs = await env.DB.prepare(
			"SELECT user_id AS userId, target_type AS targetType, watched_on AS watchedOn, source, party_id AS partyId FROM watch_logs ORDER BY user_id",
		).all();
		expect(logs.results).toEqual(
			byUser(
				[lucasId, evanId].map((userId) => ({
					userId,
					targetType: "season",
					watchedOn: "2026-03-14",
					source: "party",
					partyId: id,
				})),
			),
		);

		const party = (await parties(admin)).past[0];
		expect(party.status).toBe("completed");
		expect(party.completedAt).toBeTypeOf("number");
		expect(party.rsvps).toEqual(
			byUser([
				{ userId: adminId, status: "going" },
				{ userId: lucasId, status: "attended" },
				{ userId: evanId, status: "attended" },
			]),
		);
		// The season now reads as watched for attendees.
		const detail = (await call("GET", "/api/titles/daredevil", { cookie: lucas })).body;
		expect(detail.seasons[0].seen.map((s: any) => s.userId).sort(byNumber)).toEqual(
			[lucasId, evanId].sort(byNumber),
		);
		const events = await env.DB.prepare(
			"SELECT type FROM activity WHERE type LIKE 'party_%' ORDER BY id",
		).all<{ type: string }>();
		expect(events.results.map((e) => e.type)).toEqual(["party_scheduled", "party_completed"]);
	});

	it("can't be wrapped up long before it starts", async () => {
		const id = (
			await createParty(admin, {
				targetType: "title",
				targetId: fx.ironMan,
				scheduledAt: Date.now() + 24 * HOUR,
			})
		).body.id;
		const res = await call("POST", `/api/parties/${id}/complete`, {
			cookie: admin,
			body: { attendees: [adminId], watchedOn: "2026-01-01" },
		});
		expect(res.status).toBe(400);
		expect(res.body.error).toMatch(/hasn't started/);
	});

	it("can't complete a party for something unreleased", async () => {
		const id = (
			await createParty(admin, {
				targetType: "title",
				targetId: fx.secretWars,
				scheduledAt: Date.now(),
			})
		).body.id;
		expect(
			(
				await call("POST", `/api/parties/${id}/complete`, {
					cookie: admin,
					body: { attendees: [adminId], watchedOn: "2026-01-01" },
				})
			).status,
		).toBe(400);
	});

	it("links parties planned from a poll", async () => {
		const pollId = (
			await createPoll(admin, {
				question: "Next?",
				options: [
					{ targetType: "title", targetId: fx.ironMan },
					{ targetType: "season", targetId: fx.s1 },
				],
			})
		).body.id;
		await call("POST", `/api/polls/${pollId}/close`, { cookie: admin });
		const partyId = (
			await createParty(lucas, {
				targetType: "title",
				targetId: fx.ironMan,
				scheduledAt: Date.now() + HOUR,
				pollId,
			})
		).body.id;
		expect((await polls(admin)).closed[0].partyId).toBe(partyId);
	});
});

describe("home", () => {
	it("summarises the next party, queue top 5 and open polls", async () => {
		for (const [type, id] of [
			["title", fx.ironMan],
			["season", fx.s1],
			["season", fx.s2],
			["title", fx.secretWars],
		] as const) {
			await add(admin, "group", type, id);
		}
		await createParty(admin, {
			targetType: "title",
			targetId: fx.ironMan,
			scheduledAt: Date.now() - 24 * HOUR,
		});
		const next = (
			await createParty(lucas, {
				targetType: "season",
				targetId: fx.s1,
				scheduledAt: Date.now() + 2 * HOUR,
			})
		).body.id;
		await createPoll(admin, {
			question: "Next?",
			options: [
				{ targetType: "title", targetId: fx.ironMan },
				{ targetType: "season", targetId: fx.s1 },
			],
		});
		const home = (await call("GET", "/api/home", { cookie: lucas })).body;
		expect(home.nextParty.id).toBe(next);
		expect(home.queue).toHaveLength(4);
		expect(home.queueTotal).toBe(4);
		expect(home.openPolls).toHaveLength(1);
	});

	it("needs a session everywhere", async () => {
		for (const path of ["/api/home", "/api/lists", "/api/polls", "/api/parties", "/api/items"]) {
			expect((await call("GET", path)).status).toBe(401);
		}
		expect((await add("", "group", "title", fx.ironMan)).status).toBe(401);
	});
});
