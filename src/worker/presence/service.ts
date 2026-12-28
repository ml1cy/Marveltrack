// Online status. The chat hub knows who has the app open; D1 keeps when each person was last in
// it and whether they hide their status. Status is only ever shown to someone's circle (people in
// their groups and their friends), and hiding your own hides everyone else's from you as well.

import type { PresenceEntry, PresenceEvent, PresenceSnapshot } from "../../shared/api.ts";
import { circleIdsSql } from "../groups/scope.ts";

type Subject = { hidden: boolean; lastSeenAt: number | null };
export type Watcher = { id: number; wantsOnline: boolean };

export async function loadSubject(d1: D1Database, userId: number): Promise<Subject | null> {
	const row = await d1
		.prepare(
			"SELECT presence_hidden AS hidden, last_seen_at AS lastSeenAt FROM users WHERE id = ?1",
		)
		.bind(userId)
		.first<{ hidden: number; lastSeenAt: number | null }>();
	return row ? { hidden: row.hidden === 1, lastSeenAt: row.lastSeenAt } : null;
}

/** Who sees someone's status: their circle, minus themselves and anyone who hides their own. */
export async function watchers(d1: D1Database, userId: number): Promise<Array<Watcher>> {
	const { results } = await d1
		.prepare(
			`SELECT id, COALESCE(json_extract(push_prefs, '$.online'), 1) AS wants FROM users
			WHERE id IN ${circleIdsSql("?1")} AND id != ?1 AND presence_hidden = 0
				AND username IS NOT NULL`,
		)
		.bind(userId)
		.all<{ id: number; wants: number }>();
	return results.map((r) => ({ id: r.id, wantsOnline: r.wants === 1 }));
}

export async function touchLastSeen(d1: D1Database, userId: number, at: number): Promise<void> {
	await d1
		.prepare("UPDATE users SET last_seen_at = MAX(COALESCE(last_seen_at, 0), ?2) WHERE id = ?1")
		.bind(userId, at)
		.run();
}

/**
 * The event for a change, and who gets which copy: each time someone opens the app (comes online
 * after the grace period), people who want "is online" pop-ups get a copy that asks for one.
 * Pure, so it's tested directly.
 */
export function presenceMessages(
	userId: number,
	online: boolean,
	at: number,
	before: Subject,
	audience: Array<Watcher>,
): Array<{ event: PresenceEvent; to: Array<number> }> {
	if (before.hidden || audience.length === 0) {
		return [];
	}
	const event: PresenceEvent = { type: "presence", id: userId, online, at };
	if (!online) {
		return [{ event, to: audience.map((w) => w.id) }];
	}
	const loud: Array<number> = [];
	const quiet: Array<number> = [];
	for (const w of audience) {
		(w.wantsOnline ? loud : quiet).push(w.id);
	}
	return [
		{ event: { ...event, announce: true }, to: loud },
		{ event, to: quiet },
	].filter((m) => m.to.length > 0);
}

/** GET /api/presence: the viewer's circle, each online or with when they were last seen. */
export async function loadPresence(
	d1: D1Database,
	viewerId: number,
	online: (ids: Array<number>) => Promise<Array<number>>,
): Promise<PresenceSnapshot> {
	const me = await loadSubject(d1, viewerId);
	if (!me || me.hidden) {
		return { hidden: true, people: [] };
	}
	const { results } = await d1
		.prepare(
			`SELECT id, username, display_name AS displayName, emoji, last_seen_at AS lastSeenAt
			FROM users WHERE id IN ${circleIdsSql("?1")} AND id != ?1 AND presence_hidden = 0
				AND username IS NOT NULL`,
		)
		.bind(viewerId)
		.all<{
			id: number;
			username: string;
			displayName: string;
			emoji: string;
			lastSeenAt: number | null;
		}>();
	const live = new Set(results.length > 0 ? await online(results.map((r) => r.id)) : []);
	const people: Array<PresenceEntry> = results.map((r) => ({ ...r, online: live.has(r.id) }));
	return { hidden: false, people };
}

export async function setHidden(d1: D1Database, userId: number, hidden: boolean): Promise<void> {
	await d1
		.prepare("UPDATE users SET presence_hidden = ?2 WHERE id = ?1")
		.bind(userId, hidden ? 1 : 0)
		.run();
}
