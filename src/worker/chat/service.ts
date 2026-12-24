// Chat loaders and mutations. Live delivery is the hub's job (./hub.ts); D1 is the record.

import { HTTPException } from "hono/http-exception";
import type {
	ChatInbox,
	ChatMessage,
	ChatThreadSummary,
	ChatThreadView,
	Member,
	Role,
	TierItem,
} from "../../shared/api.ts";
import { CHAT_PAGE } from "../../shared/api.ts";
import { itemIndex, loadCatalogRecords, watchedKeys } from "../opinions/service.ts";
import { loadMembers } from "../watch/load.ts";
import type { ParsedRef } from "./rules.ts";
import { groupReactions, parseRef, preview, threadRef } from "./rules.ts";

export type Viewer = { id: number; role: Role };

type MessageRow = {
	id: number;
	thread: string;
	userId: number;
	body: string;
	spoiler: number;
	attachType: "title" | "season" | null;
	attachId: number | null;
	createdAt: number;
	editedAt: number | null;
	deletedAt: number | null;
};

const MESSAGE_COLUMNS = `id, thread, user_id AS userId, body, spoiler, attach_type AS attachType,
	attach_id AS attachId, created_at AS createdAt, edited_at AS editedAt, deleted_at AS deletedAt`;

const notFound = (message = "Chat not found") => new HTTPException(404, { message });

type Context = {
	parsed: ParsedRef;
	ref: string;
	item: TierItem | null;
	other: Member | null;
	viewerWatched: boolean;
	members: Array<Member>;
	items: Map<string, TierItem>;
};

/** Checks the viewer can use this thread and loads what every chat call needs. */
async function resolve(d1: D1Database, viewer: Viewer, ref: string): Promise<Context> {
	const parsed = parseRef(ref, viewer.id);
	if (!parsed) {
		throw notFound();
	}
	const [members, catalog] = await Promise.all([loadMembers(d1), loadCatalogRecords(d1)]);
	const items = itemIndex(catalog);
	let item: TierItem | null = null;
	let other: Member | null = null;
	let viewerWatched = true;
	if (parsed.kind === "item") {
		item = items.get(parsed.thread) ?? null;
		if (!item) {
			throw notFound("Nothing to discuss there");
		}
		viewerWatched = (await watchedKeys(d1, viewer.id, catalog)).has(parsed.thread);
	} else if (parsed.kind === "dm") {
		other = members.find((m) => m.id === parsed.otherId) ?? null;
		// Placeholders can't sign in, so there's nobody to talk to.
		if (!other?.username) {
			throw notFound("No member to message there");
		}
	}
	const canonical = parsed.kind === "dm" ? `dm:${parsed.otherId}` : parsed.thread;
	return { parsed, ref: canonical, item, other, viewerWatched, members, items };
}

async function reactionsFor(d1: D1Database, ids: Array<number>) {
	if (ids.length === 0) {
		return new Map<number, Array<{ emoji: string; userId: number }>>();
	}
	const { results } = await d1
		.prepare(
			`SELECT message_id AS messageId, user_id AS userId, emoji FROM chat_reactions
			WHERE message_id IN (${ids.map(() => "?").join(", ")}) ORDER BY created_at, user_id`,
		)
		.bind(...ids)
		.all<{ messageId: number; userId: number; emoji: string }>();
	return Map.groupBy(results, (r) => r.messageId);
}

function toMessage(
	row: MessageRow,
	items: Map<string, TierItem>,
	reactions: Array<{ emoji: string; userId: number }>,
): ChatMessage {
	const deleted = row.deletedAt !== null;
	return {
		id: row.id,
		thread: row.thread,
		userId: row.userId,
		body: deleted ? "" : row.body,
		spoiler: row.spoiler === 1,
		item:
			deleted || !row.attachType || row.attachId === null
				? null
				: (items.get(`${row.attachType}:${row.attachId}`) ?? null),
		createdAt: row.createdAt,
		editedAt: row.editedAt,
		deleted,
		reactions: deleted ? [] : groupReactions(reactions),
	};
}

