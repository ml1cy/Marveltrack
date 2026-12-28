// The live hub: one Durable Object holding every open app's connection, so new messages, edits,
// reactions, pop-up notices and online status reach people as they happen. D1 has the messages.
// Each socket is tagged with its member id, so DMs only go to the two people in them.
//
// Online status: a socket counts once its page says it's visible ("here"), and stops when the page
// is hidden ("away") or the socket closes. Someone who leaves is shown offline only after a short
// grace period, so switching apps on a phone doesn't flicker. Sockets that stop answering pings
// (a phone that slept without closing them) are closed by the alarm.

import { DurableObject, exports } from "cloudflare:workers";
import type { PresenceEvent } from "../../shared/api.ts";
import { loadSubject, presenceMessages, touchLastSeen, watchers } from "../presence/service.ts";

export const CHAT_MEMBER_HEADER = "X-Chat-Member";

// How long someone stays "online" after leaving, in case they're straight back.
export const AWAY_GRACE_MS = 45_000;
// Clients ping every 25 s; a socket silent for this long is gone.
const STALE_MS = 80_000;
const SWEEP_MS = 60_000;
const AWAY = "away:";

type Attachment = { id: number; here: boolean; since: number };

function attachment(ws: WebSocket): Attachment | null {
	const a: unknown = ws.deserializeAttachment();
	if (typeof a !== "object" || a === null || !("id" in a) || typeof a.id !== "number") {
		return null;
	}
	const here = "here" in a && a.here === true;
	const since = "since" in a && typeof a.since === "number" ? a.since : 0;
	return { id: a.id, here, since };
}

