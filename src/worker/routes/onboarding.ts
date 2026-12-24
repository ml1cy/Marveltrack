import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { Me, Onboarding } from "../../shared/api.ts";
import { catchUpSchema, onboardingSchema, profileSchema } from "../../shared/schemas.ts";
import { requireUser } from "../auth/session.ts";
import type { AppEnv } from "../env.ts";
import { parseBody } from "../lib/http.ts";
import {
	catchUp,
	loadOnboarding,
	setChecklistHidden,
	updateProfile,
} from "../onboarding/service.ts";
import { loadItems } from "../together/service.ts";

// Mounted at the API root, so each route takes requireUser itself.
export const onboardingRoutes = new Hono<AppEnv>();

const viewer = (c: { var: AppEnv["Variables"] }) => {
	if (!c.var.user) {
		throw new HTTPException(401, { message: "Sign in first" });
	}
	return c.var.user;
};

onboardingRoutes.post("/watch/catch-up", requireUser, async (c) => {
	const { targets } = await parseBody(c, catchUpSchema);
	const userId = viewer(c).id;
	c.set("touched", [userId]);
	const added = await catchUp(
		c.env.DB,
		userId,
		await loadItems(c.env.DB, { ids: [userId] }),
		targets,
	);
	return c.json({ added });
});

onboardingRoutes.get("/onboarding", requireUser, async (c) =>
	c.json<Onboarding>(await loadOnboarding(c.env.DB, viewer(c).id)),
);

onboardingRoutes.put("/onboarding", requireUser, async (c) => {
	const { hidden } = await parseBody(c, onboardingSchema);
	await setChecklistHidden(c.env.DB, viewer(c).id, hidden);
	return c.json<Onboarding>(await loadOnboarding(c.env.DB, viewer(c).id));
});

onboardingRoutes.patch("/me", requireUser, async (c) => {
	const changes = await parseBody(c, profileSchema);
	const me = viewer(c);
	await updateProfile(c.env.DB, me.id, changes);
	return c.json<{ user: Me }>({
		user: {
			...me,
			displayName: changes.displayName ?? me.displayName,
			emoji: changes.emoji ?? me.emoji,
		},
	});
});
