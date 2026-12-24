// Posts each group's activity to its own Discord channel, through a webhook its admins set.
// Never sends review text: activity payloads don't carry it, and nothing here reads ratings.
import type {
	ActivityEvent,
	DiscordEvent,
	DiscordSettings,
	Member,
	TierItem,
} from "../../shared/api.ts";
import { DISCORD_EVENTS, DISCORD_WEBHOOK_PATTERN } from "../../shared/api.ts";
import { badgeByKey } from "../../shared/badges.ts";
import type { QuizActivity } from "../../shared/quiz.ts";
import { modeLabel } from "../../shared/quiz.ts";
import { itemIndex, loadCatalogRecords, targetKey } from "../opinions/service.ts";
import { notifyReminders } from "../push/service.ts";
import { loadMembers } from "../watch/load.ts";
import { loadActivity } from "./service.ts";

// Settings rows are per group ('discord_webhook_url:3'); the site URL is shared.
const KEY = {
	url: (g: number) => `discord_webhook_url:${g}`,
	events: (g: number) => `discord_events:${g}`,
	cursor: (g: number) => `discord_cursor:${g}`,
	site: "site_url",
} as const;

const MAX_EVENTS_PER_FLUSH = 50;
const EMBEDS_PER_MESSAGE = 10;
const REMINDER_WINDOW_MS = 75 * 60_000;

const COLORS: Record<DiscordEvent, number> = {
	watched: 0xe2_36_36,
	rewatched: 0xe2_36_36,
	rated: 0xf5_c5_18,
	reviewed: 0xf5_c5_18,
	badge: 0xa8_55_f7,
	joined: 0x22_c5_5e,
	party_scheduled: 0x0e_a5_e9,
	party_completed: 0x0e_a5_e9,
	party_reminder: 0x0e_a5_e9,
	poll_opened: 0xf9_73_16,
	poll_closed: 0xf9_73_16,
	released: 0xe2_36_36,
	quiz_finished: 0x14_b8_a6,
	caught_up: 0xe2_36_36,
};

const isDiscordEvent = (v: unknown): v is DiscordEvent => DISCORD_EVENTS.some((e) => e === v);

// ---------- Settings ----------

type Stored = { url: string | null; events: Array<DiscordEvent>; cursor: string; siteUrl: string };

async function readSettings(d1: D1Database, groupId: number): Promise<Stored> {
	const { results } = await d1
		.prepare("SELECT key, value FROM settings WHERE key IN (?1, ?2, ?3, ?4)")
		.bind(KEY.url(groupId), KEY.events(groupId), KEY.cursor(groupId), KEY.site)
		.all<{ key: string; value: string }>();
	const get = (k: string) => results.find((r) => r.key === k)?.value ?? null;
	let events: Array<DiscordEvent> = [...DISCORD_EVENTS];
	const rawEvents = get(KEY.events(groupId));
	if (rawEvents !== null) {
		try {
			const parsed: unknown = JSON.parse(rawEvents);
			events = Array.isArray(parsed) ? parsed.filter(isDiscordEvent) : events;
		} catch {
			// Keep the defaults.
		}
	}
	return {
		url: get(KEY.url(groupId)),
		events,
		cursor: get(KEY.cursor(groupId)) ?? "0",
		siteUrl: get(KEY.site) ?? "",
	};
}