export class ChatHub extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		// Keep-alives are answered without waking the object.
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
	}

	/** The WebSocket upgrade, forwarded by the Worker with the signed-in member's id. */
	override async fetch(request: Request): Promise<Response> {
		const id = Number(request.headers.get(CHAT_MEMBER_HEADER));
		if (request.headers.get("Upgrade") !== "websocket" || !Number.isInteger(id) || id <= 0) {
			return new Response("Expected a WebSocket", { status: 426 });
		}
		const pair = new WebSocketPair();
		const [client, server] = Object.values(pair);
		if (!client || !server) {
			return new Response("WebSocket failed", { status: 500 });
		}
		this.ctx.acceptWebSocket(server, [`u:${id}`]);
		server.serializeAttachment({ id, here: false, since: Date.now() } satisfies Attachment);
		return new Response(null, { status: 101, webSocket: client });
	}

	/** Sends an event to everyone connected, or only to the given members. */
	async broadcast(event: string, userIds: Array<number> | null): Promise<number> {
		const sockets =
			userIds === null
				? this.ctx.getWebSockets()
				: [...new Set(userIds)].flatMap((id) => this.ctx.getWebSockets(`u:${id}`));
		let sent = 0;
		for (const ws of sockets) {
			try {
				ws.send(event);
				sent += 1;
			} catch {
				// Closing; the client refetches when it reconnects.
			}
		}
		return sent;
	}

	/** Several events at once, each to its own members (pop-ups from one run of the feed). */
	async deliver(batch: Array<{ to: Array<number>; event: string }>): Promise<number> {
		let sent = 0;
		for (const { to, event } of batch) {
			sent += await this.broadcast(event, to);
		}
		return sent;
	}

	/**
	 * Which of these members have the app open right now: on screen (`here`) or connected with the
	 * page in the background (`away`). No grace period: this is about who'd see something now.
	 */
	async connected(userIds: Array<number>): Promise<{ here: Array<number>; away: Array<number> }> {
		const here: Array<number> = [];
		const away: Array<number> = [];
		for (const id of new Set(userIds)) {
			if (this.isHere(id)) {
				here.push(id);
			} else if (this.ctx.getWebSockets(`u:${id}`).length > 0) {
				away.push(id);
			}
		}
		return { here, away };
	}

	/** Sends to each member's sockets and says who it reached, on screen or in the background. */
	async reach(
		event: string,
		userIds: Array<number>,
	): Promise<{ here: Array<number>; away: Array<number> }> {
		const here: Array<number> = [];
		const away: Array<number> = [];
		for (const id of new Set(userIds)) {
			let reached = false;
			for (const ws of this.ctx.getWebSockets(`u:${id}`)) {
				try {
					ws.send(event);
					reached = true;
				} catch {
					// Closing.
				}
			}
			if (reached) {
				(this.isHere(id) ? here : away).push(id);
			}
		}
		return { here, away };
	}

	/** Which of these members are online (including anyone inside their grace period). */
	async online(userIds: Array<number>): Promise<Array<number>> {
		const leaving = await this.leaving();
		return userIds.filter((id) => this.isHere(id) || leaving.has(id));
	}

	/** After someone hides or shows their status: tell their circle how they look now. */
	async statusChanged(userId: number): Promise<void> {
		const subject = await loadSubject(this.env.DB, userId);
		if (!subject) {
			return;
		}
		const online = !subject.hidden && (this.isHere(userId) || (await this.leaving()).has(userId));
		const at = subject.hidden ? null : online ? Date.now() : subject.lastSeenAt;
		const event: PresenceEvent = { type: "presence", id: userId, online, at };
		const to = await watchers(this.env.DB, userId);
		await this.broadcast(
			JSON.stringify(event),
			to.map((w) => w.id),
		);
	}

	// Clients send "here" and "away" as their page is shown and hidden; pings are auto-answered.
	override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
		if (message !== "here" && message !== "away") {
			return;
		}
		const a = attachment(ws);
		const here = message === "here";
		if (!a || a.here === here) {
			return;
		}
		const was = this.isHere(a.id);
		ws.serializeAttachment({ ...a, here, since: Date.now() } satisfies Attachment);
		await this.moved(a.id, was, this.isHere(a.id), Date.now());
	}

	override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
		try {
			ws.close(code === 1005 || code === 1006 ? 1000 : code, "bye");
		} catch {
			// Already closed.
		}
		await this.dropped(ws);
	}

	override async webSocketError(ws: WebSocket): Promise<void> {
		await this.dropped(ws);
	}

	override async alarm(): Promise<void> {
		await this.settle(Date.now());
	}

	/**
	 * Closes sockets that stopped answering, and shows offline anyone whose grace period is over.
	 * The alarm runs it; tests call it with a later `now`.
	 */
	async settle(now: number): Promise<void> {
		for (const ws of this.ctx.getWebSockets()) {
			const a = attachment(ws);
			if (!a?.here) {
				continue;
			}
			const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
			const last = Math.max(a.since, pinged);
			if (now - last > STALE_MS) {
				const was = this.isHere(a.id);
				ws.serializeAttachment({ ...a, here: false } satisfies Attachment);
				try {
					ws.close(1001, "stale");
				} catch {
					// Already closed.
				}
				await this.moved(a.id, was, this.isHere(a.id), last);
			}
		}
		const away = await this.ctx.storage.list<number>({ prefix: AWAY });
		for (const [key, at] of away) {
			if (now - at < AWAY_GRACE_MS) {
				continue;
			}
			await this.ctx.storage.delete(key);
			const id = Number(key.slice(AWAY.length));
			if (!this.isHere(id)) {
				await this.announce(id, false, at);
			}
		}
		await this.schedule(now);
	}

	// ---------- Internals ----------

	private isHere(userId: number, except?: WebSocket): boolean {
		return this.ctx
			.getWebSockets(`u:${userId}`)
			.some((ws) => ws !== except && attachment(ws)?.here === true);
	}

	private async leaving(): Promise<Set<number>> {
		const away = await this.ctx.storage.list<number>({ prefix: AWAY });
		return new Set([...away.keys()].map((k) => Number(k.slice(AWAY.length))));
	}

	private async dropped(ws: WebSocket): Promise<void> {
		const a = attachment(ws);
		if (!a?.here) {
			return;
		}
		ws.serializeAttachment({ ...a, here: false } satisfies Attachment);
		const still = this.isHere(a.id, ws);
		await this.moved(a.id, true, still, Date.now());
	}

	/** Someone's last visible page went away, or their first came back. */
	private async moved(userId: number, was: boolean, now: boolean, at: number): Promise<void> {
		if (was === now) {
			return;
		}
		const key = `${AWAY}${userId}`;
		if (now) {
			// Back within the grace period: as far as anyone saw, they never left.
			if ((await this.ctx.storage.get<number>(key)) !== undefined) {
				await this.ctx.storage.delete(key);
			} else {
				await this.announce(userId, true, at);
			}
		} else {
			await this.ctx.storage.put(key, at);
		}
		await this.schedule(Date.now());
	}

	private async announce(userId: number, online: boolean, at: number): Promise<void> {
		try {
			const subject = await loadSubject(this.env.DB, userId);
			await touchLastSeen(this.env.DB, userId, at);
			if (!subject) {
				return;
			}
			const audience = await watchers(this.env.DB, userId);
			for (const m of presenceMessages(userId, online, at, subject, audience)) {
				await this.broadcast(JSON.stringify(m.event), m.to);
			}
		} catch (error) {
			console.error("presence update failed", error instanceof Error ? error.message : "unknown");
		}
	}

	/** Wakes for the next grace period to end, and every minute while anyone is here. */
	private async schedule(now: number): Promise<void> {
		const away = await this.ctx.storage.list<number>({ prefix: AWAY });
		const times = [...away.values()].map((at) => at + AWAY_GRACE_MS);
		if (this.ctx.getWebSockets().some((ws) => attachment(ws)?.here === true)) {
			times.push(now + SWEEP_MS);
		}
		if (times.length === 0) {
			await this.ctx.storage.deleteAlarm();
			return;
		}
		const next = Math.max(now + 1000, Math.min(...times));
		const current = await this.ctx.storage.getAlarm();
		if (current === null || current > next || current < now) {
			await this.ctx.storage.setAlarm(next);
		}
	}
}

export const chatHub = () => exports.ChatHub.getByName("hub");