async function messagesById(d1: D1Database, items: Map<string, TierItem>, ids: Array<number>) {
	if (ids.length === 0) {
		return [];
	}
	const [{ results }, reactions] = await Promise.all([
		d1
			.prepare(
				`SELECT ${MESSAGE_COLUMNS} FROM chat_messages WHERE id IN (${ids.map(() => "?").join(", ")}) ORDER BY id`,
			)
			.bind(...ids)
			.all<MessageRow>(),
		reactionsFor(d1, ids),
	]);
	return results.map((r) => toMessage(r, items, reactions.get(r.id) ?? []));
}

export async function loadThread(
	d1: D1Database,
	viewer: Viewer,
	ref: string,
	before?: number,
): Promise<ChatThreadView> {
	const ctx = await resolve(d1, viewer, ref);
	const thread = ctx.parsed.thread;
	const [{ results }, read] = await Promise.all([
		d1
			.prepare(
				`SELECT ${MESSAGE_COLUMNS} FROM chat_messages WHERE thread = ?1 AND id < ?2
				ORDER BY id DESC LIMIT ?3`,
			)
			.bind(thread, before ?? Number.MAX_SAFE_INTEGER, CHAT_PAGE + 1)
			.all<MessageRow>(),
		d1
			.prepare(
				"SELECT last_read_id AS lastReadId FROM chat_reads WHERE user_id = ?1 AND thread = ?2",
			)
			.bind(viewer.id, thread)
			.first<{ lastReadId: number }>(),
	]);
	const page = results.slice(0, CHAT_PAGE).reverse();
	const reactions = await reactionsFor(
		d1,
		page.map((r) => r.id),
	);
	return {
		thread,
		ref: ctx.ref,
		kind: ctx.parsed.kind,
		item: ctx.item,
		other: ctx.other,
		viewerWatched: ctx.viewerWatched,
		members: ctx.members,
		messages: page.map((r) => toMessage(r, ctx.items, reactions.get(r.id) ?? [])),
		hasMore: results.length > CHAT_PAGE,
		lastReadId: read?.lastReadId ?? 0,
		following: ctx.parsed.kind !== "item" || read !== null,
	};
}

/**
 * Moves the viewer's read marker forward (never back, never past the newest message). With
 * `create` false it only moves an existing marker: reading an item thread doesn't follow it.
 */
async function markReadAt(
	d1: D1Database,
	userId: number,
	thread: string,
	lastId: number,
	create = true,
) {
	if (!create) {
		const moved = await d1
			.prepare(
				`UPDATE chat_reads SET updated_at = ?4, last_read_id = MAX(last_read_id,
					MIN(?3, (SELECT COALESCE(MAX(id), 0) FROM chat_messages WHERE thread = ?2)))
				WHERE user_id = ?1 AND thread = ?2 RETURNING last_read_id AS lastReadId`,
			)
			.bind(userId, thread, lastId, Date.now())
			.first<{ lastReadId: number }>();
		return moved?.lastReadId ?? 0;
	}
	const row = await d1
		.prepare(
			`INSERT INTO chat_reads (user_id, thread, last_read_id, updated_at)
			VALUES (?1, ?2, MIN(?3, (SELECT COALESCE(MAX(id), 0) FROM chat_messages WHERE thread = ?2)), ?4)
			ON CONFLICT (user_id, thread) DO UPDATE SET
				last_read_id = MAX(last_read_id, excluded.last_read_id), updated_at = excluded.updated_at
			RETURNING last_read_id AS lastReadId`,
		)
		.bind(userId, thread, lastId, Date.now())
		.first<{ lastReadId: number }>();
	return row?.lastReadId ?? 0;
}

export async function markRead(
	d1: D1Database,
	viewer: Viewer,
	ref: string,
	lastId: number,
): Promise<{ thread: string; lastReadId: number }> {
	const ctx = await resolve(d1, viewer, ref);
	return {
		thread: ctx.parsed.thread,
		lastReadId: await markReadAt(
			d1,
			viewer.id,
			ctx.parsed.thread,
			lastId,
			ctx.parsed.kind !== "item",
		),
	};
}

/** Following an item thread without posting: a read marker at the newest message. */
export async function follow(
	d1: D1Database,
	viewer: Viewer,
	ref: string,
	on: boolean,
): Promise<{ thread: string }> {
	const ctx = await resolve(d1, viewer, ref);
	const thread = ctx.parsed.thread;
	if (on) {
		await markReadAt(d1, viewer.id, thread, Number.MAX_SAFE_INTEGER);
	} else {
		await d1
			.prepare("DELETE FROM chat_reads WHERE user_id = ?1 AND thread = ?2")
			.bind(viewer.id, thread)
			.run();
	}
	return { thread };
}