const webhookId = (url: string | null) =>
	url ? (/\/webhooks\/(\d+)\//.exec(url)?.[1] ?? null) : null;

export async function getDiscordSettings(
	d1: D1Database,
	groupId: number,
): Promise<DiscordSettings> {
	const s = await readSettings(d1, groupId);
	return { configured: s.url !== null, webhookId: webhookId(s.url), events: s.events };
}

const upsert = (d1: D1Database, key: string, value: string) =>
	d1
		.prepare(
			"INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
		)
		.bind(key, value);

/**
 * Saves the webhook and event toggles. A newly set webhook starts from the latest activity,
 * so history isn't replayed into the channel. `siteUrl` (the request origin) builds links.
 */
export async function saveDiscordSettings(
	d1: D1Database,
	groupId: number,
	input: { webhookUrl?: string | null; events: Array<DiscordEvent> },
	siteUrl: string,
): Promise<void> {
	const current = await readSettings(d1, groupId);
	const statements = [
		upsert(d1, KEY.events(groupId), JSON.stringify([...new Set(input.events)])),
		upsert(d1, KEY.site, siteUrl),
	];
	if (input.webhookUrl === null) {
		statements.push(d1.prepare("DELETE FROM settings WHERE key = ?1").bind(KEY.url(groupId)));
	} else if (input.webhookUrl !== undefined && input.webhookUrl !== current.url) {
		const latest = await d1
			.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM activity")
			.first<{ id: number }>();
		statements.push(
			upsert(d1, KEY.url(groupId), input.webhookUrl),
			upsert(d1, KEY.cursor(groupId), String(latest?.id ?? 0)),
		);
	}
	await d1.batch(statements);
}

// ---------- Formatting ----------

/** Escapes Discord markdown in user-written text (poll questions, locations, names). */
export function escapeMarkdown(text: string): string {
	return text.replaceAll(/[\\*_~`|>[\]()#@<:]/g, (ch) => `\\${ch}`);
}

export function starsText(steps: number): string {
	const stars = steps / 2;
	return `${"★".repeat(Math.floor(stars))}${stars % 1 ? "½" : ""} (${stars}/5)`;
}

const unix = (ms: number) => Math.floor(ms / 1000);

type FormatContext = { members: Map<number, Member>; siteUrl: string };

function who(ctx: FormatContext, userId: number | null): string {
	const m = userId === null ? undefined : ctx.members.get(userId);
	return m ? `${m.emoji} **${escapeMarkdown(m.displayName)}**` : "Someone";
}

function link(ctx: FormatContext, item: TierItem | null): string {
	if (!item) {
		return "something";
	}
	const name = escapeMarkdown(
		item.seasonNumber === null ? item.name : `${item.name} Season ${item.seasonNumber}`,
	);
	return ctx.siteUrl ? `[${name}](${ctx.siteUrl}/t/${item.slug})` : `**${name}**`;
}

const emojis = (ctx: FormatContext, ids: Array<number>) =>
	ids.map((id) => ctx.members.get(id)?.emoji ?? "").join("");

/** One line of Discord markdown for an activity event. */
export function describeEvent(e: ActivityEvent, ctx: FormatContext): string {
	const by = who(ctx, e.userId);
	switch (e.type) {
		case "watched":
			return `${by} watched ${link(ctx, e.item)}`;
		case "rewatched":
			return `${by} rewatched ${link(ctx, e.item)}`;
		case "rated":
			return `${by} rated ${link(ctx, e.item)}${e.stars ? ` ${starsText(e.stars)}` : ""}`;
		case "reviewed":
			return `${by} reviewed ${link(ctx, e.item)}${e.stars ? ` ${starsText(e.stars)}` : ""}`;
		case "badge": {
			const badge = e.badgeKey ? badgeByKey(e.badgeKey) : undefined;
			return badge
				? `${by} earned ${badge.icon} **${badge.name}**: ${badge.description}`
				: `${by} earned a badge`;
		}
		case "joined":
			return `${by} joined the tracker 👋`;
		case "party_scheduled":
			return `${by} planned a watch party for ${link(ctx, e.item)}${e.scheduledAt ? ` on <t:${unix(e.scheduledAt)}:F>` : ""} 🍿`;
		case "party_completed":
			return `${by} wrapped up a watch party for ${link(ctx, e.item)}${e.attendees.length ? `: ${emojis(ctx, e.attendees)} watched it together` : ""}`;
		case "poll_opened":
			return `${by} started a poll: **${escapeMarkdown(e.question ?? "")}**${ctx.siteUrl ? ` ([vote](${ctx.siteUrl}/lists/polls))` : ""}`;
		case "poll_closed":
			return `🗳️ Poll closed${e.question ? `: **${escapeMarkdown(e.question)}**` : ""}${e.winner ? ` → ${link(ctx, e.winner)} wins` : " with no votes"}`;
		case "released":
			return `🎬 ${link(ctx, e.item)} is out now`;
		case "quiz_finished":
			return e.quiz ? describeQuiz(e.quiz, ctx) : "🧠 A quiz ended";
		case "caught_up": {
			const count = e.count ?? e.items.length;
			const named = e.items.slice(0, 3).map((i) => link(ctx, i));
			const rest = count - named.length;
			const list =
				named.length === 0 ? "" : `: ${named.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
			return `${by} caught up on ${count} ${count === 1 ? "thing" : "things"} they'd already seen${list}`;
		}
		default:
			return `${by} did something`;
	}
}

const points = (n: number) => n.toLocaleString("en-US");

/** "🧠 Quiz (2v2): 🥷🏿🥬 beat 🌲🐊 4,200–3,100" and friends. */
export function describeQuiz(q: QuizActivity, ctx: FormatContext): string {
	const players = q.players.toSorted((a, b) => b.score - a.score);
	const team = (t: number) => players.filter((p) => p.team === t).map((p) => p.userId);
	const label = modeLabel(q.mode, [team(0).length, team(1).length]);
	const play = ctx.siteUrl ? ` ([play](${ctx.siteUrl}/quiz))` : "";
	if (q.mode === "teams" && q.teamScores) {
		const [red = 0, blue = 0] = q.teamScores;
		if (q.winningTeam === null) {
			return `🧠 Quiz (${label}): ${emojis(ctx, team(0))} and ${emojis(ctx, team(1))} tied at ${points(red)}${play}`;
		}
		const w = q.winningTeam;
		const [win, lose] = w === 0 ? [red, blue] : [blue, red];
		return `🧠 Quiz (${label}): ${emojis(ctx, team(w))} beat ${emojis(ctx, team(1 - w))} ${points(win)}–${points(lose)}${play}`;
	}
	const scores = players
		.map((p) => `${ctx.members.get(p.userId)?.emoji ?? ""} ${points(p.score)}`)
		.join(" · ");
	const winners = q.winners.length
		? `${q.winners.map((id) => who(ctx, id)).join(" and ")} won`
		: "nobody scored";
	return `🧠 Quiz (${label.toLowerCase()}): ${winners} · ${scores}${play}`;
}

type Embed = { description: string; color: number; timestamp: string };

export function embedFor(e: ActivityEvent, ctx: FormatContext): Embed {
	return {
		description: describeEvent(e, ctx),
		color: COLORS[e.type],
		timestamp: new Date(e.createdAt).toISOString(),
	};
}

// ---------- Sending ----------

/** POSTs to the webhook; a network failure resolves to null rather than throwing. */
async function send(
	url: string,
	fetcher: typeof fetch,
	payload: { embeds?: Array<Embed>; content?: string },
): Promise<Response | null> {
	try {
		return await fetcher(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				username: "Marvel Tracker",
				...payload,
				// Never ping anyone, whatever the text says.
				allowed_mentions: { parse: [] },
			}),
		});
	} catch {
		return null;
	}
}

