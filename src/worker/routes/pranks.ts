// The site owner's prank screen: fake ads, pop-ups and silly effects sent to people who have the
// app open. Only the owner (who set the site up) can use it; for everyone else it doesn't exist.
// Pranks go over the live hub and leave nothing behind.

import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ChatEvent } from "../../shared/api.ts";
import type { PrankTarget } from "../../shared/pranks.ts";
import { prankSendSchema } from "../../shared/schemas.ts";
import { currentUser, requireUser } from "../auth/session.ts";
import { chatHub } from "../chat/hub.ts";
import type { AppEnv } from "../env.ts";
import { parseBody } from "../lib/http.ts";

type TargetRow = Omit<PrankTarget, "online"> & { hidden: number };

/** 404 for anyone but the owner, as if the screen didn't exist. */
function assertOwner(c: Parameters<typeof currentUser>[0]) {
	if (!currentUser(c).owner) {
		throw new HTTPException(404, { message: "Not found" });
	}
}

async function targets(d1: D1Database, ownerId: number) {
	const { results } = await d1
		.prepare(
			`SELECT id, username, display_name AS displayName, emoji, presence_hidden AS hidden
			FROM users WHERE username IS NOT NULL AND id != ?1 ORDER BY display_name COLLATE NOCASE`,
		)
		.bind(ownerId)
		.all<TargetRow>();
	return results;
}

export const prankRoutes = new Hono<AppEnv>()
	// Everyone who's joined, with who has the app open. People who hide their online status stay
	// hidden here too: they can still be pranked, but the screen can't tell whether they're in.
	.get("/pranks", requireUser, async (c) => {
		assertOwner(c);
		const people = await targets(c.env.DB, currentUser(c).id);
		const online = new Set(
			await chatHub().online(people.filter((p) => !p.hidden).map((p) => p.id)),
		);
		return c.json<{ people: Array<PrankTarget & { hidden: boolean }> }>({
			people: people.map(({ hidden, ...p }) => ({
				...p,
				hidden: hidden === 1,
				online: online.has(p.id),
			})),
		});
	})

	.post("/pranks", requireUser, async (c) => {
		assertOwner(c);
		const { to, prank } = await parseBody(c, prankSendSchema);
		const people = await targets(c.env.DB, currentUser(c).id);
		const known = new Map(people.map((p) => [p.id, p]));
		const ids = [...new Set(to)].filter((id) => known.has(id));
		if (ids.length === 0) {
			throw new HTTPException(400, { message: "Pick someone to prank" });
		}
		const hub = chatHub();
		const event: ChatEvent = { type: "prank", prank: { ...prank, id: crypto.randomUUID() } };
		await hub.broadcast(JSON.stringify(event), ids);
		// Only report on people whose status isn't hidden.
		const visible = ids.filter((id) => !known.get(id)?.hidden);
		const online = new Set(await hub.online(visible));
		return c.json({
			delivered: visible.filter((id) => online.has(id)),
			offline: visible.filter((id) => !online.has(id)),
			unknown: ids.filter((id) => known.get(id)?.hidden),
		});
	});
