import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ActivityPage, DiscordSettings, Leaderboards } from "../../shared/api.ts";
import { isFranchise, isPeriod } from "../../shared/api.ts";
import { discordSettingsSchema } from "../../shared/schemas.ts";
import { requireUser } from "../auth/session.ts";
import type { AppEnv } from "../env.ts";
import { parseBody } from "../lib/http.ts";
import { getDiscordSettings, saveDiscordSettings, sendTest } from "../social/discord.ts";
import { loadActivity, loadLeaderboards } from "../social/service.ts";
import { findMember, loadMembers } from "../watch/load.ts";

// Mounted at the API root (see catalog.ts): requireUser goes on each route.
export const socialRoutes = new Hono<AppEnv>();

socialRoutes.get("/leaderboards", requireUser, async (c) => {
	const period = c.req.query("period") ?? "all";
	const franchise = c.req.query("franchise") ?? null;
	if (!isPeriod(period)) {
		throw new HTTPException(400, { message: "period must be all, year or month" });
	}
	if (franchise !== null && !isFranchise(franchise)) {
		throw new HTTPException(400, { message: "Unknown franchise" });
	}
	return c.json<Leaderboards>(await loadLeaderboards(c.env.DB, { period, franchise }));
});

const ACTIVITY_PAGE_MAX = 50;

socialRoutes.get("/activity", requireUser, async (c) => {
	const d1 = c.env.DB;
	const members = await loadMembers(d1);
	const before = Number(c.req.query("before"));
	const limit = Number(c.req.query("limit") ?? 20);
	const userKey = c.req.query("user");
	const member = userKey ? findMember(members, userKey) : undefined;
	if (userKey && !member) {
		throw new HTTPException(404, { message: "Member not found" });
	}
	const page = await loadActivity(d1, {
		before: Number.isInteger(before) && before > 0 ? before : undefined,
		userId: member?.id,
		limit: Number.isInteger(limit) ? Math.min(Math.max(limit, 1), ACTIVITY_PAGE_MAX) : 20,
	});
	return c.json<ActivityPage>({ members, events: page.events, nextBefore: page.nextBefore });
});

// Mounted under /api/admin/discord (admin-only).
export const discordRoutes = new Hono<AppEnv>()
	.get("/", async (c) => c.json<DiscordSettings>(await getDiscordSettings(c.env.DB)))

	.put("/", async (c) => {
		const body = await parseBody(c, discordSettingsSchema);
		await saveDiscordSettings(c.env.DB, body, new URL(c.req.url).origin);
		return c.json<DiscordSettings>(await getDiscordSettings(c.env.DB));
	})

	.post("/test", async (c) => {
		if (!(await sendTest(c.env.DB))) {
			throw new HTTPException(502, {
				message: "Discord didn't accept the message. Check the webhook URL.",
			});
		}
		return c.json({ ok: true });
	});
