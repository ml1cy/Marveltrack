import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { HomeSummary, Lists, Parties, PickPage, Polls } from "../../shared/api.ts";
import {
	addListItemSchema,
	completePartySchema,
	createPartySchema,
	createPollSchema,
	listNoteSchema,
	listOrderSchema,
	pickQuerySchema,
	rsvpSchema,
	updatePartySchema,
	voteSchema,
} from "../../shared/schemas.ts";
import { loadOnboarding } from "../onboarding/service.ts";
import { requireUser, currentUser } from "../auth/session.ts";
import type { AppEnv } from "../env.ts";
import { parseBody, parseId, parseQuery } from "../lib/http.ts";
import { loadPick } from "../together/pick-load.ts";
import {
	addListItem,
	cancelParty,
	closePollByHand,
	completeParty,
	createParty,
	createPoll,
	deletePoll,
	loadItems,
	loadLists,
	loadParties,
	loadPolls,
	loadQueue,
	removeListItem,
	reorderList,
	rsvp,
	setListNote,
	sortedItems,
	updateParty,
	vote,
} from "../together/service.ts";
import type { Viewer } from "../together/service.ts";
import { activeGroup, circleAudience, groupAudience } from "../groups/scope.ts";
import { findMember, loadMembers } from "../watch/load.ts";

// Mounted at the API root (see catalog.ts): requireUser goes on each route.
export const togetherRoutes = new Hono<AppEnv>();

/** The member acting, in their active group (a 409 if they're in none). */
const viewer = (c: { var: AppEnv["Variables"] }): Viewer => {
	if (!c.var.user) {
		throw new HTTPException(401, { message: "Sign in first" });
	}
	return { ...c.var.user, groupId: activeGroup(c).id, groups: c.var.groups };
};

/** Everything that can go on a list, in a poll or be watched at a party, with who in the group has seen it. */
togetherRoutes.get("/items", requireUser, async (c) =>
	c.json({ items: sortedItems(await loadItems(c.env.DB, groupAudience(c))) }),
);

togetherRoutes.get("/pick", requireUser, async (c) =>
	c.json<PickPage>(await loadPick(c.env.DB, activeGroup(c).id, parseQuery(c, pickQuerySchema))),
);

togetherRoutes.get("/home", requireUser, async (c) => {
	const d1 = c.env.DB;
	const user = currentUser(c);
	// Home works without a group too: just your own progress and the way to start or join one.
	const v: Viewer | null = c.var.group ? viewer(c) : null;
	const audience = groupAudience(c);
	const [members, items] = await Promise.all([loadMembers(d1, audience), loadItems(d1, audience)]);
	const [queue, polls, parties, onboarding, upcoming] = await Promise.all([
		v ? loadQueue(d1, items, v.groupId) : [],
		v ? loadPolls(d1, v, items, { status: "open" }) : { open: [], closed: [] },
		v ? loadParties(d1, v, items, { planned: true }) : { upcoming: [], past: [] },
		loadOnboarding(d1, user.id),
		d1
			.prepare(
				`SELECT id, release_date AS releaseDate FROM titles
				WHERE status = 'upcoming' AND kind <> 'show'
				ORDER BY release_date IS NULL, release_date, release_order LIMIT 1`,
			)
			.first<{ id: number; releaseDate: string | null }>(),
	]);
	const next = upcoming ? items.get(`title:${upcoming.id}`) : undefined;
	// Parties still planned a few hours after they started are probably in progress.
	const soon = Date.now() - 6 * 3_600_000;
	return c.json<HomeSummary>({
		members,
		nextParty: parties.upcoming.find((p) => p.scheduledAt >= soon) ?? null,
		queue: queue.slice(0, 5),
		queueTotal: queue.length,
		openPolls: polls.open,
		unseen: sortedItems(items).filter((i) => i.released && !i.seenBy.includes(user.id)),
		upcoming: next && upcoming ? { ...next, releaseDate: upcoming.releaseDate } : null,
		onboarding,
	});
});

// ---------- Lists ----------

// The group queue and the group's personal lists; with ?user=, just that person's list (anyone
// in your circle, so friends' lists can be seen from their profile).
togetherRoutes.get("/lists", requireUser, async (c) => {
	const d1 = c.env.DB;
	const key = c.req.query("user");
	if (key) {
		const member = findMember(await loadMembers(d1, circleAudience(c)), key);
		if (!member) {
			throw new HTTPException(404, { message: "Member not found" });
		}
		const audience = { ids: [member.id, currentUser(c).id] };
		const [members, items] = await Promise.all([
			loadMembers(d1, audience),
			loadItems(d1, audience),
		]);
		return c.json<Lists>({ members, ...(await loadLists(d1, null, [member], items)) });
	}
	const group = activeGroup(c);
	const audience = groupAudience(c);
	const [members, items] = await Promise.all([loadMembers(d1, audience), loadItems(d1, audience)]);
	return c.json<Lists>({ members, ...(await loadLists(d1, group.id, members, items)) });
});