async function post(url: string, embeds: Array<Embed>, fetcher: typeof fetch): Promise<void> {
	for (let i = 0; i < embeds.length; i += EMBEDS_PER_MESSAGE) {
		const res = await send(url, fetcher, {
			embeds: embeds.slice(i, i + EMBEDS_PER_MESSAGE),
		});
		if (!res?.ok) {
			// No PII: just the status.
			console.warn("discord webhook failed", res?.status ?? "network error");
			return;
		}
	}
}

/**
 * Posts activity newer than the cursor. The cursor is claimed with a compare-and-set first, so
 * overlapping flushes never post the same event twice (a failed post is dropped, not retried).
 */
export async function flushDiscord(d1: D1Database, fetcher: typeof fetch = fetch): Promise<number> {
	let posted = 0;
	for (const groupId of await groupsWithWebhooks(d1)) {
		posted += await flushGroup(d1, groupId, fetcher);
	}
	return posted;
}

/** Groups that have a webhook set. */
async function groupsWithWebhooks(d1: D1Database): Promise<Array<number>> {
	const { results } = await d1
		.prepare(
			`SELECT CAST(substr(key, length('discord_webhook_url:') + 1) AS INTEGER) AS id
			FROM settings WHERE key LIKE 'discord_webhook_url:%'`,
		)
		.all<{ id: number }>();
	return results.map((r) => r.id).filter((id) => Number.isSafeInteger(id) && id > 0);
}

