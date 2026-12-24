// Group queue, personal lists, polls and watch parties: loaders and mutations.
import { HTTPException } from "hono/http-exception";
import type {
	CatalogItem,
	ListItem,
	ListView,
	Listed,
	Me,
	Member,
	OpinionTarget,
	Party,
	Poll,
	RsvpStatus,
} from "../../shared/api.ts";
import type { Catalog } from "../opinions/service.ts";
import { byRelease, itemIndex, loadCatalogRecords, targetKey } from "../opinions/service.ts";
import type { Audience, GroupCtx } from "../groups/scope.ts";
import { groupMemberIds } from "../groups/scope.ts";
import { loadLogs, todayUtc } from "../watch/load.ts";
import { latestWatchDate } from "../watch/service.ts";
import { isSeasonReleased, listUnits, watchedUnitKeys } from "../watch/stats.ts";
import { canWrapUp, isReorder, pollWinner, validClosesAt, validPartyTime } from "./rules.ts";

/** Who's acting: their id and site role, the active group, and every group they're in. */
export type Viewer = Pick<Me, "id" | "role"> & {
	groupId: number;
	groups: ReadonlyArray<Pick<GroupCtx, "id" | "role">>;
};

/** Site admins, the group's admins, and whoever made the thing can manage it. */
const canManage = (viewer: Viewer, ownerId: number | null, groupId: number | null) =>
	viewer.role === "admin" ||
	(ownerId !== null && ownerId === viewer.id) ||
	viewer.groups.some((g) => g.id === groupId && g.role === "admin");

/** True if the viewer is in that group. */
const inGroup = (viewer: Viewer, groupId: number | null) =>
	viewer.groups.some((g) => g.id === groupId);

const activity = (
	d1: D1Database,
	userId: number,
	groupId: number,
	type: string,
	target: OpinionTarget | null,
	payload: unknown,
) =>
	d1
		.prepare(
			"INSERT INTO activity (user_id, group_id, type, target_type, target_id, payload) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
		)
		.bind(
			userId,
			groupId,
			type,
			target?.targetType ?? null,
			target?.targetId ?? null,
			JSON.stringify(payload),
		);

// ---------- Items ----------

export type Items = Map<string, CatalogItem>;

/** Nobody: for loading items just to check a target exists. */
export const NOBODY: Audience = { ids: [] };

/** Every listable unit (movies, One-Shots, specials, seasons) with who in an audience has watched it. */
export async function loadItems(
	d1: D1Database,
	audience: Audience,
	catalog?: Catalog,
): Promise<Items> {
	const [records, logs] = await Promise.all([
		catalog ?? loadCatalogRecords(d1),
		loadLogs(d1, { audience }),
	]);
	const today = todayUtc();
	const titles = new Map(records.titles.map((t) => [t.id, t]));
	const seasons = new Map(records.seasons.map((s) => [s.id, s]));
	const units = listUnits(records.titles, records.seasons, today);

	const seen = new Map<string, Array<number>>();
	for (const [userId, userLogs] of logs) {
		for (const key of watchedUnitKeys(units, seasons, userLogs)) {
			const ids = seen.get(key) ?? [];
			ids.push(userId);
			seen.set(key, ids);
		}
	}

	const items: Items = new Map();
	for (const [key, item] of itemIndex(records)) {
		const season = item.targetType === "season" ? seasons.get(item.targetId) : undefined;
		const title = titles.get(season ? season.titleId : item.targetId);
		if (!title) {
			continue;
		}
		items.set(key, {
			...item,
			kind: title.kind,
			released: season ? isSeasonReleased(season, title, today) : title.status === "released",
			seenBy: (seen.get(key) ?? []).sort((a, b) => a - b),
		});
	}
	return items;
}

export const sortedItems = (items: Items) => [...items.values()].sort(byRelease);

function requireItem(items: Items, target: OpinionTarget): CatalogItem {
	const item = items.get(targetKey(target));
	if (!item) {
		throw new HTTPException(400, {
			message: "Pick a movie, One-Shot, special or a season of a show",
		});
	}
	return item;
}

// ---------- Lists ----------

type ListRow = {
	id: number;
	kind: "group" | "personal";
	ownerId: number | null;
	groupId: number | null;
	name: string;
};

