import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { CrewYearReview, YearReview } from "../../shared/api.ts";
import { requireUser } from "../auth/session.ts";
import type { AppEnv } from "../env.ts";
import { activeGroup, circleAudience } from "../groups/scope.ts";
import { loadCrewReview, loadYearReview } from "../review/service.ts";
import { findMember, loadMembers } from "../watch/load.ts";

const FIRST_YEAR = 1990;

function parseYear(raw: string): number {
	const year = Number(raw);
	const current = new Date().getUTCFullYear();
	if (!Number.isInteger(year) || year < FIRST_YEAR || year > current) {
		throw new HTTPException(404, { message: "No review for that year" });
	}
	return year;
}

// Mounted at the API root (see catalog.ts): requireUser goes on each route.
export const reviewRoutes = new Hono<AppEnv>()
	.get("/review/:year", requireUser, async (c) =>
		c.json<CrewYearReview>(
			await loadCrewReview(c.env.DB, parseYear(c.req.param("year")), activeGroup(c).id),
		),
	)

	.get("/review/:year/:user", requireUser, async (c) => {
		const year = parseYear(c.req.param("year"));
		// Anyone in your circle; strangers are 404.
		const member = findMember(await loadMembers(c.env.DB, circleAudience(c)), c.req.param("user"));
		if (!member) {
			throw new HTTPException(404, { message: "Member not found" });
		}
		return c.json<YearReview>(
			await loadYearReview(c.env.DB, member, year, c.var.group?.id ?? null),
		);
	});
