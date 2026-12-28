// Push notifications: members' devices, their choices, the outbox, and sending.
//
// Anything that should notify people calls notify(), which only queues a row per recipient who
// has a device and wants that kind. flushPush() sends the queue: right after each change (a small
// budget, in the background) and from the cron every 15 minutes. Group events that already write
// an activity row (parties, polls, releases) are picked up from the feed with a cursor, like
// Discord, so the code that writes them doesn't need to know about push.
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type {
	ActivityType,
	NoticeKind,
	PushDevice,
	PushMessage,
	PushPrefs,
	PushSettings,
	TierItem,
} from "../../shared/api.ts";
import { NOTICE_KINDS, PUSH_DEFAULTS, PUSH_KINDS, isPushKind } from "../../shared/api.ts";
import { itemIndex, loadCatalogRecords, targetKey } from "../opinions/service.ts";
import { chatHub } from "../chat/hub.ts";
import { loadActivity } from "../social/service.ts";
import type { PushOptions, PushTarget, VapidKey } from "./webpush.ts";
import { loadVapidKey, pushRequest, vapidHeader } from "./webpush.ts";

export type PushEnv = { DB: D1Database; VAPID_KEY?: string };

const DEVICES_PER_MEMBER = 10;
const CLAIM_STALE_MS = 2 * 60_000;
// Fetches per flush. Workers on the Free plan get 50 subrequests per invocation; the rest of the
// request (or cron run) needs some, and whatever doesn't fit waits for the next flush.
export const FLUSH_BUDGET = 20;
const CONCURRENCY = 6;
const ACTIVITY_PER_COLLECT = 50;
const CURSOR = "push_cursor";
const SITE = "site_url";

// Push services browsers use. Endpoints anywhere else are refused, so nobody can make the Worker
// POST to an address of their choosing.
const PUSH_HOSTS = [
	"fcm.googleapis.com",
	"android.googleapis.com",
	"push.services.mozilla.com",
	"push.apple.com",
	"notify.windows.com",
];

export function isPushEndpoint(endpoint: string): boolean {
	try {
		const url = new URL(endpoint);
		const host = url.hostname.toLowerCase();
		return (
			url.protocol === "https:" &&
			url.port === "" &&
			PUSH_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
		);
	} catch {
		return false;
	}
}

/** A friendly name for the device, from its user agent: "iPhone", "Chrome on Android"… */
export function deviceLabel(userAgent: string | undefined): string | null {
	const ua = userAgent ?? "";
	const os = /iPhone/.test(ua)
		? "iPhone"
		: /iPad/.test(ua)
			? "iPad"
			: /Android/.test(ua)
				? "Android"
				: /Mac OS X|Macintosh/.test(ua)
					? "Mac"
					: /Windows/.test(ua)
						? "Windows"
						: /Linux|CrOS/.test(ua)
							? "Linux"
							: null;
	if (os === "iPhone" || os === "iPad") {
		return os;
	}
	const browser = /Edg\//.test(ua)
		? "Edge"
		: /Firefox\//.test(ua)
			? "Firefox"
			: /SamsungBrowser\//.test(ua)
				? "Samsung Internet"
				: /Chrome\//.test(ua)
					? "Chrome"
					: /Safari\//.test(ua)
						? "Safari"
						: null;
	if (os && browser) {
		return `${browser} on ${os}`;
	}
	return os ?? browser;
}

// Stored preferences: known kinds only, anything that isn't a boolean ignored.
const prefsSchema = z.object(
	Object.fromEntries(NOTICE_KINDS.map((k) => [k, z.boolean().optional().catch(undefined)])),
);

export function parsePrefs(raw: string | null): PushPrefs {
	const prefs = { ...PUSH_DEFAULTS };
	if (!raw) {
		return prefs;
	}
	try {
		const parsed = prefsSchema.safeParse(JSON.parse(raw));
		if (parsed.success) {
			Object.assign(prefs, parsed.data);
		}
	} catch {
		// Keep the defaults.
	}
	return prefs;
}