const LIST_COLUMNS = "id, kind, owner_id AS ownerId, group_id AS groupId, name";

/** A group's queue, created on first use. */
async function groupList(d1: D1Database, groupId: number): Promise<ListRow> {
	const [, found] = await d1.batch<ListRow>([
		d1
			.prepare(
				"INSERT INTO lists (kind, group_id, name) VALUES ('group', ?1, 'Group queue') ON CONFLICT DO NOTHING",
			)
			.bind(groupId),
		d1
			.prepare(`SELECT ${LIST_COLUMNS} FROM lists WHERE kind = 'group' AND group_id = ?1`)
			.bind(groupId),
	]);
	const row = found?.results[0];
	if (!row) {
		throw new Error("group list missing");
	}
	return row;
}

/** A member's personal list, created on first use. */
async function personalList(d1: D1Database, userId: number): Promise<ListRow> {
	const [, found] = await d1.batch<ListRow>([
		d1
			.prepare(
				"INSERT INTO lists (kind, owner_id, name) VALUES ('personal', ?1, 'My watchlist') ON CONFLICT DO NOTHING",
			)
			.bind(userId),
		d1
			.prepare(`SELECT ${LIST_COLUMNS} FROM lists WHERE kind = 'personal' AND owner_id = ?1`)
			.bind(userId),
	]);
	const row = found?.results[0];
	if (!row) {
		throw new Error("personal list missing");
	}
	return row;
}

async function listOfItem(d1: D1Database, itemId: number): Promise<ListRow> {
	const row = await d1
		.prepare(
			`SELECT l.id, l.kind, l.owner_id AS ownerId, l.group_id AS groupId, l.name FROM list_items i
			JOIN lists l ON l.id = i.list_id WHERE i.id = ?1`,
		)
		.bind(itemId)
		.first<ListRow>();
	if (!row) {
		throw new HTTPException(404, { message: "That item isn't on a list" });
	}
	return row;
}

/** Anyone in the group can edit its queue; personal lists are their owner's. */
function requireListEditor(list: ListRow, viewer: Viewer) {
	if (list.kind === "group" && !inGroup(viewer, list.groupId)) {
		throw new HTTPException(404, { message: "List not found" });
	}
	if (list.kind === "personal" && list.ownerId !== viewer.id) {
		throw new HTTPException(403, { message: "That's someone else's list" });
	}
}

export async function addListItem(
	d1: D1Database,
	viewer: Viewer,
	input: OpinionTarget & { list: "group" | "mine"; note?: string | null },
): Promise<number> {
	requireItem(await loadItems(d1, NOBODY), input);
	const list =
		input.list === "group"
			? await groupList(d1, viewer.groupId)
			: await personalList(d1, viewer.id);
	const row = await d1
		.prepare(
			`INSERT INTO list_items (list_id, target_type, target_id, added_by, note, position)
			VALUES (?1, ?2, ?3, ?4, ?5,
				(SELECT COALESCE(MAX(position) + 1, 0) FROM list_items WHERE list_id = ?1))
			ON CONFLICT DO NOTHING RETURNING id`,
		)
		.bind(list.id, input.targetType, input.targetId, viewer.id, input.note?.trim() || null)
		.first<{ id: number }>();
	if (!row) {
		throw new HTTPException(409, { message: "It's already on that list" });
	}
	return row.id;
}

export async function setListNote(
	d1: D1Database,
	viewer: Viewer,
	itemId: number,
	note: string | null,
): Promise<void> {
	requireListEditor(await listOfItem(d1, itemId), viewer);
	await d1
		.prepare("UPDATE list_items SET note = ?2 WHERE id = ?1")
		.bind(itemId, note?.trim() || null)
		.run();
}

export async function removeListItem(
	d1: D1Database,
	viewer: Viewer,
	itemId: number,
): Promise<void> {
	requireListEditor(await listOfItem(d1, itemId), viewer);
	await d1.prepare("DELETE FROM list_items WHERE id = ?1").bind(itemId).run();
}

const ORDER_ROWS_PER_UPDATE = 45; // 2 params per row, under D1's 100

