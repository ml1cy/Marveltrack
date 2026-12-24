// Friends: one row per pair (lower id first), pending until the other person accepts.
// Friends see each other's profiles, watches, ratings and tier lists, can DM, and show up in each
// other's friends feed, whatever groups they're in.

import { HTTPException } from "hono/http-exception";
import type { FoundPerson, Friend, FriendRelation, FriendsPage } from "../../shared/api.ts";

const pair = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)] as const;

type Row = {
	userLow: number;
	userHigh: number;
	requestedBy: number;
	status: "pending" | "accepted";
};

async function row(d1: D1Database, a: number, b: number): Promise<Row | null> {
	const [low, high] = pair(a, b);
	return d1
		.prepare(
			`SELECT user_low AS userLow, user_high AS userHigh, requested_by AS requestedBy, status
			FROM friendships WHERE user_low = ?1 AND user_high = ?2`,
		)
		.bind(low, high)
		.first<Row>();
}

export async function relation(
	d1: D1Database,
	viewerId: number,
	other: number,
): Promise<FriendRelation> {
	if (viewerId === other) {
		return "self";
	}
	const r = await row(d1, viewerId, other);
	if (!r) {
		return "none";
	}
	if (r.status === "accepted") {
		return "friend";
	}
	return r.requestedBy === viewerId ? "outgoing" : "incoming";
}

type PersonRow = {
	id: number;
	username: string | null;
	displayName: string;
	emoji: string;
	avatarUrl: string | null;
	role: "admin" | "member";
	status: "pending" | "accepted";
	requestedBy: number;
	since: number;
};

export async function loadFriends(d1: D1Database, viewerId: number): Promise<FriendsPage> {
	const { results } = await d1
		.prepare(
			`SELECT u.id, u.username, u.display_name AS displayName, u.emoji, u.avatar_url AS avatarUrl, u.role,
				f.status, f.requested_by AS requestedBy, COALESCE(f.accepted_at, f.created_at) AS since
			FROM friendships f
			JOIN users u ON u.id = CASE WHEN f.user_low = ?1 THEN f.user_high ELSE f.user_low END
			WHERE f.user_low = ?1 OR f.user_high = ?1
			ORDER BY u.display_name COLLATE NOCASE, u.id`,
		)
		.bind(viewerId)
		.all<PersonRow>();
	const page: FriendsPage = { friends: [], incoming: [], outgoing: [] };
	for (const { status, requestedBy, ...r } of results) {
		const friend: Friend = { ...r, claimed: r.username !== null };
		if (status === "accepted") {
			page.friends.push(friend);
		} else if (requestedBy === viewerId) {
			page.outgoing.push(friend);
		} else {
			page.incoming.push(friend);
		}
	}
	return page;
}

/** Someone with exactly this username (only people who've joined), and how you're connected. */
export async function findPerson(
	d1: D1Database,
	viewerId: number,
	username: string,
): Promise<FoundPerson> {
	const person = await d1
		.prepare(
			"SELECT id, username, display_name AS displayName, emoji FROM users WHERE username = ?1",
		)
		.bind(username.trim().toLowerCase())
		.first<{ id: number; username: string; displayName: string; emoji: string }>();
	if (!person) {
		return { person: null, relation: "none" };
	}
	return { person, relation: await relation(d1, viewerId, person.id) };
}

/**
 * Asks someone (by username) to be friends. If they already asked you, this accepts instead.
 * Returns the relation afterwards.
 */
export async function requestFriend(
	d1: D1Database,
	viewerId: number,
	username: string,
	now = Date.now(),
): Promise<{ userId: number; relation: FriendRelation; created?: boolean; accepted?: boolean }> {
	const found = await findPerson(d1, viewerId, username);
	if (!found.person) {
		throw new HTTPException(404, { message: "Nobody has that username" });
	}
	const other = found.person.id;
	if (found.relation === "self") {
		throw new HTTPException(400, { message: "That's you" });
	}
	if (found.relation === "incoming") {
		await acceptFriend(d1, viewerId, other, now);
		return { userId: other, relation: "friend", accepted: true };
	}
	if (found.relation === "none") {
		const [low, high] = pair(viewerId, other);
		const res = await d1
			.prepare(
				`INSERT INTO friendships (user_low, user_high, requested_by, status, created_at)
				VALUES (?1, ?2, ?3, 'pending', ?4) ON CONFLICT DO NOTHING`,
			)
			.bind(low, high, viewerId, now)
			.run();
		return { userId: other, relation: "outgoing", created: res.meta.changes > 0 };
	}
	return { userId: other, relation: found.relation };
}

export async function acceptFriend(
	d1: D1Database,
	viewerId: number,
	other: number,
	now = Date.now(),
): Promise<void> {
	const [low, high] = pair(viewerId, other);
	const done = await d1
		.prepare(
			`UPDATE friendships SET status = 'accepted', accepted_at = ?4
			WHERE user_low = ?1 AND user_high = ?2 AND status = 'pending' AND requested_by <> ?3
			RETURNING user_low`,
		)
		.bind(low, high, viewerId, now)
		.first();
	if (!done) {
		throw new HTTPException(404, { message: "No friend request from them" });
	}
}

/** Declines a request, cancels your own, or unfriends. */
export async function removeFriend(d1: D1Database, viewerId: number, other: number): Promise<void> {
	const [low, high] = pair(viewerId, other);
	await d1
		.prepare("DELETE FROM friendships WHERE user_low = ?1 AND user_high = ?2")
		.bind(low, high)
		.run();
}

export async function areFriends(d1: D1Database, a: number, b: number): Promise<boolean> {
	return (await row(d1, a, b))?.status === "accepted";
}
