import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { loadSession, requireUser, currentUser } from "./auth/session.ts";
import { getDb } from "./db/client.ts";
import { groupAudience, loadGroup } from "./groups/scope.ts";
import { loadMembers } from "./watch/load.ts";
import type { MeResponse } from "../shared/api.ts";
import type { AppEnv } from "./env.ts";
import { adminRoutes } from "./routes/admin.ts";
import { authRoutes } from "./routes/auth.ts";
import { catalogRoutes } from "./routes/catalog.ts";
import { onboardingRoutes } from "./routes/onboarding.ts";
import { opinionRoutes } from "./routes/opinions.ts";
import { togetherRoutes } from "./routes/together.ts";
import { quizRoutes } from "./routes/quiz.ts";
import { reviewRoutes } from "./routes/review.ts";
import { chatRoutes } from "./routes/chat.ts";
import { groupRoutes } from "./routes/groups.ts";
import { prankRoutes } from "./routes/pranks.ts";
import { presenceRoutes } from "./routes/presence.ts";
import { pushRoutes } from "./routes/push.ts";
import { socialRoutes } from "./routes/social.ts";
import { afterMutation } from "./social/after.ts";

const app = new Hono<AppEnv>().basePath("/api");

// Same-origin check on mutating requests, on top of SameSite=Lax cookies.
app.use(csrf());
app.use(async (c, next) => {
	c.set("db", getDb(c.env.DB));
	await next();
});
app.use(loadSession);
app.use(loadGroup);
// After a successful change: award badges it may have earned and post new activity to Discord.
app.use(async (c, next) => {
	await next();
	if (c.req.method === "GET" || c.res.status >= 400) {
		return;
	}
	const work = afterMutation(c.env, c.var.touched);
	let waitUntil: ((p: Promise<unknown>) => void) | null = null;
	try {
		const ctx = c.executionCtx;
		waitUntil = (p) => ctx.waitUntil(p);
	} catch {
		// No execution context (tests): finish before responding.
	}
	if (waitUntil) {
		waitUntil(work);
	} else {
		await work;
	}
});

app.route("/auth", authRoutes);
app.get("/me", requireUser, (c) => {
	const body: MeResponse = {
		user: currentUser(c),
		groups: c.var.groups,
		group: c.var.group?.id ?? null,
	};
	return c.json(body);
});
// The active group's members (just you, before you're in a group).
app.get("/members", requireUser, async (c) =>
	c.json({ members: await loadMembers(c.env.DB, groupAudience(c)) }),
);
app.route("/admin", adminRoutes);
app.route("/", onboardingRoutes);
app.route("/", catalogRoutes);
app.route("/", opinionRoutes);
app.route("/", togetherRoutes);
app.route("/", socialRoutes);
app.route("/", reviewRoutes);
app.route("/", chatRoutes);
app.route("/", groupRoutes);
app.route("/", pushRoutes);
app.route("/", presenceRoutes);
app.route("/", prankRoutes);
app.route("/", quizRoutes);

app.notFound((c) => c.json({ error: "Not found" }, 404));
app.onError((err, c) => {
	if (err instanceof HTTPException) {
		return c.json({ error: err.message }, err.status);
	}
	console.error("unhandled error", err instanceof Error ? err.message : "unknown");
	return c.json({ error: "Something went wrong" }, 500);
});

export default app;