export async function reorderList(
	d1: D1Database,
	viewer: Viewer,
	listId: number,
	itemIds: Array<number>,
): Promise<void> {
	const list = await d1
		.prepare(`SELECT ${LIST_COLUMNS} FROM lists WHERE id = ?1`)
		.bind(listId)
		.first<ListRow>();
	if (!list) {
		throw new HTTPException(404, { message: "List not found" });
	}
	requireListEditor(list, viewer);
	const { results } = await d1
		.prepare("SELECT id FROM list_items WHERE list_id = ?1")
		.bind(listId)
		.all<{ id: number }>();
	if (
		!isReorder(
			results.map((r) => r.id),
			itemIds,
		)
	) {
		throw new HTTPException(409, { message: "The list changed while you were editing it" });
	}
	const statements: Array<D1PreparedStatement> = [];
	for (let i = 0; i < itemIds.length; i += ORDER_ROWS_PER_UPDATE) {
		const chunk = itemIds.slice(i, i + ORDER_ROWS_PER_UPDATE);
		statements.push(
			d1
				.prepare(
					`UPDATE list_items SET position = CASE id ${chunk.map(() => "WHEN ? THEN ?").join(" ")} END
					WHERE id IN (${chunk.map(() => "?").join(", ")})`,
				)
				.bind(...chunk.flatMap((id, j) => [id, i + j]), ...chunk),
		);
	}
	if (statements.length > 0) {
		await d1.batch(statements);
	}
}

type ListItemRow = {
	id: number;
	listId: number;
	targetType: "title" | "season";
	targetId: number;
	note: string | null;
	addedBy: number | null;
	createdAt: number;
};

async function loadListItems(d1: D1Database, items: Items, listIds: Array<number>) {
	if (listIds.length === 0) {
		return new Map<number, Array<ListItem>>();
	}
	const { results } = await d1
		.prepare(
			`SELECT id, list_id AS listId, target_type AS targetType, target_id AS targetId, note,
				added_by AS addedBy, created_at AS createdAt
			FROM list_items WHERE list_id IN (${listIds.map(() => "?").join(", ")})
			ORDER BY list_id, position, id`,
		)
		.bind(...listIds)
		.all<ListItemRow>();
	const byList = new Map<number, Array<ListItem>>();
	for (const r of results) {
		const item = items.get(targetKey(r));
		if (!item) {
			continue;
		}
		const list = byList.get(r.listId) ?? [];
		list.push({ id: r.id, item, note: r.note, addedBy: r.addedBy, createdAt: r.createdAt });
		byList.set(r.listId, list);
	}
	return byList;
}

/** A group's queue, and the personal lists of the members given (the group, or one person). */
export async function loadLists(
	d1: D1Database,
	groupId: number | null,
	members: Array<Member>,
	items: Items,
): Promise<{ group: ListView | null; personal: Array<ListView> }> {
	const group = groupId === null ? null : await groupList(d1, groupId);
	const ownerIds = members.map((m) => m.id);
	const { results: personalRows } = ownerIds.length
		? await d1
				.prepare(
					`SELECT ${LIST_COLUMNS} FROM lists WHERE kind = 'personal'
					AND owner_id IN (${ownerIds.map(() => "?").join(", ")}) ORDER BY id`,
				)
				.bind(...ownerIds)
				.all<ListRow>()
		: { results: [] };
	const byOwner = new Map(personalRows.map((l) => [l.ownerId, l]));
	const itemsByList = await loadListItems(d1, items, [
		...(group ? [group.id] : []),
		...personalRows.map((l) => l.id),
	]);
	const view = ({ groupId: _g, ...l }: ListRow): ListView => ({
		...l,
		items: itemsByList.get(l.id) ?? [],
	});
	return {
		group: group ? view(group) : null,
		personal: members.map((m) => {
			const own = byOwner.get(m.id);
			return own
				? view(own)
				: { id: null, kind: "personal", ownerId: m.id, name: "My watchlist", items: [] };
		}),
	};
}

/** A group's queue, top first (Home). */
export async function loadQueue(
	d1: D1Database,
	items: Items,
	groupId: number,
): Promise<Array<ListItem>> {
	const group = await groupList(d1, groupId);
	return (await loadListItems(d1, items, [group.id])).get(group.id) ?? [];
}

