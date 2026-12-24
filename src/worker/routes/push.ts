import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { PushDevice, PushPrefs, PushSettings } from "../../shared/api.ts";
import { pushEndpointSchema, pushPrefsSchema, pushSubscribeSchema } from "../../shared/schemas.ts";
import { LIMITS, hit } from "../auth/rate-limit.ts";
import { currentUser, requireUser } from "../auth/session.ts";
import type { AppEnv } from "../env.ts";
import { parseBody, parseId } from "../lib/http.ts";
import { getPushSettings, removeDevice, savePrefs, sendTest, subscribe } from "../push/service.ts";

export const pushRoutes = new Hono<AppEnv>()
	.get("/push", requireUser, async (c) =>
		c.json<PushSettings>(await getPushSettings(c.env, currentUser(c).id)),
	)

	// This device turned notifications on (or its subscription changed).
	.post("/push/subscriptions", requireUser, async (c) => {
		const body = await parseBody(c, pushSubscribeSchema);
		const device = await subscribe(
			c.env.DB,
			currentUser(c).id,
			body,
			new URL(c.req.url).origin,
			c.req.header("User-Agent"),
		);
		return c.json<{ device: PushDevice }>({ device }, 201);
	})

	// This device turned them off, or is signing out.
	.post("/push/subscriptions/remove", requireUser, async (c) => {
		const { endpoint } = await parseBody(c, pushEndpointSchema);
		await removeDevice(c.env.DB, currentUser(c).id, { endpoint });
		return c.json({ ok: true });
	})

	// Forget another of your devices from the list.
	.delete("/push/subscriptions/:id", requireUser, async (c) => {
		await removeDevice(c.env.DB, currentUser(c).id, { id: parseId(c.req.param("id")) });
		return c.json({ ok: true });
	})

	.put("/push/prefs", requireUser, async (c) => {
		const changes = await parseBody(c, pushPrefsSchema);
		return c.json<{ prefs: PushPrefs }>({
			prefs: await savePrefs(c.env.DB, currentUser(c).id, changes),
		});
	})

	.post("/push/test", requireUser, async (c) => {
		const me = currentUser(c);
		const { limit, windowMs } = LIMITS.pushTestPerUser;
		if (!(await hit(c.env.DB, `push-test:${me.id}`, limit, windowMs))) {
			throw new HTTPException(429, { message: "That's enough tests for now. Try again later" });
		}
		if (!c.env.VAPID_KEY) {
			throw new HTTPException(503, { message: "Notifications aren't set up on this server yet" });
		}
		const result = await sendTest(c.env, me.id);
		return c.json(result);
	});