/** A push topic: replaces an undelivered message with the same one (32 URL-safe chars max). */
export const topicFor = (tag: string) => tag.replaceAll(/[^\w-]/g, "-").slice(0, 32);

// ---------- Settings and devices ----------

async function siteUrl(d1: D1Database): Promise<string> {
	const row = await d1
		.prepare("SELECT value FROM settings WHERE key = ?1")
		.bind(SITE)
		.first<{ value: string }>();
	return row?.value ?? "";
}

async function vapid(env: PushEnv): Promise<VapidKey | null> {
	if (!env.VAPID_KEY) {
		return null;
	}
	// Apple wants a contact in `sub`: the site's own address.
	const site = await siteUrl(env.DB);
	return loadVapidKey(env.VAPID_KEY, site || "mailto:push@marvel-tracker.invalid");
}

export async function getPushSettings(env: PushEnv, userId: number): Promise<PushSettings> {
	const [key, user, devices] = await Promise.all([
		vapid(env),
		env.DB.prepare("SELECT push_prefs AS prefs FROM users WHERE id = ?1")
			.bind(userId)
			.first<{ prefs: string | null }>(),
		env.DB.prepare(
			`SELECT id, label, endpoint, created_at AS createdAt, last_ok_at AS lastOkAt
				FROM push_subscriptions WHERE user_id = ?1 ORDER BY id`,
		)
			.bind(userId)
			.all<PushDevice>(),
	]);
	return {
		enabled: key !== null,
		publicKey: key?.publicKey ?? null,
		prefs: parsePrefs(user?.prefs ?? null),
		devices: devices.results,
	};
}

export async function savePrefs(
	d1: D1Database,
	userId: number,
	changes: Partial<PushPrefs>,
): Promise<PushPrefs> {
	const row = await d1
		.prepare("SELECT push_prefs AS prefs FROM users WHERE id = ?1")
		.bind(userId)
		.first<{ prefs: string | null }>();
	const prefs = { ...parsePrefs(row?.prefs ?? null), ...changes };
	await d1
		.prepare("UPDATE users SET push_prefs = ?2 WHERE id = ?1")
		.bind(userId, JSON.stringify(prefs))
		.run();
	return prefs;
}

/**
 * Saves this device for the member. A browser has one endpoint, so if someone else signed in on
 * it before, it becomes this member's. Keeps the newest DEVICES_PER_MEMBER.
 */
export async function subscribe(
	d1: D1Database,
	userId: number,
	input: { endpoint: string; keys: { p256dh: string; auth: string }; label?: string },
	origin: string,
	userAgent: string | undefined,
	now = Date.now(),
): Promise<PushDevice> {
	if (!isPushEndpoint(input.endpoint)) {
		throw new HTTPException(400, { message: "That isn't a push service this app can use" });
	}
	const label = input.label || deviceLabel(userAgent);
	const device = await d1
		.prepare(
			`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, label, created_at)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6)
			ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh,
				auth = excluded.auth, label = excluded.label,
				created_at = CASE WHEN push_subscriptions.user_id = excluded.user_id
					THEN push_subscriptions.created_at ELSE excluded.created_at END
			RETURNING id, label, endpoint, created_at AS createdAt, last_ok_at AS lastOkAt`,
		)
		.bind(userId, input.endpoint, input.keys.p256dh, input.keys.auth, label, now)
		.first<PushDevice>();
	if (!device) {
		throw new HTTPException(500, { message: "Couldn't save this device" });
	}
	await d1.batch([
		d1
			.prepare(
				`DELETE FROM push_subscriptions WHERE user_id = ?1 AND id NOT IN (
					SELECT id FROM push_subscriptions WHERE user_id = ?1 ORDER BY id DESC LIMIT ?2)`,
			)
			.bind(userId, DEVICES_PER_MEMBER),
		// The VAPID subject and links use the site's address.
		d1
			.prepare(
				"INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
			)
			.bind(SITE, origin),
	]);
	return device;
}