/** List item ids of a title (and its seasons) on the group queue and the viewer's list. */
export async function listedForTitle(
	d1: D1Database,
	viewerId: number,
	titleId: number,
	groupId: number | null,
): Promise<(target: OpinionTarget) => Listed> {
	const { results } = await d1
		.prepare(
			`SELECT i.id, i.target_type AS targetType, i.target_id AS targetId, l.kind
			FROM list_items i JOIN lists l ON l.id = i.list_id
			WHERE ((l.kind = 'group' AND l.group_id = ?3) OR l.owner_id = ?1) AND (
				(i.target_type = 'title' AND i.target_id = ?2)
				OR (i.target_type = 'season' AND i.target_id IN (SELECT id FROM seasons WHERE title_id = ?2)))`,
		)
		.bind(viewerId, titleId, groupId)
		.all<OpinionTarget & { id: number; kind: "group" | "personal" }>();
	return (target) => {
		const key = targetKey(target);
		const rows = results.filter((r) => targetKey(r) === key);
		return {
			group: rows.find((r) => r.kind === "group")?.id ?? null,
			mine: rows.find((r) => r.kind === "personal")?.id ?? null,
		};
	};
}

// ---------- Polls ----------

type PollRow = {
	id: number;
	groupId: number | null;
	question: string;
	createdBy: number | null;
	createdAt: number;
	closesAt: number | null;
	status: "open" | "closed";
	winnerItem: number | null;
};

type OptionRow = { id: number; pollId: number; targetType: "title" | "season"; targetId: number };

async function voteCounts(d1: D1Database, pollIds: Array<number>) {
	if (pollIds.length === 0) {
		return { options: [], votes: [] };
	}
	const marks = pollIds.map(() => "?").join(", ");
	const [options, votes] = await Promise.all([
		d1
			.prepare(
				`SELECT id, poll_id AS pollId, target_type AS targetType, target_id AS targetId
				FROM poll_options WHERE poll_id IN (${marks}) ORDER BY id`,
			)
			.bind(...pollIds)
			.all<OptionRow>(),
		d1
			.prepare(
				`SELECT poll_id AS pollId, user_id AS userId, option_id AS optionId
				FROM poll_votes WHERE poll_id IN (${marks}) ORDER BY user_id`,
			)
			.bind(...pollIds)
			.all<{ pollId: number; userId: number; optionId: number }>(),
	]);
	return { options: options.results, votes: votes.results };
}

/**
 * Closes polls: the given ones, or every open poll whose closing time has passed.
 * Stores the winner and posts a `poll_closed` event once per poll.
 */
export async function closePolls(
	d1: D1Database,
	pollIds?: Array<number>,
	now = Date.now(),
): Promise<void> {
	const ids =
		pollIds ??
		(
			await d1
				.prepare(
					"SELECT id FROM polls WHERE status = 'open' AND closes_at IS NOT NULL AND closes_at <= ?1",
				)
				.bind(now)
				.all<{ id: number }>()
		).results.map((r) => r.id);
	if (ids.length === 0) {
		return;
	}
	const { options, votes } = await voteCounts(d1, ids);
	const statements: Array<D1PreparedStatement> = [];
	for (const pollId of ids) {
		const { winnerOptionId, tied } = pollWinner(
			options
				.filter((o) => o.pollId === pollId)
				.map((o) => ({ id: o.id, votes: votes.filter((v) => v.optionId === o.id).length })),
		);
		// Guarded on status so a poll closed twice at once posts one event.
		statements.push(
			d1
				.prepare(
					`INSERT INTO activity (user_id, group_id, type, payload)
					SELECT created_by, group_id, 'poll_closed', ?2 FROM polls WHERE id = ?1 AND status = 'open'`,
				)
				.bind(pollId, JSON.stringify({ pollId, winnerOptionId, tied })),
			d1
				.prepare(
					"UPDATE polls SET status = 'closed', winner_item = ?2, closes_at = COALESCE(MIN(closes_at, ?3), ?3) WHERE id = ?1 AND status = 'open'",
				)
				.bind(pollId, winnerOptionId, now),
		);
	}
	await d1.batch(statements);
}

