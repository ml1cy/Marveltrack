// Onboarding: the catch-up screen (log many things at once), the "Get started" checklist and
// a member's own name and emoji.
import { HTTPException } from "hono/http-exception";
import type { Onboarding, OpinionTarget } from "../../shared/api.ts";
import { RATE_GOAL } from "../../shared/api.ts";
import { targetKey } from "../opinions/service.ts";
import type { Items } from "../together/service.ts";

// Activity payloads keep only a few of the caught-up items, for the feed's preview.
export const CATCH_UP_PREVIEW = 6;

/**
 * Logs undated watches of everything picked that the member hasn't logged yet, with one
 * `caught_up` activity row instead of one per item. Returns how many were logged.
 */
export async function catchUp(
	d1: D1Database,
	userId: number,
	items: Items,
	targets: Array<OpinionTarget>,
	now = Date.now(),
): Promise<number> {
	const fresh: Array<OpinionTarget> = [];
	for (const target of targets) {
		const item = items.get(targetKey(target));
		if (!item) {
			throw new HTTPException(400, {
				message: "Pick a movie, One-Shot, special or a season of a show",
			});
		}
		if (!item.released) {
			throw new HTTPException(400, { message: `${item.name} hasn't been released yet` });
		}
		if (!item.seenBy.includes(userId)) {
			fresh.push(target);
		}
	}
	const statements = fresh.map((t) =>
		d1
			.prepare(
				`INSERT INTO watch_logs (user_id, target_type, target_id, watched_on, source, created_at)
				VALUES (?1, ?2, ?3, NULL, 'catch_up', ?4)`,
			)
			.bind(userId, t.targetType, t.targetId, now),
	);
	if (fresh.length > 0) {
		statements.push(
			d1
				.prepare(
					"INSERT INTO activity (user_id, type, payload, created_at) VALUES (?1, 'caught_up', ?2, ?3)",
				)
				.bind(
					userId,
					JSON.stringify({
						count: fresh.length,
						targets: fresh.slice(0, CATCH_UP_PREVIEW).map(targetKey),
					}),
					now,
				),
		);
	}
	statements.push(
		d1
			.prepare("UPDATE users SET caught_up_at = COALESCE(caught_up_at, ?2) WHERE id = ?1")
			.bind(userId, now),
	);
	await d1.batch(statements);
	return fresh.length;
}

/** Where a member is with the "Get started" checklist. */
export async function loadOnboarding(d1: D1Database, userId: number): Promise<Onboarding> {
	const row = await d1
		.prepare(
			`SELECT u.caught_up_at AS caughtUpAt, u.checklist_hidden_at AS hiddenAt,
				(SELECT COUNT(*) FROM ratings WHERE user_id = u.id) AS rated,
				(SELECT COUNT(*) FROM tier_entries WHERE user_id = u.id) AS tiers,
				(SELECT COUNT(*) FROM list_items WHERE added_by = u.id) AS listed,
				(SELECT COUNT(*) FROM quiz_players WHERE user_id = u.id) AS quizzes
			FROM users u WHERE u.id = ?1`,
		)
		.bind(userId)
		.first<{
			caughtUpAt: number | null;
			hiddenAt: number | null;
			rated: number;
			tiers: number;
			listed: number;
			quizzes: number;
		}>();
	if (!row) {
		throw new HTTPException(404, { message: "Member not found" });
	}
	return {
		hidden: row.hiddenAt !== null,
		rated: row.rated,
		done: {
			catch_up: row.caughtUpAt !== null,
			rate: row.rated >= RATE_GOAL,
			tiers: row.tiers > 0,
			list: row.listed > 0,
			quiz: row.quizzes > 0,
		},
	};
}

export async function setChecklistHidden(
	d1: D1Database,
	userId: number,
	hidden: boolean,
	now = Date.now(),
): Promise<void> {
	await d1
		.prepare("UPDATE users SET checklist_hidden_at = ?2 WHERE id = ?1")
		.bind(userId, hidden ? now : null)
		.run();
}

export async function updateProfile(
	d1: D1Database,
	userId: number,
	changes: { displayName?: string; emoji?: string },
): Promise<void> {
	// Emojis tell people apart in the who's-seen-it matrix, so nobody in any of your groups can
	// share yours. (People in different groups can.)
	if (changes.emoji !== undefined) {
		const taken = await d1
			.prepare(
				`SELECT display_name AS name FROM users WHERE emoji = ?1 AND id <> ?2
				AND id IN (SELECT gm2.user_id FROM group_members gm1
					JOIN group_members gm2 ON gm2.group_id = gm1.group_id WHERE gm1.user_id = ?2)`,
			)
			.bind(changes.emoji, userId)
			.first<{ name: string }>();
		if (taken) {
			throw new HTTPException(409, { message: `${taken.name} already uses ${changes.emoji}` });
		}
	}
	await d1
		.prepare(
			"UPDATE users SET display_name = COALESCE(?2, display_name), emoji = COALESCE(?3, emoji) WHERE id = ?1",
		)
		.bind(userId, changes.displayName ?? null, changes.emoji ?? null)
		.run();
}