togetherRoutes.post("/lists/items", requireUser, async (c) => {
	const body = await parseBody(c, addListItemSchema);
	return c.json({ id: await addListItem(c.env.DB, viewer(c), body) }, 201);
});

togetherRoutes.patch("/lists/items/:id", requireUser, async (c) => {
	const { note } = await parseBody(c, listNoteSchema);
	await setListNote(c.env.DB, viewer(c), parseId(c.req.param("id")), note);
	return c.json({ ok: true });
});

togetherRoutes.delete("/lists/items/:id", requireUser, async (c) => {
	await removeListItem(c.env.DB, viewer(c), parseId(c.req.param("id")));
	return c.json({ ok: true });
});

togetherRoutes.put("/lists/:id/order", requireUser, async (c) => {
	const { itemIds } = await parseBody(c, listOrderSchema);
	await reorderList(c.env.DB, viewer(c), parseId(c.req.param("id")), itemIds);
	return c.json({ ok: true });
});

// ---------- Polls ----------

togetherRoutes.get("/polls", requireUser, async (c) => {
	const d1 = c.env.DB;
	const v = viewer(c);
	const audience = groupAudience(c);
	const [members, items] = await Promise.all([loadMembers(d1, audience), loadItems(d1, audience)]);
	return c.json<Polls>({ members, ...(await loadPolls(d1, v, items)) });
});

togetherRoutes.post("/polls", requireUser, async (c) => {
	const body = await parseBody(c, createPollSchema);
	return c.json({ id: await createPoll(c.env.DB, viewer(c), body) }, 201);
});

togetherRoutes.post("/polls/:id/vote", requireUser, async (c) => {
	const { optionId } = await parseBody(c, voteSchema);
	await vote(c.env.DB, viewer(c), parseId(c.req.param("id")), optionId);
	return c.json({ ok: true });
});

togetherRoutes.delete("/polls/:id/vote", requireUser, async (c) => {
	await vote(c.env.DB, viewer(c), parseId(c.req.param("id")), null);
	return c.json({ ok: true });
});

togetherRoutes.post("/polls/:id/close", requireUser, async (c) => {
	await closePollByHand(c.env.DB, viewer(c), parseId(c.req.param("id")));
	return c.json({ ok: true });
});

togetherRoutes.delete("/polls/:id", requireUser, async (c) => {
	await deletePoll(c.env.DB, viewer(c), parseId(c.req.param("id")));
	return c.json({ ok: true });
});

// ---------- Watch parties ----------

togetherRoutes.get("/parties", requireUser, async (c) => {
	const d1 = c.env.DB;
	const v = viewer(c);
	const audience = groupAudience(c);
	const [members, items] = await Promise.all([loadMembers(d1, audience), loadItems(d1, audience)]);
	return c.json<Parties>({ members, ...(await loadParties(d1, v, items)) });
});

togetherRoutes.post("/parties", requireUser, async (c) => {
	const body = await parseBody(c, createPartySchema);
	return c.json({ id: await createParty(c.env.DB, viewer(c), body) }, 201);
});

togetherRoutes.patch("/parties/:id", requireUser, async (c) => {
	const body = await parseBody(c, updatePartySchema);
	await updateParty(c.env.DB, viewer(c), parseId(c.req.param("id")), body);
	return c.json({ ok: true });
});

togetherRoutes.post("/parties/:id/rsvp", requireUser, async (c) => {
	const { status } = await parseBody(c, rsvpSchema);
	await rsvp(c.env.DB, viewer(c), parseId(c.req.param("id")), status);
	return c.json({ ok: true });
});

togetherRoutes.post("/parties/:id/cancel", requireUser, async (c) => {
	await cancelParty(c.env.DB, viewer(c), parseId(c.req.param("id")));
	return c.json({ ok: true });
});

togetherRoutes.post("/parties/:id/complete", requireUser, async (c) => {
	const body = await parseBody(c, completePartySchema);
	c.set("touched", body.attendees);
	const result = await completeParty(c.env.DB, viewer(c), parseId(c.req.param("id")), body);
	return c.json(result);
});