export async function createPoll(
	d1: D1Database,
	viewer: Viewer,
	input: { question: string; options: Array<OpinionTarget>; closesAt?: number | null },
	now = Date.now(),
): Promise<number> {
	const items = await loadItems(d1, NOBODY);
	for (const o of input.options) {
		requireItem(items, o);
	}
	const keys = input.options.map(targetKey);
	if (new Set(keys).size !== keys.length) {
		throw new HTTPException(400, { message: "Each option can only be listed once" });
	}
	const closesAt = input.closesAt ?? null;
	if (closesAt !== null && !validClosesAt(closesAt, now)) {
		throw new HTTPException(400, { message: "Voting has to end within the next 30 days" });
	}
	const poll = await d1
		.prepare(
			"INSERT INTO polls (group_id, created_by, question, closes_at) VALUES (?1, ?2, ?3, ?4) RETURNING id",
		)
		.bind(viewer.groupId, viewer.id, input.question.trim(), closesAt)
		.first<{ id: number }>();
	if (!poll) {
		throw new Error("poll insert failed");
	}
	await d1.batch([
		d1
			.prepare(
				`INSERT INTO poll_options (poll_id, target_type, target_id) VALUES ${input.options
					.map(() => "(?, ?, ?)")
					.join(", ")}`,
			)
			.bind(...input.options.flatMap((o) => [poll.id, o.targetType, o.targetId])),
		activity(d1, viewer.id, viewer.groupId, "poll_opened", null, {
			pollId: poll.id,
			question: input.question.trim(),
		}),
	]);
	return poll.id;
}

const POLL_COLUMNS = `id, group_id AS groupId, question, created_by AS createdBy, created_at AS createdAt,
	closes_at AS closesAt, status, winner_item AS winnerItem`;

/** A poll in one of the viewer's groups (others are 404). */
async function requirePoll(
	d1: D1Database,
	viewer: Viewer,
	pollId: number,
	now = Date.now(),
): Promise<PollRow> {
	await closePolls(d1, undefined, now);
	const poll = await d1
		.prepare(`SELECT ${POLL_COLUMNS} FROM polls WHERE id = ?1`)
		.bind(pollId)
		.first<PollRow>();
	if (!poll || !inGroup(viewer, poll.groupId)) {
		throw new HTTPException(404, { message: "Poll not found" });
	}
	return poll;
}

export async function vote(
	d1: D1Database,
	viewer: Viewer,
	pollId: number,
	optionId: number | null,
): Promise<void> {
	const poll = await requirePoll(d1, viewer, pollId);
	if (poll.status !== "open") {
		throw new HTTPException(409, { message: "Voting has closed" });
	}
	if (optionId === null) {
		await d1
			.prepare("DELETE FROM poll_votes WHERE poll_id = ?1 AND user_id = ?2")
			.bind(pollId, viewer.id)
			.run();
		return;
	}
	const option = await d1
		.prepare("SELECT id FROM poll_options WHERE id = ?1 AND poll_id = ?2")
		.bind(optionId, pollId)
		.first();
	if (!option) {
		throw new HTTPException(400, { message: "That isn't an option in this poll" });
	}
	await d1
		.prepare(
			`INSERT INTO poll_votes (poll_id, user_id, option_id) VALUES (?1, ?2, ?3)
			ON CONFLICT (poll_id, user_id) DO UPDATE SET option_id = excluded.option_id`,
		)
		.bind(pollId, viewer.id, optionId)
		.run();
}

export async function closePollByHand(
	d1: D1Database,
	viewer: Viewer,
	pollId: number,
): Promise<void> {
	const poll = await requirePoll(d1, viewer, pollId);
	if (!canManage(viewer, poll.createdBy, poll.groupId)) {
		throw new HTTPException(403, { message: "Only whoever started the poll can close it" });
	}
	if (poll.status === "open") {
		await closePolls(d1, [pollId]);
	}
}

export async function deletePoll(d1: D1Database, viewer: Viewer, pollId: number): Promise<void> {
	const poll = await requirePoll(d1, viewer, pollId);
	if (!canManage(viewer, poll.createdBy, poll.groupId)) {
		throw new HTTPException(403, { message: "Only whoever started the poll can delete it" });
	}
	await d1.prepare("DELETE FROM polls WHERE id = ?1").bind(pollId).run();
}