/** Forgets a device: by id from the settings list, or by endpoint for the device itself. */
export async function removeDevice(
	d1: D1Database,
	userId: number,
	by: { id: number } | { endpoint: string },
): Promise<void> {
	const [column, value] = "id" in by ? ["id", by.id] : ["endpoint", by.endpoint];
	await d1
		.prepare(`DELETE FROM push_subscriptions WHERE user_id = ?1 AND ${column} = ?2`)
		.bind(userId, value)
		.run();
}

// ---------- Queueing ----------

export type Notice = Omit<PushMessage, "kind">;

type Queued = PushMessage & { ttl: number; urgency?: PushOptions["urgency"]; topic?: string };

// What the outbox holds (written by notify and sendTest, so it should always parse).
const queuedSchema = z.object({
	kind: z.enum([...PUSH_KINDS, "test"]),
	title: z.string(),
	body: z.string(),
	url: z.string(),
	tag: z.string().optional(),
	when: z.number().optional(),
	urgency: z.enum(["very-low", "low", "normal", "high"]).optional(),
	topic: z.string().optional(),
});

/**
 * Pop-ups to send over the live connection. Callers that notify in a loop (the feed, reminders)
 * collect them and send them in one go with `deliverLive`, so a busy run makes one call to the hub.
 */
export type LiveBatch = Array<{ to: Array<number>; event: string }>;

export async function deliverLive(batch: LiveBatch): Promise<void> {
	if (batch.length === 0) {
		return;
	}
	try {
		await chatHub().deliver(batch);
	} catch (error) {
		console.error("live notice failed", error instanceof Error ? error.message : "unknown");
	}
}

/**
 * Tells these members about something: a pop-up for anyone who has the app open, and a queued
 * push for each who has a device. Either only if they want this kind. Pop-up-only kinds (online,
 * badges) are never pushed. `ttl` (seconds) is how long a push is still worth showing. Never
 * throws: notifications are a bonus, and the change that caused them has already happened.
 */
export async function notify(
	d1: D1Database,
	kind: NoticeKind,
	userIds: Iterable<number>,
	notice: Notice,
	options: {
		ttl: number;
		urgency?: PushOptions["urgency"];
		topic?: boolean;
		// Collect the pop-up here instead of sending it now.
		live?: LiveBatch;
	},
	now = Date.now(),
): Promise<number> {
	const ids = [...new Set(userIds)].filter((id) => Number.isSafeInteger(id) && id > 0);
	if (ids.length === 0) {
		return 0;
	}
	const message: Queued = {
		kind,
		...notice,
		ttl: options.ttl,
		urgency: options.urgency,
		topic: options.topic && notice.tag ? topicFor(notice.tag) : undefined,
	};
	const payload = JSON.stringify(message);
	const pref = [`$.${kind}`, PUSH_DEFAULTS[kind] ? 1 : 0] as const;
	let queued = 0;
	try {
		const wanting: Array<number> = [];
		for (let i = 0; i < ids.length; i += 90) {
			const chunk = ids.slice(i, i + 90);
			const { results } = await d1
				.prepare(
					`SELECT id FROM users WHERE id IN (${chunk.map((_, j) => `?${j + 3}`).join(", ")})
						AND COALESCE(json_extract(push_prefs, ?1), ?2) = 1`,
				)
				.bind(...pref, ...chunk)
				.all<{ id: number }>();
			wanting.push(...results.map((r) => r.id));
		}
		if (wanting.length > 0) {
			const pop: PushMessage = { kind, ...notice };
			const entry = { to: wanting, event: JSON.stringify({ type: "notice", notice: pop }) };
			if (options.live) {
				options.live.push(entry);
			} else {
				await deliverLive([entry]);
			}
		}
		if (!isPushKind(kind)) {
			return 0;
		}
		for (let i = 0; i < wanting.length; i += 90) {
			const chunk = wanting.slice(i, i + 90);
			const res = await d1
				.prepare(
					`INSERT INTO push_outbox (user_id, payload, created_at, expires_at)
					SELECT u.id, ?1, ?2, ?3 FROM users u
					WHERE u.id IN (${chunk.map((_, j) => `?${j + 4}`).join(", ")})
						AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = u.id)`,
				)
				.bind(payload, now, now + options.ttl * 1000, ...chunk)
				.run();
			queued += res.meta.changes;
		}
	} catch (error) {
		console.error("push queue failed", error instanceof Error ? error.message : "unknown");
	}
	return queued;
}

