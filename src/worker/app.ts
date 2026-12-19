import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { loadSession, requireUser } from "./auth/session.ts";
import { getDb } from "./db/client.ts";
import type { AppEnv } from "./env.ts";
import { adminRoutes } from "./routes/admin.ts";
import { authRoutes } from "./routes/auth.ts";
import { catalogRoutes } from "./routes/catalog.ts";
import { opinionRoutes } from "./routes/opinions.ts";
import { togetherRoutes } from "./routes/together.ts";

const app = new Hono<AppEnv>().basePath("/api");

// Same-origin check on mutating requests, on top of SameSite=Lax cookies.
app.use(csrf());
app.use(async (c, next) => {
	c.set("db", getDb(c.env.DB));
	await next();
});
app.use(loadSession);

app.route("/auth", authRoutes);
app.get("/me", requireUser, (c) => c.json({ user: c.var.user }));
app.get("/members", requireUser, async (c) => {
	const { results } = await c.env.DB.prepare(
		"SELECT id, username, display_name AS displayName, emoji, avatar_url AS avatarUrl, role, username IS NOT NULL AS claimed FROM users ORDER BY id",
	).all();
	return c.json({ members: results });
});
app.route("/admin", adminRoutes);
app.route("/", catalogRoutes);
app.route("/", opinionRoutes);
app.route("/", togetherRoutes);

app.notFound((c) => c.json({ error: "Not found" }, 404));
app.onError((err, c) => {
	if (err instanceof HTTPException) {
		return c.json({ error: err.message }, err.status);
	}
	console.error("unhandled error", err instanceof Error ? err.message : "unknown");
	return c.json({ error: "Something went wrong" }, 500);
});

export default app;
