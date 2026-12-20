import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { importRowUpdateSchema } from "../../shared/schemas.ts";
import type { ImportCandidate } from "../../shared/api.ts";
import { importRows } from "../db/schema.ts";
import type { AppEnv } from "../env.ts";
import { parseBody, parseId } from "../lib/http.ts";
import {
	getSummary,
	resetUncommitted,
	runCommitBatch,
	runMatchBatch,
	skipMatching,
	unresolvedCount,
} from "../import/service.ts";
import { Tmdb } from "../import/tmdb.ts";

function requireTmdb(env: Env): Tmdb {
	const tmdb = Tmdb.fromEnv(env);
	if (!tmdb) {
		throw new HTTPException(400, { message: "TMDB_API_KEY is not set" });
	}
	return tmdb;
}

// Mounted under /api/admin/import (admin-only).
export const importRoutes = new Hono<AppEnv>()
	.get("/", async (c) => c.json(await getSummary(c.var.db, Tmdb.fromEnv(c.env) !== null)))

	.post("/match", async (c) => c.json(await runMatchBatch(c.var.db, requireTmdb(c.env))))

	.post("/skip-matching", async (c) => {
		await skipMatching(c.var.db);
		return c.json({ ok: true });
	})

	.post("/reset", async (c) => {
		await resetUncommitted(c.var.db);
		return c.json({ ok: true });
	})

	.patch("/rows/:rowNo", async (c) => {
		const rowNo = parseId(c.req.param("rowNo"));
		const body = await parseBody(c, importRowUpdateSchema);
		const db = c.var.db;
		const [row] = await db.select().from(importRows).where(eq(importRows.rowNo, rowNo));
		if (!row) {
			throw new HTTPException(404, { message: "Row not found" });
		}
		if (row.status === "committed") {
			throw new HTTPException(409, {
				message: "Already imported; edit it in the catalog instead.",
			});
		}

		const update: Partial<typeof importRows.$inferInsert> = {};
		if (body.chronoOrder !== undefined) {
			update.chronoOrder = body.chronoOrder;
		}

		if (body.action === "confirm") {
			const tmdbId = body.tmdbId ?? row.tmdbId;
			if (!tmdbId) {
				throw new HTTPException(400, { message: "Pick a TMDB match first" });
			}
			const candidates: Array<ImportCandidate> = row.candidates ?? [];
			if (!candidates.some((cand) => cand.id === tmdbId)) {
				// A manually entered id: look it up so the review screen can show what was picked.
				const tmdb = requireTmdb(c.env);
				const found =
					row.tmdbType === "movie"
						? await tmdb.movie(tmdbId).then((m) => ({ ...m, name: m.title, date: m.release_date }))
						: await tmdb.tv(tmdbId).then((t) => ({ ...t, date: t.first_air_date }));
				candidates.unshift({
					id: tmdbId,
					name: found.name,
					date: found.date || null,
					posterPath: found.poster_path,
					overview: found.overview.slice(0, 240),
					score: 100,
				});
			}
			Object.assign(update, {
				status: "confirmed",
				tmdbId,
				candidates,
				note: "Confirmed by admin",
			});
		} else if (body.action === "no_match") {
			Object.assign(update, { status: "no_match", tmdbId: null, note: "No TMDB entry (admin)" });
		} else if (body.action === "reopen") {
			Object.assign(update, { status: row.candidates ? "needs_review" : "pending", note: null });
		}
		if (Object.keys(update).length === 0) {
			return c.json({ ok: true });
		}

		await db.update(importRows).set(update).where(eq(importRows.rowNo, rowNo));
		return c.json({ ok: true });
	})

	.post("/commit", async (c) => {
		const db = c.var.db;
		const unresolved = await unresolvedCount(db);
		if (unresolved > 0) {
			throw new HTTPException(409, {
				message: `${unresolved} rows still need matching or review before importing.`,
			});
		}
		const today = new Date().toISOString().slice(0, 10);
		return c.json(await runCommitBatch(db, Tmdb.fromEnv(c.env), today));
	});