/** One group's feed (see loadActivity's group scope), posted to its channel. */
async function flushGroup(d1: D1Database, groupId: number, fetcher: typeof fetch): Promise<number> {
	const s = await readSettings(d1, groupId);
	if (!s.url) {
		return 0;
	}
	const catalog = await loadCatalogRecords(d1);
	const { events, lastId } = await loadActivity(
		d1,
		{ after: Number(s.cursor) || 0, limit: MAX_EVENTS_PER_FLUSH, scope: { group: groupId } },
		catalog,
	);
	if (lastId === null) {
		return 0;
	}
	const claim = await d1
		.prepare(
			`INSERT INTO settings (key, value) VALUES (?1, ?3)
			ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE settings.value = ?2`,
		)
		.bind(KEY.cursor(groupId), s.cursor, String(lastId))
		.run();
	if (claim.meta.changes === 0) {
		return 0;
	}
	const enabled = new Set(s.events);
	const members = new Map((await loadMembers(d1, { group: groupId })).map((m) => [m.id, m]));
	const ctx = { members, siteUrl: s.siteUrl };
	const embeds = events.filter((e) => enabled.has(e.type)).map((e) => embedFor(e, ctx));
	if (embeds.length > 0) {
		await post(s.url, embeds, fetcher);
	}
	return embeds.length;
}

/** Reminds about parties starting within the next 75 minutes, once each: the channel and devices. */
export async function sendPartyReminders(
	d1: D1Database,
	now = Date.now(),
	fetcher: typeof fetch = fetch,
): Promise<number> {
	const { results } = await d1
		.prepare(
			`UPDATE parties SET reminded_at = ?1
			WHERE status = 'planned' AND reminded_at IS NULL AND scheduled_at > ?1 AND scheduled_at <= ?2
			RETURNING id, group_id AS groupId, host_id AS hostId, target_type AS targetType,
				target_id AS targetId, scheduled_at AS scheduledAt, location`,
		)
		.bind(now, now + REMINDER_WINDOW_MS)
		.all<PartyReminder>();
	// Members who turned on notifications get one too, whether or not the group uses Discord.
	await notifyReminders(d1, results, now);
	// Each group's reminders go to its own channel.
	let posted = 0;
	for (const [groupId, parties] of Map.groupBy(results, (p) => p.groupId ?? 0)) {
		posted += await remindGroup(d1, groupId, parties, now, fetcher);
	}
	return posted;
}

type PartyReminder = {
	id: number;
	groupId: number | null;
	hostId: number | null;
	targetType: "title" | "season";
	targetId: number;
	scheduledAt: number;
	location: string | null;
};

async function remindGroup(
	d1: D1Database,
	groupId: number,
	results: Array<PartyReminder>,
	now: number,
	fetcher: typeof fetch,
): Promise<number> {
	const s = await readSettings(d1, groupId);
	if (results.length === 0 || !s.url || !s.events.includes("party_reminder")) {
		return 0;
	}
	const [catalog, memberList, rsvps] = await Promise.all([
		loadCatalogRecords(d1),
		loadMembers(d1, { group: groupId }),
		d1
			.prepare(
				`SELECT party_id AS partyId, user_id AS userId FROM party_rsvps
				WHERE status = 'going' AND party_id IN (${results.map(() => "?").join(", ")})`,
			)
			.bind(...results.map((r) => r.id))
			.all<{ partyId: number; userId: number }>(),
	]);
	const items = itemIndex(catalog);
	const ctx = { members: new Map(memberList.map((m) => [m.id, m])), siteUrl: s.siteUrl };
	const embeds = results.map((p) => {
		const going = rsvps.results.filter((r) => r.partyId === p.id).map((r) => r.userId);
		return {
			description: `🍿 Watch party for ${link(ctx, items.get(targetKey(p)) ?? null)} starts <t:${unix(p.scheduledAt)}:R>${p.location ? ` at ${escapeMarkdown(p.location)}` : ""}${going.length ? `. Going: ${emojis(ctx, going)}` : ""}`,
			color: COLORS.party_reminder,
			timestamp: new Date(now).toISOString(),
		};
	});
	await post(s.url, embeds, fetcher);
	return embeds.length;
}

/** Sends a test message; returns whether Discord accepted it. */
export async function sendTest(
	d1: D1Database,
	groupId: number,
	fetcher: typeof fetch = fetch,
): Promise<boolean> {
	const s = await readSettings(d1, groupId);
	if (!s.url || !DISCORD_WEBHOOK_PATTERN.test(s.url)) {
		return false;
	}
	const res = await send(s.url, fetcher, {
		content: "🦸 Marvel Tracker is connected. Activity will show up here.",
	});
	return res?.ok ?? false;
}