export async function postMessage(
	d1: D1Database,
	viewer: Viewer,
	ref: string,
	input: {
		body: string;
		spoiler?: boolean;
		item?: { targetType: "title" | "season"; targetId: number } | null;
	},
): Promise<ChatMessage> {
	const ctx = await resolve(d1, viewer, ref);
	const attach = input.item ? `${input.item.targetType}:${input.item.targetId}` : null;
	if (attach && !ctx.items.has(attach)) {
		throw new HTTPException(400, { message: "Share a movie, One-Shot, special or a season" });
	}
	const row = await d1
		.prepare(
			`INSERT INTO chat_messages (thread, user_id, body, spoiler, attach_type, attach_id, created_at)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id`,
		)
		.bind(
			ctx.parsed.thread,
			viewer.id,
			input.body,
			// Item threads blur by watch state instead.
			ctx.parsed.kind !== "item" && input.spoiler ? 1 : 0,
			input.item?.targetType ?? null,
			input.item?.targetId ?? null,
			Date.now(),
		)
		.first<{ id: number }>();
	if (!row) {
		throw new HTTPException(500, { message: "Couldn't send that" });
	}
	// You've read your own message; posting in an item thread also follows it.
	await markReadAt(d1, viewer.id, ctx.parsed.thread, row.id);
	const [message] = await messagesById(d1, ctx.items, [row.id]);
	if (!message) {
		throw new HTTPException(500, { message: "Couldn't send that" });
	}
	return message;
}

/** A message the viewer can see, or 404 (DMs between others don't exist as far as they know). */
async function visibleMessage(d1: D1Database, viewer: Viewer, id: number) {
	const row = await d1
		.prepare(`SELECT ${MESSAGE_COLUMNS} FROM chat_messages WHERE id = ?1`)
		.bind(id)
		.first<MessageRow>();
	if (!row || !threadRef(row.thread, viewer.id)) {
		throw notFound("Message not found");
	}
	return row;
}

async function reload(d1: D1Database, id: number): Promise<ChatMessage> {
	const items = itemIndex(await loadCatalogRecords(d1));
	const [message] = await messagesById(d1, items, [id]);
	if (!message) {
		throw notFound("Message not found");
	}
	return message;
}

export async function editMessage(
	d1: D1Database,
	viewer: Viewer,
	id: number,
	input: { body: string; spoiler?: boolean },
): Promise<ChatMessage> {
	const row = await visibleMessage(d1, viewer, id);
	if (row.userId !== viewer.id) {
		throw new HTTPException(403, { message: "You can only edit your own messages" });
	}
	if (row.deletedAt !== null) {
		throw new HTTPException(409, { message: "That message was deleted" });
	}
	const spoiler =
		threadRef(row.thread, viewer.id)?.kind === "item"
			? 0
			: (input.spoiler ?? row.spoiler === 1)
				? 1
				: 0;
	await d1
		.prepare("UPDATE chat_messages SET body = ?1, spoiler = ?2, edited_at = ?3 WHERE id = ?4")
		.bind(input.body, spoiler, Date.now(), id)
		.run();
	return reload(d1, id);
}

export async function deleteMessage(
	d1: D1Database,
	viewer: Viewer,
	id: number,
): Promise<ChatMessage> {
	const row = await visibleMessage(d1, viewer, id);
	const isDm = threadRef(row.thread, viewer.id)?.kind === "dm";
	// Admins can tidy the crew room and title threads; DMs belong to the two people in them.
	if (row.userId !== viewer.id && (viewer.role !== "admin" || isDm)) {
		throw new HTTPException(403, { message: "You can only delete your own messages" });
	}
	if (row.deletedAt === null) {
		await d1.batch([
			d1
				.prepare(
					"UPDATE chat_messages SET body = '', attach_type = NULL, attach_id = NULL, deleted_at = ?1 WHERE id = ?2",
				)
				.bind(Date.now(), id),
			d1.prepare("DELETE FROM chat_reactions WHERE message_id = ?1").bind(id),
		]);
	}
	return reload(d1, id);
}

