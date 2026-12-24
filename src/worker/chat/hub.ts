// The chat hub: one Durable Object holding every open chat connection, so new messages, edits
// and reactions reach people as they happen. It keeps no state of its own; D1 has the messages.
// Each socket is tagged with its member id, so DMs only go to the two people in them.

import { DurableObject, exports } from "cloudflare:workers";

export const CHAT_MEMBER_HEADER = "X-Chat-Member";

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
		return new Response(null, { status: 101, webSocket: client });
	}

	/** Sends an event to everyone connected, or only to the given members. */
	async broadcast(event: string, userIds: Array<number> | null): Promise<number> {
		const sockets =
			userIds === null
				? this.ctx.getWebSockets()
				: userIds.flatMap((id) => this.ctx.getWebSockets(`u:${id}`));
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

	// Clients only send keep-alives, which the auto-response handles.
	override async webSocketMessage(): Promise<void> {}

	override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
		try {
			ws.close(code === 1005 || code === 1006 ? 1000 : code, "bye");
		} catch {
			// Already closed.
		}
	}
}

export const chatHub = () => exports.ChatHub.getByName("hub");