export async function loadPolls(
	d1: D1Database,
	viewer: Viewer,
	items: Items,
	opts: { status?: "open"; closedLimit?: number } = {},
): Promise<{ open: Array<Poll>; closed: Array<Poll> }> {
	await closePolls(d1);
	const { results: rows } = await d1
		.prepare(
			`SELECT ${POLL_COLUMNS} FROM polls
			WHERE group_id = ?2 AND (status = 'open' OR ?1 = 0)
			ORDER BY created_at DESC, id DESC`,
		)
		.bind(opts.status === "open" ? 1 : 0, viewer.groupId)
		.all<PollRow>();
	const open = rows.filter((p) => p.status === "open");
	const closed = rows.filter((p) => p.status === "closed").slice(0, opts.closedLimit ?? 20);
	const shown = [...open, ...closed];
	const ids = shown.map((p) => p.id);
	const { options, votes } = await voteCounts(d1, ids);
	const parties =
		ids.length === 0
			? []
			: (
					await d1
						.prepare(
							`SELECT poll_id AS pollId, MAX(id) AS id FROM parties
							WHERE status != 'cancelled' AND poll_id IN (${ids.map(() => "?").join(", ")})
							GROUP BY poll_id`,
						)
						.bind(...ids)
						.all<{ pollId: number; id: number }>()
				).results;

	const view = (p: PollRow): Poll => {
		const pollOptions = options
			.filter((o) => o.pollId === p.id)
			.flatMap((o) => {
				const item = items.get(targetKey(o));
				return item
					? [
							{
								id: o.id,
								item,
								votes: votes.filter((v) => v.optionId === o.id).map((v) => v.userId),
							},
						]
					: [];
			});
		const { tied } = pollWinner(pollOptions.map((o) => ({ id: o.id, votes: o.votes.length })));
		return {
			id: p.id,
			question: p.question,
			createdBy: p.createdBy,
			createdAt: p.createdAt,
			closesAt: p.closesAt,
			status: p.status,
			options: pollOptions,
			myVote: votes.find((v) => v.pollId === p.id && v.userId === viewer.id)?.optionId ?? null,
			winnerOptionId: p.status === "closed" ? p.winnerItem : null,
			tied: p.status === "closed" && p.winnerItem !== null && tied,
			partyId: parties.find((x) => x.pollId === p.id)?.id ?? null,
			canManage: canManage(viewer, p.createdBy, p.groupId),
		};
	};
	return { open: open.map(view), closed: closed.map(view) };
}

// ---------- Watch parties ----------

type PartyRow = {
	id: number;
	groupId: number | null;
	hostId: number | null;
	targetType: "title" | "season";
	targetId: number;
	scheduledAt: number;
	location: string | null;
	notes: string | null;
	status: "planned" | "completed" | "cancelled";
	pollId: number | null;
	completedAt: number | null;
};

const PARTY_COLUMNS = `id, group_id AS groupId, host_id AS hostId, target_type AS targetType, target_id AS targetId,
	scheduled_at AS scheduledAt, location, notes, status, poll_id AS pollId, completed_at AS completedAt`;

/** A party in one of the viewer's groups (others are 404). */
async function requireParty(d1: D1Database, viewer: Viewer, partyId: number): Promise<PartyRow> {
	const party = await d1
		.prepare(`SELECT ${PARTY_COLUMNS} FROM parties WHERE id = ?1`)
		.bind(partyId)
		.first<PartyRow>();
	if (!party || !inGroup(viewer, party.groupId)) {
		throw new HTTPException(404, { message: "Party not found" });
	}
	return party;
}

function requirePlannedHost(party: PartyRow, viewer: Viewer, action: string) {
	if (!canManage(viewer, party.hostId, party.groupId)) {
		throw new HTTPException(403, { message: `Only the host can ${action} this party` });
	}
	if (party.status !== "planned") {
		throw new HTTPException(409, { message: `This party is already ${party.status}` });
	}
}

