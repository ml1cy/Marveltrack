// Chat rules that don't touch D1: thread keys, previews, reaction grouping. Tested in
// test/chat.test.ts.

import type { ChatKind } from "../../shared/api.ts";

export type ParsedRef =
	| { kind: "crew"; thread: "crew" }
	| { kind: "item"; thread: string; targetType: "title" | "season"; targetId: number }
	| { kind: "dm"; thread: string; otherId: number };

const ID = /^[1-9]\d{0,9}$/;

export const dmThread = (a: number, b: number) => `dm:${Math.min(a, b)}:${Math.max(a, b)}`;

/**
 * What a page asks for ('crew', 'title:12', 'season:5', 'dm:<other member id>') → the thread.
 * Null for anything else, including a DM with yourself.
 */
export function parseRef(ref: string, viewerId: number): ParsedRef | null {
	if (ref === "crew") {
		return { kind: "crew", thread: "crew" };
	}
	const [type, id, extra] = ref.split(":");
	if (extra !== undefined || id === undefined || !ID.test(id)) {
		return null;
	}
	const n = Number(id);
	if (type === "title" || type === "season") {
		return { kind: "item", thread: `${type}:${n}`, targetType: type, targetId: n };
	}
	if (type === "dm" && n !== viewerId) {
		return { kind: "dm", thread: dmThread(viewerId, n), otherId: n };
	}
	return null;
}

/** A stored thread key → its kind and what this viewer would call it. Null if it isn't theirs. */
export function threadRef(
	thread: string,
	viewerId: number,
): { kind: ChatKind; ref: string; otherId: number | null } | null {
	if (thread === "crew") {
		return { kind: "crew", ref: "crew", otherId: null };
	}
	const parts = thread.split(":");
	if (parts[0] === "dm" && parts.length === 3) {
		const [a, b] = [Number(parts[1]), Number(parts[2])];
		if (a !== viewerId && b !== viewerId) {
			return null;
		}
		const other = a === viewerId ? b : a;
		return { kind: "dm", ref: `dm:${other}`, otherId: other };
	}
	if ((parts[0] === "title" || parts[0] === "season") && parts.length === 2) {
		return { kind: "item", ref: thread, otherId: null };
	}
	return null;
}

/** Who may see a thread's live events: null = everyone signed in. */
export function audience(thread: string): Array<number> | null {
	const parts = thread.split(":");
	return parts[0] === "dm" ? [Number(parts[1]), Number(parts[2])] : null;
}

const PREVIEW = 80;

/** The inbox line for a message, or null when it has to stay hidden from this viewer. */
export function preview(
	m: { body: string; spoiler: boolean; deleted: boolean; hasItem: boolean },
	canSee: boolean,
): string | null {
	if (m.deleted) {
		return "Message deleted";
	}
	if (m.spoiler || !canSee) {
		return null;
	}
	const text = m.body.replaceAll(/\s+/g, " ").trim();
	if (text === "") {
		return m.hasItem ? "Shared a pick" : "";
	}
	return text.length > PREVIEW ? `${text.slice(0, PREVIEW - 1)}…` : text;
}

/** Reaction rows → one entry per emoji, in the order the emoji was first used. */
export function groupReactions(
	rows: Array<{ emoji: string; userId: number }>,
): Array<{ emoji: string; userIds: Array<number> }> {
	const out = new Map<string, Array<number>>();
	for (const r of rows) {
		const ids = out.get(r.emoji) ?? [];
		ids.push(r.userId);
		out.set(r.emoji, ids);
	}
	return [...out].map(([emoji, userIds]) => ({ emoji, userIds }));
}