// ---------- Group events from the activity feed ----------

const FEED_TYPES: ReadonlyArray<ActivityType> = [
	"party_scheduled",
	"poll_opened",
	"poll_closed",
	"released",
];

export const itemName = (item: TierItem | null) =>
	item ? (item.seasonNumber === null ? item.name : `${item.name} Season ${item.seasonNumber}`) : "";

type Who = { id: number; displayName: string; emoji: string };
type GroupInfo = { id: number; name: string; emoji: string; members: Array<number> };

/**
 * Turns new feed events into notifications. The cursor is claimed with a compare-and-set, so two
 * overlapping runs never queue the same event twice. The first run starts from the latest event.
 */
export async function collectFeed(d1: D1Database, now = Date.now()): Promise<number> {
	const cursor = await d1
		.prepare("SELECT value FROM settings WHERE key = ?1")
		.bind(CURSOR)
		.first<{ value: string }>();
	if (!cursor) {
		await d1
			.prepare(
				`INSERT INTO settings (key, value)
				SELECT ?1, COALESCE(MAX(id), 0) FROM activity WHERE true
				ON CONFLICT (key) DO NOTHING`,
			)
			.bind(CURSOR)
			.run();
		return 0;
	}
	// Read before the events, so an event written in between is either fetched or left for next time.
	const newest = await d1
		.prepare("SELECT MAX(id) AS id FROM activity")
		.first<{ id: number | null }>();
	const from = Number(cursor.value) || 0;
	if ((newest?.id ?? 0) <= from) {
		return 0;
	}
	// Most changes (watches, ratings) write events nobody is notified about: just move past them,
	// without loading the catalog.
	const relevant = await d1
		.prepare(
			`SELECT 1 AS one FROM activity WHERE id > ?1 AND id <= ?2
			AND type IN (${FEED_TYPES.map((t) => `'${t}'`).join(", ")}) LIMIT 1`,
		)
		.bind(from, newest?.id ?? 0)
		.first();
	if (!relevant) {
		await d1
			.prepare("UPDATE settings SET value = ?3 WHERE key = ?1 AND value = ?2")
			.bind(CURSOR, cursor.value, String(newest?.id ?? 0))
			.run();
		return 0;
	}
	const catalog = await loadCatalogRecords(d1);
	const { events, lastId } = await loadActivity(
		d1,
		{ after: Number(cursor.value) || 0, limit: ACTIVITY_PER_COLLECT, scope: { types: FEED_TYPES } },
		catalog,
	);
	// Move the cursor past events of other types too, so it doesn't rescan them.
	const to =
		events.length === ACTIVITY_PER_COLLECT ? (lastId ?? 0) : Math.max(newest?.id ?? 0, lastId ?? 0);
	if (to <= (Number(cursor.value) || 0)) {
		return 0;
	}
	const claim = await d1
		.prepare("UPDATE settings SET value = ?3 WHERE key = ?1 AND value = ?2")
		.bind(CURSOR, cursor.value, String(to))
		.run();
	if (claim.meta.changes === 0 || events.length === 0) {
		return 0;
	}

	const userIds = [...new Set(events.flatMap((e) => (e.userId === null ? [] : [e.userId])))];
	const groupIds = [...new Set(events.flatMap((e) => (e.groupId === null ? [] : [e.groupId])))];
	const [people, groups] = await Promise.all([loadPeople(d1, userIds), loadGroups(d1, groupIds)]);
	let queued = 0;
	const live: LiveBatch = [];
	for (const e of events) {
		const by = e.userId === null ? undefined : people.get(e.userId);
		const group = e.groupId === null ? undefined : groups.get(e.groupId);
		const others = group ? group.members.filter((id) => id !== e.userId) : [];
		const g = group ? `?g=${group.id}` : "";
		const inGroup = group ? `${group.emoji} ${group.name}: ` : "";
		const name = by ? `${by.displayName} ${by.emoji}` : "Someone";
		switch (e.type) {
			case "party_scheduled":
				queued += await notify(
					d1,
					"parties",
					others,
					{
						title: `${inGroup}${name} planned a watch party`,
						body: e.scheduledAt ? `${itemName(e.item)}, {when}` : itemName(e.item),
						when: e.scheduledAt ?? undefined,
						url: `/parties${g}#party-${e.partyId ?? ""}`,
						tag: `party:${e.partyId ?? e.id}`,
					},
					{ ttl: ttlUntil(e.scheduledAt, now, 86_400), live },
					now,
				);
				break;
			case "poll_opened":
				queued += await notify(
					d1,
					"polls",
					others,
					{
						title: `${inGroup}${name} started a poll`,
						body: e.question ?? "Vote on what to watch",
						url: `/lists/polls${g}`,
						tag: `poll:${e.pollId ?? e.id}`,
					},
					{ ttl: 86_400, live },
					now,
				);
				break;
			case "poll_closed":
				queued += await notify(
					d1,
					"polls",
					group?.members ?? [],
					{
						title: `${inGroup}poll closed`,
						body: e.winner
							? `${itemName(e.winner)} won${e.question ? ` “${e.question}”` : ""}`
							: `Nobody voted${e.question ? ` on “${e.question}”` : ""}`,
						url: `/lists/polls${g}`,
						tag: `poll:${e.pollId ?? e.id}`,
					},
					{ ttl: 86_400, live },
					now,
				);
				break;
			case "released":
				if (e.item) {
					queued += await notifyEveryone(
						d1,
						"releases",
						{
							title: "🎬 Out now",
							body: `${itemName(e.item)} is out now`,
							url: `/t/${e.item.slug}`,
							tag: `released:${targetKey(e.item)}`,
						},
						{ ttl: 2 * 86_400, urgency: "low", live },
						now,
					);
				}
				break;
			default:
				break;
		}
	}
	await deliverLive(live);
	return queued;
}

