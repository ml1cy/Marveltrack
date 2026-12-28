// The site owner's prank screen: fake ads, pop-ups and silly effects sent to people who have the
// app open. Only the owner (who set the site up) can use it; for everyone else it doesn't exist.
// Pranks go over the live hub and leave nothing behind.

import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ChatEvent } from "../../shared/api.ts";
import type { PrankResult, PrankTarget } from "../../shared/pranks.ts";
import { prankSendSchema } from "../../shared/schemas.ts";
import { currentUser, requireUser } from "../auth/session.ts";
import { chatHub } from "../chat/hub.ts";
import type { AppEnv } from "../env.ts";
import { parseBody } from "../lib/http.ts";

type TargetRow = Omit<PrankTarget, "online" | "background" | "hidden" | "you"> & { hidden: number };

/** 404 for anyone but the owner, as if the screen didn't exist. */
function assertOwner(c: Parameters<typeof currentUser>[0]) {
	if (!currentUser(c).owner) {
		throw new HTTPException(404, { message: "Not found" });
	}
}

/** Everyone who's joined, the owner first (to try a prank on themselves). */
async function targets(d1: D1Database, ownerId: number) {
	const { results } = await d1
		.prepare(
			`SELECT id, username, display_name AS displayName, emoji, presence_hidden AS hidden
			FROM users WHERE username IS NOT NULL ORDER BY id = ?1 DESC, display_name COLLATE NOCASE`,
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
		const me = currentUser(c).id;
		const people = await targets(c.env.DB, me);
		// Your own status is yours to see, hidden or not.
		const hidden = (p: TargetRow) => p.hidden === 1 && p.id !== me;
		const { here, away } = await chatHub().connected(
			people.filter((p) => !hidden(p)).map((p) => p.id),
		);
		return c.json<{ people: Array<PrankTarget> }>({
			people: people.map((p) => ({
				...p,
				hidden: hidden(p),
				online: here.includes(p.id),
				background: away.includes(p.id),
				you: p.id === me,
			})),
		});
	})

	.post("/pranks", requireUser, async (c) => {
		assertOwner(c);
		const { to, prank } = await parseBody(c, prankSendSchema);
		const me = currentUser(c).id;
		const people = await targets(c.env.DB, me);
		const known = new Map(people.map((p) => [p.id, p]));
		const ids = [...new Set(to)].filter((id) => known.has(id));
		if (ids.length === 0) {
			throw new HTTPException(400, { message: "Pick someone to prank" });
		}
		const hub = chatHub();
		const event: ChatEvent = { type: "prank", prank: { ...prank, id: crypto.randomUUID() } };
		const { here, away } = await hub.reach(JSON.stringify(event), ids);
		// Only report on people whose status isn't hidden.
		const hidden = (id: number) => known.get(id)?.hidden === 1 && id !== me;
		const visible = ids.filter((id) => !hidden(id));
		return c.json<PrankResult>({
			delivered: visible.filter((id) => here.includes(id)),
			waiting: visible.filter((id) => away.includes(id)),
			offline: visible.filter((id) => !here.includes(id) && !away.includes(id)),
			unknown: ids.filter(hidden),
		});
	});
