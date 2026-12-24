import type { Context } from "hono";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ChatEvent, ChatInbox, ChatMessage, ChatThreadView } from "../../shared/api.ts";
import {
	chatEditSchema,
	chatPageSchema,
	chatPostSchema,
	chatReactSchema,
	chatReadSchema,
} from "../../shared/schemas.ts";
import { LIMITS, hit } from "../auth/rate-limit.ts";
import { currentUser, requireUser } from "../auth/session.ts";
import { CHAT_MEMBER_HEADER, chatHub } from "../chat/hub.ts";
import { audience } from "../chat/rules.ts";
import type { Viewer } from "../chat/service.ts";
import {
	deleteMessage,
	editMessage,
	follow,
	loadInbox,
	loadThread,
	markRead,
	postMessage,
	react,
} from "../chat/service.ts";
import type { AppEnv } from "../env.ts";
import { groupMemberIds } from "../groups/scope.ts";
import { background } from "../lib/background.ts";
import { notifyChat } from "../push/events.ts";
import { parseBody, parseId, parseQuery } from "../lib/http.ts";

function viewer(c: Context<AppEnv>): Viewer {
	const user = c.var.user;
	if (!user) {
		throw new HTTPException(401, { message: "Sign in required" });
	}
	return { id: user.id, role: user.role, groupId: c.var.group?.id ?? null, groups: c.var.groups };
}

/** Pushes an event to whoever may see the thread, after the response; never fails the request. */
function push(
	c: Context<AppEnv>,
	event: ChatEvent,
	to: Array<number> | (() => Promise<Array<number>>),
) {
	const work = (typeof to === "function" ? to() : Promise.resolve(to))
		.then((ids) => chatHub().broadcast(JSON.stringify(event), ids))
		.catch(() => 0);
	return background(c, work);
}

/** A message goes to the two people in a DM, or to everyone in the thread's group. */
const pushMessage = (c: Context<AppEnv>, type: "message" | "update", message: ChatMessage) =>
	push(c, { type, message }, async () => {
		const who = audience(message.thread);
		if (!who) {
			return [];
		}
		return "users" in who ? who.users : groupMemberIds(c.env.DB, who.group);
	});

export const chatRoutes = new Hono<AppEnv>()
	.get("/chat", requireUser, async (c) => c.json<ChatInbox>(await loadInbox(c.env.DB, viewer(c))))

	.get("/chat/threads/:ref", requireUser, async (c) => {
		const { before } = parseQuery(c, chatPageSchema);
		return c.json<ChatThreadView>(
			await loadThread(c.env.DB, viewer(c), c.req.param("ref"), before),
		);
	})

	.post("/chat/threads/:ref/messages", requireUser, async (c) => {
		const me = viewer(c);
		const body = await parseBody(c, chatPostSchema);
		const { limit, windowMs } = LIMITS.chatPerUser;
		if (!(await hit(c.env.DB, `chat:${me.id}`, limit, windowMs))) {
			throw new HTTPException(429, { message: "Slow down a little, then try again" });
		}
		const message = await postMessage(c.env.DB, me, c.req.param("ref"), body);
		await pushMessage(c, "message", message);
		await notifyChat(c.env.DB, message, currentUser(c), c.var.group);
		return c.json<{ message: ChatMessage }>({ message }, 201);
	})

	.post("/chat/threads/:ref/read", requireUser, async (c) => {
		const me = viewer(c);
		const { lastId } = await parseBody(c, chatReadSchema);
		const read = await markRead(c.env.DB, me, c.req.param("ref"), lastId);
		// Other tabs and devices clear their badges too.
		await push(c, { type: "read", ...read }, [me.id]);
		return c.json(read);
	})

	.put("/chat/threads/:ref/follow", requireUser, async (c) =>
		c.json(await follow(c.env.DB, viewer(c), c.req.param("ref"), true)),
	)

	.delete("/chat/threads/:ref/follow", requireUser, async (c) =>
		c.json(await follow(c.env.DB, viewer(c), c.req.param("ref"), false)),
	)

	.patch("/chat/messages/:id", requireUser, async (c) => {
		const body = await parseBody(c, chatEditSchema);
		const message = await editMessage(c.env.DB, viewer(c), parseId(c.req.param("id")), body);
		await pushMessage(c, "update", message);
		return c.json<{ message: ChatMessage }>({ message });
	})

	.delete("/chat/messages/:id", requireUser, async (c) => {
		const message = await deleteMessage(c.env.DB, viewer(c), parseId(c.req.param("id")));
		await pushMessage(c, "update", message);
		return c.json<{ message: ChatMessage }>({ message });
	})

	.post("/chat/messages/:id/reactions", requireUser, async (c) => {
		const { emoji, on } = await parseBody(c, chatReactSchema);
		const message = await react(c.env.DB, viewer(c), parseId(c.req.param("id")), emoji, on);
		await pushMessage(c, "update", message);
		return c.json<{ message: ChatMessage }>({ message });
	})

	// The live connection: one per open app, for every thread. Only this Worker can reach the hub,
	// so it trusts the member header.
	.get("/chat/ws", requireUser, async (c) => {
		const me = viewer(c);
		if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
			throw new HTTPException(426, { message: "Expected a WebSocket" });
		}
		// Browsers always send Origin on WebSocket handshakes; refuse other sites' pages.
		const origin = c.req.header("Origin");
		if (origin && origin !== new URL(c.req.url).origin) {
			throw new HTTPException(403, { message: "Cross-site connection refused" });
		}
		return chatHub().fetch("https://chat-hub/ws", {
			headers: { Upgrade: "websocket", [CHAT_MEMBER_HEADER]: String(me.id) },
		});
	});