/** Seconds until `at` (a start time), at least a minute; `fallback` when there's no time. */
const ttlUntil = (at: number | null, now: number, fallback: number) =>
	at === null ? fallback : Math.max(60, Math.floor((at - now) / 1000));

async function notifyEveryone(
	d1: D1Database,
	kind: NoticeKind,
	notice: Notice,
	options: Parameters<typeof notify>[4],
	now: number,
): Promise<number> {
	const { results } = await d1
		.prepare("SELECT id FROM users WHERE username IS NOT NULL")
		.all<{ id: number }>();
	return notify(
		d1,
		kind,
		results.map((r) => r.id),
		notice,
		options,
		now,
	);
}

export async function loadPeople(d1: D1Database, ids: Array<number>): Promise<Map<number, Who>> {
	if (ids.length === 0) {
		return new Map();
	}
	const { results } = await d1
		.prepare(
			`SELECT id, display_name AS displayName, emoji FROM users
			WHERE id IN (${ids.map(() => "?").join(", ")})`,
		)
		.bind(...ids)
		.all<Who>();
	return new Map(results.map((r) => [r.id, r]));
}

async function loadGroups(d1: D1Database, ids: Array<number>): Promise<Map<number, GroupInfo>> {
	if (ids.length === 0) {
		return new Map();
	}
	const marks = ids.map(() => "?").join(", ");
	const [groups, members] = await Promise.all([
		d1
			.prepare(`SELECT id, name, emoji FROM groups WHERE id IN (${marks})`)
			.bind(...ids)
			.all<{ id: number; name: string; emoji: string }>(),
		d1
			.prepare(
				`SELECT group_id AS groupId, user_id AS userId FROM group_members WHERE group_id IN (${marks})`,
			)
			.bind(...ids)
			.all<{ groupId: number; userId: number }>(),
	]);
	return new Map(
		groups.results.map((g) => [
			g.id,
			{
				...g,
				members: members.results.filter((m) => m.groupId === g.id).map((m) => m.userId),
			},
		]),
	);
}

// ---------- Party reminders ----------

export type ReminderParty = {
	id: number;
	groupId: number | null;
	hostId: number | null;
	targetType: "title" | "season";
	targetId: number;
	scheduledAt: number;
	location: string | null;
};