export async function createParty(
	d1: D1Database,
	viewer: Viewer,
	input: OpinionTarget & {
		scheduledAt: number;
		location?: string | null;
		notes?: string | null;
		pollId?: number | null;
	},
	now = Date.now(),
): Promise<number> {
	requireItem(await loadItems(d1, NOBODY), input);
	if (!validPartyTime(input.scheduledAt, now)) {
		throw new HTTPException(400, {
			message: "Pick a time within the next year (or the last month)",
		});
	}
	if (input.pollId) {
		const poll = await d1
			.prepare("SELECT id FROM polls WHERE id = ?1 AND group_id = ?2")
			.bind(input.pollId, viewer.groupId)
			.first();
		if (!poll) {
			throw new HTTPException(400, { message: "That poll doesn't exist" });
		}
	}
	const party = await d1
		.prepare(
			`INSERT INTO parties (host_id, target_type, target_id, scheduled_at, location, notes, poll_id, group_id)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING id`,
		)
		.bind(
			viewer.id,
			input.targetType,
			input.targetId,
			input.scheduledAt,
			input.location?.trim() || null,
			input.notes?.trim() || null,
			input.pollId ?? null,
			viewer.groupId,
		)
		.first<{ id: number }>();
	if (!party) {
		throw new Error("party insert failed");
	}
	await d1.batch([
		d1
			.prepare("INSERT INTO party_rsvps (party_id, user_id, status) VALUES (?1, ?2, 'going')")
			.bind(party.id, viewer.id),
		activity(d1, viewer.id, viewer.groupId, "party_scheduled", input, {
			partyId: party.id,
			scheduledAt: input.scheduledAt,
		}),
	]);
	return party.id;
}

export async function updateParty(
	d1: D1Database,
	viewer: Viewer,
	partyId: number,
	input: { scheduledAt?: number; location?: string | null; notes?: string | null },
	now = Date.now(),
): Promise<void> {
	const party = await requireParty(d1, viewer, partyId);
	requirePlannedHost(party, viewer, "edit");
	if (input.scheduledAt !== undefined && !validPartyTime(input.scheduledAt, now)) {
		throw new HTTPException(400, {
			message: "Pick a time within the next year (or the last month)",
		});
	}
	await d1
		.prepare("UPDATE parties SET scheduled_at = ?2, location = ?3, notes = ?4 WHERE id = ?1")
		.bind(
			partyId,
			input.scheduledAt ?? party.scheduledAt,
			input.location === undefined ? party.location : input.location?.trim() || null,
			input.notes === undefined ? party.notes : input.notes?.trim() || null,
		)
		.run();
}

export async function rsvp(
	d1: D1Database,
	viewer: Viewer,
	partyId: number,
	status: "going" | "maybe" | "no",
): Promise<void> {
	const party = await requireParty(d1, viewer, partyId);
	if (party.status !== "planned") {
		throw new HTTPException(409, { message: `This party is already ${party.status}` });
	}
	await d1
		.prepare(
			`INSERT INTO party_rsvps (party_id, user_id, status) VALUES (?1, ?2, ?3)
			ON CONFLICT (party_id, user_id) DO UPDATE SET status = excluded.status`,
		)
		.bind(partyId, viewer.id, status)
		.run();
}

export async function cancelParty(d1: D1Database, viewer: Viewer, partyId: number): Promise<void> {
	requirePlannedHost(await requireParty(d1, viewer, partyId), viewer, "cancel");
	await d1
		.prepare("UPDATE parties SET status = 'cancelled' WHERE id = ?1 AND status = 'planned'")
		.bind(partyId)
		.run();
}

/**
 * Completes a party: everyone who attended gets a watch logged (source 'party', the party's date),
 * their RSVP becomes 'attended', and a `party_completed` event is posted. All in one transaction,
 * guarded on the party still being planned so it can't be completed twice.
 */
