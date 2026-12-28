// Notifications sent straight from a request (no activity row to pick them up from the feed).
// Each only queues; the after-mutation work sends them once the response is out.
import type { ChatMessage, Me } from "../../shared/api.ts";
import { groupMemberIds } from "../groups/scope.ts";
import { BADGES } from "../../shared/badges.ts";
import type { LiveBatch } from "./service.ts";
import { deliverLive, notify } from "./service.ts";

type Group = { id: number; name: string; emoji: string };

const PREVIEW = 140;

const named = (who: Pick<Me, "displayName" | "emoji">) => `${who.displayName} ${who.emoji}`;

/** One line of a chat message for a notification, never the text of a spoiler. */
export function chatPreview(message: Pick<ChatMessage, "body" | "spoiler" | "item">): string {
	if (message.spoiler) {
		return "Sent a spoiler";
	}
	const text = message.body.replaceAll(/\s+/g, " ").trim();
	if (!text) {
		return message.item ? `Shared ${message.item.name}` : "Sent a message";
	}
	return text.length > PREVIEW ? `${text.slice(0, PREVIEW - 1)}…` : text;
}

export async function notifyChat(
	d1: D1Database,
	message: ChatMessage,
	sender: Me,
	group: Group | null,
): Promise<void> {
	const parts = message.thread.split(":");
	if (parts[0] === "dm" && parts.length === 3) {
		const other = Number(parts[1]) === sender.id ? Number(parts[2]) : Number(parts[1]);
		await notify(
			d1,
			"dms",
			[other],
			{
				title: named(sender),
				body: chatPreview(message),
				url: `/chat/messages/${sender.username ?? sender.id}`,
				tag: message.thread,
			},
			{ ttl: 86_400, urgency: "high", topic: true },
		);
		return;
	}
	const groupId = Number(parts[1]);
	const info = group?.id === groupId ? group : await loadGroup(d1, groupId);
	if (!info) {
		return;
	}
	if (parts[0] === "crew") {
		const members = (await groupMemberIds(d1, groupId)).filter((id) => id !== sender.id);
		await notify(
			d1,
			"crew",
			members,
			{
				title: `${info.emoji} ${info.name}`,
				body: `${named(sender)}: ${chatPreview(message)}`,
				url: `/chat?g=${groupId}`,
				tag: message.thread,
			},
			{ ttl: 86_400, topic: true },
		);
		return;
	}
	// A movie or season discussion: whoever follows it. Never the text, which may spoil it for
	// someone who hasn't watched yet.
	const targetId = Number(parts[2]);
	const [followers, name] = await Promise.all([
		d1
			.prepare("SELECT user_id AS id FROM chat_reads WHERE thread = ?1 AND user_id <> ?2")
			.bind(message.thread, sender.id)
			.all<{ id: number }>()
			.then((r) => r.results.map((f) => f.id)),
		threadName(d1, parts[0] === "season" ? "season" : "title", targetId),
	]);
	await notify(
		d1,
		"threads",
		followers,
		{
			title: `💬 ${name}`,
			body: `${named(sender)} posted in the discussion`,
			url: `/chat/t/${parts[0]}:${targetId}?g=${groupId}`,
			tag: message.thread,
		},
		{ ttl: 86_400, topic: true },
	);
}

async function loadGroup(d1: D1Database, id: number): Promise<Group | null> {
	return d1.prepare("SELECT id, name, emoji FROM groups WHERE id = ?1").bind(id).first<Group>();
}

async function threadName(d1: D1Database, type: "title" | "season", id: number): Promise<string> {
	const row =
		type === "title"
			? await d1
					.prepare("SELECT name, NULL AS number FROM titles WHERE id = ?1")
					.bind(id)
					.first<{ name: string; number: null }>()
			: await d1
					.prepare(
						"SELECT t.name, s.number FROM seasons s JOIN titles t ON t.id = s.title_id WHERE s.id = ?1",
					)
					.bind(id)
					.first<{ name: string; number: number }>();
	if (!row) {
		return "A discussion";
	}
	return row.number === null ? row.name : `${row.name} Season ${row.number}`;
}

export async function notifyQuizLobby(
	d1: D1Database,
	code: string,
	host: Me,
	group: Group,
): Promise<void> {
	const others = (await groupMemberIds(d1, group.id)).filter((id) => id !== host.id);
	await notify(
		d1,
		"quiz",
		others,
		{
			title: `${group.emoji} ${group.name}: ${named(host)} started a quiz`,
			body: `Tap to join game ${code}`,
			url: `/quiz/${code}?g=${group.id}`,
			tag: `quiz:${code}`,
		},
		// Lobbies don't wait long.
		{ ttl: 600, urgency: "high" },
	);
}

export async function notifyFriend(
	d1: D1Database,
	kind: "asked" | "accepted",
	from: Me,
	to: number,
): Promise<void> {
	await notify(
		d1,
		"friends",
		[to],
		{
			title:
				kind === "asked"
					? `${named(from)} wants to be friends`
					: `${named(from)} accepted your friend request`,
			body:
				kind === "asked"
					? "Accept or decline on your friends page"
					: "You can message each other now",
			url: kind === "asked" ? "/friends" : `/u/${from.username ?? from.id}`,
			tag: `friend:${from.id}`,
		},
		{ ttl: 7 * 86_400 },
	);
}

export async function notifyGroupAsk(
	d1: D1Database,
	from: Me,
	to: number,
	groupId: number,
): Promise<void> {
	const group = await loadGroup(d1, groupId);
	if (!group) {
		return;
	}
	await notify(
		d1,
		"friends",
		[to],
		{
			title: `${named(from)} asked you to join ${group.emoji} ${group.name}`,
			body: "Accept or decline on your groups page",
			url: "/groups",
			tag: `group-ask:${groupId}`,
		},
		{ ttl: 7 * 86_400 },
	);
}

/** A pop-up (never a push) for each badge someone just earned, if they have the app open. */
export async function noticeBadges(
	d1: D1Database,
	made: Array<{ userId: number; key: string }>,
): Promise<void> {
	if (made.length === 0) {
		return;
	}
	const ids = [...new Set(made.map((m) => m.userId))];
	const { results } = await d1
		.prepare(
			`SELECT id, username FROM users WHERE id IN (${ids.map((_, i) => `?${i + 1}`).join(", ")})`,
		)
		.bind(...ids)
		.all<{ id: number; username: string | null }>();
	const names = new Map(results.map((r) => [r.id, r.username]));
	const live: LiveBatch = [];
	for (const m of made) {
		const badge = BADGES.find((b) => b.key === m.key);
		const username = names.get(m.userId);
		if (!badge || !username) {
			continue;
		}
		await notify(
			d1,
			"badges",
			[m.userId],
			{
				title: `${badge.icon} Badge earned: ${badge.name}`,
				body: badge.description,
				url: `/u/${username}#badges`,
				tag: `badge:${m.key}`,
			},
			{ ttl: 3600, live },
		);
	}
	await deliverLive(live);
}
