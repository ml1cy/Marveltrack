import { Hono } from "hono";
import type { PresenceSnapshot } from "../../shared/api.ts";
import { presenceSchema } from "../../shared/schemas.ts";
import { currentUser, requireUser } from "../auth/session.ts";
import { chatHub } from "../chat/hub.ts";
import type { AppEnv } from "../env.ts";
import { background } from "../lib/background.ts";
import { parseBody } from "../lib/http.ts";
import { loadPresence, setHidden } from "../presence/service.ts";

export const presenceRoutes = new Hono<AppEnv>()
	// Who in your circle is online, and when the others were last in the app.
	.get("/presence", requireUser, async (c) =>
		c.json<PresenceSnapshot>(
			await loadPresence(c.env.DB, currentUser(c).id, (ids) => chatHub().online(ids)),
		),
	)

	// Show or hide your own status; hiding it also hides everyone else's from you.
	.put("/presence", requireUser, async (c) => {
		const { hidden } = await parseBody(c, presenceSchema);
		const me = currentUser(c);
		await setHidden(c.env.DB, me.id, hidden);
		await background(
			c,
			chatHub()
				.statusChanged(me.id)
				.catch(() => undefined),
		);
		return c.json<PresenceSnapshot>(
			await loadPresence(c.env.DB, me.id, (ids) => chatHub().online(ids)),
		);
	});