export async function react(
	d1: D1Database,
	viewer: Viewer,
	id: number,
	emoji: string,
	on: boolean,
): Promise<ChatMessage> {
	const row = await visibleMessage(d1, viewer, id);
	if (row.deletedAt !== null) {
		throw new HTTPException(409, { message: "That message was deleted" });
	}
	await (
		on
			? d1
					.prepare(
						`INSERT INTO chat_reactions (message_id, user_id, emoji, created_at) VALUES (?1, ?2, ?3, ?4)
					ON CONFLICT DO NOTHING`,
					)
					.bind(id, viewer.id, emoji, Date.now())
			: d1
					.prepare(
						"DELETE FROM chat_reactions WHERE message_id = ?1 AND user_id = ?2 AND emoji = ?3",
					)
					.bind(id, viewer.id, emoji)
	).run();
	return reload(d1, id);
}

const THREAD_LIST_MAX = 30;

type ThreadStat = {
	thread: string;
	lastId: number;
	unread: number;
	following: number;
};

export async function loadInbox(d1: D1Database, viewer: Viewer): Promise<ChatInbox> {
	const [members, catalog, { results: stats }] = await Promise.all([
		loadMembers(d1),
		loadCatalogRecords(d1),
		d1
			.prepare(
				`SELECT m.thread, MAX(m.id) AS lastId,
					COUNT(CASE WHEN m.id > COALESCE(r.last_read_id, 0) AND m.user_id != ?1
						AND m.deleted_at IS NULL THEN 1 END) AS unread,
					MAX(r.user_id IS NOT NULL) AS following
				FROM chat_messages m
				LEFT JOIN chat_reads r ON r.thread = m.thread AND r.user_id = ?1
				WHERE m.thread = 'crew' OR m.thread LIKE 'title:%' OR m.thread LIKE 'season:%'
					OR m.thread LIKE ?2 OR m.thread LIKE ?3
				GROUP BY m.thread ORDER BY lastId DESC`,
			)
			.bind(viewer.id, `dm:${viewer.id}:%`, `dm:%:${viewer.id}`)
			.all<ThreadStat>(),
	]);
	const items = itemIndex(catalog);
	const watched = await watchedKeys(d1, viewer.id, catalog);
	const last = new Map(
		(
			await messagesById(
				d1,
				items,
				stats.map((s) => s.lastId),
			)
		).map((m) => [m.thread, m]),
	);
	const byId = new Map(members.map((m) => [m.id, m]));

	const summary = (stat: ThreadStat | undefined, thread: string): ChatThreadSummary | null => {
		const where = threadRef(thread, viewer.id);
		if (!where) {
			return null;
		}
		const item = where.kind === "item" ? (items.get(thread) ?? null) : null;
		const other = where.otherId === null ? null : (byId.get(where.otherId) ?? null);
		if ((where.kind === "item" && !item) || (where.kind === "dm" && !other)) {
			return null;
		}
		const m = last.get(thread);
		const following = where.kind !== "item" || (stat?.following ?? 0) === 1;
		const canSee = where.kind !== "item" || watched.has(thread);
		return {
			thread,
			ref: where.ref,
			kind: where.kind,
			item,
			other,
			last: m
				? {
						userId: m.userId,
						preview: preview(
							{ body: m.body, spoiler: m.spoiler, deleted: m.deleted, hasItem: m.item !== null },
							canSee,
						),
						createdAt: m.createdAt,
					}
				: null,
			// An item thread only counts once you follow it (open it or post in it).
			unread: following ? (stat?.unread ?? 0) : 0,
			following,
		};
	};

	const crewStat = stats.find((s) => s.thread === "crew");
	const crew = summary(crewStat, "crew");
	if (!crew) {
		throw new HTTPException(500, { message: "Couldn't load chat" });
	}
	const dms: Array<ChatThreadSummary> = [];
	const threads: Array<ChatThreadSummary> = [];
	for (const s of stats) {
		if (s.thread === "crew") {
			continue;
		}
		const row = summary(s, s.thread);
		if (row?.kind === "dm") {
			dms.push(row);
		} else if (row && threads.length < THREAD_LIST_MAX) {
			threads.push(row);
		}
	}
	// Every followed item thread, not only the 30 listed.
	const unread =
		crew.unread +
		dms.reduce((n, d) => n + d.unread, 0) +
		stats
			.filter((s) => s.following === 1 && threadRef(s.thread, viewer.id)?.kind === "item")
			.reduce((n, s) => n + s.unread, 0);
	return { members, crew, dms, threads, unread };
}