/** Reminds the host and everyone going or maybe (claimed once by the caller, via reminded_at). */
export async function notifyReminders(
	d1: D1Database,
	parties: Array<ReminderParty>,
	now = Date.now(),
): Promise<number> {
	if (parties.length === 0) {
		return 0;
	}
	const [catalog, rsvps] = await Promise.all([
		loadCatalogRecords(d1),
		d1
			.prepare(
				`SELECT party_id AS partyId, user_id AS userId FROM party_rsvps
				WHERE status IN ('going', 'maybe') AND party_id IN (${parties.map(() => "?").join(", ")})`,
			)
			.bind(...parties.map((p) => p.id))
			.all<{ partyId: number; userId: number }>(),
	]);
	const items = itemIndex(catalog);
	let queued = 0;
	const live: LiveBatch = [];
	for (const p of parties) {
		const who = rsvps.results.filter((r) => r.partyId === p.id).map((r) => r.userId);
		if (p.hostId !== null) {
			who.push(p.hostId);
		}
		const name = itemName(items.get(targetKey(p)) ?? null) || "Your watch party";
		queued += await notify(
			d1,
			"parties",
			who,
			{
				title: "🍿 Watch party soon",
				body: `${name} starts {when}${p.location ? ` at ${p.location}` : ""}`,
				when: p.scheduledAt,
				url: `/parties${p.groupId === null ? "" : `?g=${p.groupId}`}#party-${p.id}`,
				tag: `party:${p.id}`,
			},
			{ ttl: ttlUntil(p.scheduledAt, now, 3600), urgency: "high", live },
			now,
		);
	}
	await deliverLive(live);
	return queued;
}

// ---------- Sending ----------

const marks = (ids: Array<number>) => ids.map(() => "?").join(", ");

type Claimed = { id: number; userId: number; payload: string; expiresAt: number };
type Sub = PushTarget & { id: number; userId: number };

export type FlushResult = { sent: number; failed: number; removed: number };

/**
 * Sends queued notifications, up to `budget` requests. Rows are claimed first so overlapping
 * flushes don't double-send; whatever doesn't fit the budget is handed back for the next flush.
 * A device the push service says is gone (404/410) is forgotten. Other failures are dropped.
 */