export async function completeParty(
	d1: D1Database,
	viewer: Viewer,
	partyId: number,
	input: { attendees: Array<number>; watchedOn: string },
	now = Date.now(),
): Promise<{ logged: number }> {
	const party = await requireParty(d1, viewer, partyId);
	requirePlannedHost(party, viewer, "complete");
	if (!canWrapUp(party.scheduledAt, now)) {
		throw new HTTPException(400, {
			message: "This party hasn't started yet. If you watched earlier, change its time first.",
		});
	}
	const item = requireItem(await loadItems(d1, NOBODY), party);
	if (!item.released) {
		throw new HTTPException(400, {
			message: "That hasn't been released yet, so nobody can have watched it",
		});
	}
	if (input.watchedOn > latestWatchDate()) {
		throw new HTTPException(400, { message: "This party hasn't happened yet" });
	}
	// Attendees come from the party's group.
	const known = new Set(party.groupId === null ? [] : await groupMemberIds(d1, party.groupId));
	const attendees = [...new Set(input.attendees)];
	if (attendees.some((id) => !known.has(id))) {
		throw new HTTPException(400, { message: "Attendees have to be in the group" });
	}

	const planned = "EXISTS (SELECT 1 FROM parties WHERE id = ?1 AND status = 'planned')";
	// Numbered placeholders for the attendee ids, starting at ?start.
	const marksFrom = (start: number) => attendees.map((_, i) => `?${i + start}`).join(", ");
	const statements: Array<D1PreparedStatement> = [];
	if (attendees.length > 0) {
		statements.push(
			d1
				.prepare(
					`INSERT INTO watch_logs (user_id, target_type, target_id, watched_on, source, party_id)
					SELECT id, ?2, ?3, ?4, 'party', ?1 FROM users WHERE id IN (${marksFrom(5)}) AND ${planned}`,
				)
				.bind(partyId, party.targetType, party.targetId, input.watchedOn, ...attendees),
			d1
				.prepare(
					`INSERT INTO party_rsvps (party_id, user_id, status)
					SELECT ?1, id, 'attended' FROM users WHERE id IN (${marksFrom(2)}) AND ${planned}
					ON CONFLICT (party_id, user_id) DO UPDATE SET status = 'attended'`,
				)
				.bind(partyId, ...attendees),
		);
	}
	statements.push(
		d1
			.prepare(
				`INSERT INTO activity (user_id, type, target_type, target_id, payload, group_id)
				SELECT ?2, 'party_completed', ?3, ?4, ?5, ?6 WHERE ${planned}`,
			)
			.bind(
				partyId,
				viewer.id,
				party.targetType,
				party.targetId,
				JSON.stringify({ partyId, attendees, watchedOn: input.watchedOn }),
				party.groupId,
			),
		d1
			.prepare(
				"UPDATE parties SET status = 'completed', completed_at = ?2 WHERE id = ?1 AND status = 'planned'",
			)
			.bind(partyId, now),
	);
	const results = await d1.batch(statements);
	if ((results.at(-1)?.meta.changes ?? 0) === 0) {
		throw new HTTPException(409, { message: "This party was already completed" });
	}
	return { logged: attendees.length };
}

export async function loadParties(
	d1: D1Database,
	viewer: Viewer,
	items: Items,
	opts: { planned?: boolean; pastLimit?: number } = {},
): Promise<{ upcoming: Array<Party>; past: Array<Party> }> {
	const [planned, past] = await Promise.all([
		d1
			.prepare(
				`SELECT ${PARTY_COLUMNS} FROM parties WHERE status = 'planned' AND group_id = ?1
				ORDER BY scheduled_at, id`,
			)
			.bind(viewer.groupId)
			.all<PartyRow>(),
		d1
			.prepare(
				`SELECT ${PARTY_COLUMNS} FROM parties WHERE status != 'planned' AND group_id = ?2
				ORDER BY scheduled_at DESC, id DESC LIMIT ?1`,
			)
			.bind(opts.planned ? 0 : (opts.pastLimit ?? 30), viewer.groupId)
			.all<PartyRow>(),
	]);
	const rows = [...planned.results, ...past.results];
	const ids = rows.map((r) => r.id);
	const rsvps =
		ids.length === 0
			? []
			: (
					await d1
						.prepare(
							`SELECT party_id AS partyId, user_id AS userId, status FROM party_rsvps
							WHERE party_id IN (${ids.map(() => "?").join(", ")}) ORDER BY user_id`,
						)
						.bind(...ids)
						.all<{ partyId: number; userId: number; status: RsvpStatus }>()
				).results;

	const view = (p: PartyRow): Array<Party> => {
		const item = items.get(targetKey(p));
		if (!item) {
			return [];
		}
		const own = rsvps.filter((r) => r.partyId === p.id);
		return [
			{
				id: p.id,
				hostId: p.hostId,
				item,
				scheduledAt: p.scheduledAt,
				location: p.location,
				notes: p.notes,
				status: p.status,
				rsvps: own.map(({ userId, status }) => ({ userId, status })),
				myRsvp: own.find((r) => r.userId === viewer.id)?.status ?? null,
				pollId: p.pollId,
				completedAt: p.completedAt,
				canManage: canManage(viewer, p.hostId, p.groupId),
			},
		];
	};
	return {
		upcoming: planned.results.flatMap(view),
		past: past.results.flatMap(view),
	};
}