export async function flushPush(
	env: PushEnv,
	opts: { budget?: number; now?: number; fetcher?: typeof fetch } = {},
): Promise<FlushResult> {
	const d1 = env.DB;
	const now = opts.now ?? Date.now();
	const budget = opts.budget ?? FLUSH_BUDGET;
	const fetcher = opts.fetcher ?? ((input, init) => fetch(input, init));
	const result: FlushResult = { sent: 0, failed: 0, removed: 0 };

	const pending = await d1.prepare("SELECT 1 AS one FROM push_outbox LIMIT 1").first();
	if (!pending) {
		return result;
	}
	await d1.prepare("DELETE FROM push_outbox WHERE expires_at <= ?1").bind(now).run();
	const key = await vapid(env);
	if (!key) {
		// Push was turned off: nothing in the queue can be sent.
		await d1.prepare("DELETE FROM push_outbox").run();
		return result;
	}
	const { results: claimed } = await d1
		.prepare(
			`UPDATE push_outbox SET claimed_at = ?1 WHERE id IN (
				SELECT id FROM push_outbox WHERE claimed_at IS NULL OR claimed_at < ?2 ORDER BY id LIMIT ?3)
			RETURNING id, user_id AS userId, payload, expires_at AS expiresAt`,
		)
		.bind(now, now - CLAIM_STALE_MS, budget)
		.all<Claimed>();
	if (claimed.length === 0) {
		return result;
	}
	const userIds = [...new Set(claimed.map((c) => c.userId))];
	const { results: subs } = await d1
		.prepare(
			`SELECT id, user_id AS userId, endpoint, p256dh, auth FROM push_subscriptions
			WHERE user_id IN (${userIds.map(() => "?").join(", ")}) ORDER BY id`,
		)
		.bind(...userIds)
		.all<Sub>();

	// One VAPID token per push service, reused for every message to it.
	const headers = new Map<string, Promise<string>>();
	const authFor = (endpoint: string) => {
		const origin = new URL(endpoint).origin;
		let h = headers.get(origin);
		if (!h) {
			h = vapidHeader(key, endpoint, now);
			headers.set(origin, h);
		}
		return h;
	};

	const jobs: Array<{ row: Claimed; sub: Sub }> = [];
	const done: Array<number> = [];
	const handBack: Array<number> = [];
	for (const row of claimed) {
		const mine = subs.filter((s) => s.userId === row.userId);
		if (jobs.length + mine.length > budget && jobs.length > 0) {
			handBack.push(row.id);
			continue;
		}
		done.push(row.id);
		for (const sub of mine) {
			jobs.push({ row, sub });
		}
	}

	const ok: Array<number> = [];
	const gone: Array<number> = [];
	for (let i = 0; i < jobs.length; i += CONCURRENCY) {
		await Promise.all(
			jobs.slice(i, i + CONCURRENCY).map(async ({ row, sub }) => {
				const status = await sendOne(sub, row, now, authFor, fetcher);
				if (status >= 200 && status < 300) {
					ok.push(sub.id);
					result.sent++;
				} else {
					result.failed++;
					if (status === 404 || status === 410) {
						gone.push(sub.id);
					} else {
						// No PII: the status alone.
						console.warn("push failed", status || "network error");
					}
				}
			}),
		);
	}

	const statements: Array<D1PreparedStatement> = [];
	if (done.length) {
		statements.push(
			d1.prepare(`DELETE FROM push_outbox WHERE id IN (${marks(done)})`).bind(...done),
		);
	}
	if (handBack.length) {
		statements.push(
			d1
				.prepare(`UPDATE push_outbox SET claimed_at = NULL WHERE id IN (${marks(handBack)})`)
				.bind(...handBack),
		);
	}
	const okIds = [...new Set(ok)];
	if (okIds.length) {
		statements.push(
			d1
				.prepare(`UPDATE push_subscriptions SET last_ok_at = ${now} WHERE id IN (${marks(okIds)})`)
				.bind(...okIds),
		);
	}
	const goneIds = [...new Set(gone)];
	if (goneIds.length) {
		statements.push(
			d1.prepare(`DELETE FROM push_subscriptions WHERE id IN (${marks(goneIds)})`).bind(...goneIds),
		);
		result.removed = goneIds.length;
	}
	if (statements.length) {
		await d1.batch(statements);
	}
	return result;
}

/** Sends one message to one device; the HTTP status, or 0 for a network or encryption failure. */
async function sendOne(
	sub: Sub,
	row: Claimed,
	now: number,
	authFor: (endpoint: string) => Promise<string>,
	fetcher: typeof fetch,
): Promise<number> {
	try {
		const queued = queuedSchema.parse(JSON.parse(row.payload));
		const message: PushMessage = {
			kind: queued.kind,
			title: queued.title,
			body: queued.body,
			url: queued.url,
			tag: queued.tag,
			when: queued.when,
		};
		const req = await pushRequest(await authFor(sub.endpoint), sub, JSON.stringify(message), {
			ttl: Math.max(0, Math.floor((row.expiresAt - now) / 1000)),
			urgency: queued.urgency,
			topic: queued.topic,
		});
		const res = await fetcher(req);
		return res.status;
	} catch {
		return 0;
	}
}

/** "Send a test": straight to every device the member has, skipping the queue. */
export async function sendTest(
	env: PushEnv,
	userId: number,
	fetcher?: typeof fetch,
): Promise<FlushResult> {
	const now = Date.now();
	await env.DB.prepare(
		"INSERT INTO push_outbox (user_id, payload, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)",
	)
		.bind(
			userId,
			JSON.stringify({
				kind: "test",
				title: "🦸 Notifications are on",
				body: "This is what they'll look like.",
				url: "/account#notifications",
				tag: "test",
				ttl: 300,
			} satisfies Queued),
			now,
			now + 300_000,
		)
		.run();
	return flushPush(env, { now, fetcher });
}
