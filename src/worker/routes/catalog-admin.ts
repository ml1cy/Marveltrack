import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AdminCatalog, SyncBatchResult } from "../../shared/api.ts";
import {
	addTitleSchema,
	editTitleSchema,
	linkTmdbSchema,
	syncRequestSchema,
} from "../../shared/schemas.ts";
import {
	LinkError,
	autoMatchBatch,
	linkTitle,
	loadAdminCatalog,
	resetMatches,
	searchCandidates,
	unlinkTitle,
} from "../catalog/match.ts";
import { tmdbTypeFor } from "../catalog/rules.ts";
import { SYNC_BATCH, loadSyncTitle, markAllDue, syncDue, syncTitle } from "../catalog/sync.ts";
import { uniqueSlug } from "../import/service.ts";
import { Tmdb, TmdbError } from "../import/tmdb.ts";
import type { AppEnv } from "../env.ts";
import { parseBody, parseId } from "../lib/http.ts";
import { todayUtc } from "../watch/load.ts";

function requireTmdb(env: Env): Tmdb {
	const tmdb = Tmdb.fromEnv(env);
	if (!tmdb) {
		throw new HTTPException(400, {
			message: "Set the TMDB_API_KEY secret first (see README → TMDB).",
		});
	}
	return tmdb;
}

async function titleOr404(d1: D1Database, id: number) {
	const title = await d1
		.prepare("SELECT id, kind, slug FROM titles WHERE id = ?1")
		.bind(id)
		.first<{ id: number; kind: string; slug: string }>();
	if (!title) {
		throw new HTTPException(404, { message: "Title not found" });
	}
	return title;
}

/** Syncs a title right after it's linked or added; a failure is reported, not thrown. */
async function syncNow(d1: D1Database, tmdb: Tmdb, id: number): Promise<string | null> {
	const t = await loadSyncTitle(d1, id);
	if (!t) {
		return "Not linked to TMDB";
	}
	try {
		await syncTitle(d1, tmdb, t);
		return null;
	} catch (error) {
		const message =
			error instanceof TmdbError
				? error.status === 0
					? "Couldn't reach TMDB"
					: `TMDB error ${error.status}`
				: "Couldn't read TMDB's response";
		await d1.prepare("UPDATE titles SET sync_error = ?2 WHERE id = ?1").bind(id, message).run();
		return message;
	}
}

/** TMDB being down or rate-limiting shows up as a 502 with a readable message. */
async function viaTmdb<T>(fn: () => Promise<T>): Promise<T> {
	try {
		return await fn();
	} catch (error) {
		if (error instanceof TmdbError) {
			throw new HTTPException(502, {
				message:
					error.status === 429
						? "TMDB is rate-limiting us; try again in a minute."
						: error.status === 0
							? "Couldn't reach TMDB."
							: `TMDB answered with error ${error.status}.`,
			});
		}
		throw error;
	}
}

function linkErrors(error: unknown): never {
	if (error instanceof LinkError) {
		throw new HTTPException(409, { message: error.message });
	}
	throw error;
}

// Mounted under /api/admin/catalog (admin-only).
export const catalogAdminRoutes = new Hono<AppEnv>()
	.get("/", async (c) =>
		c.json<AdminCatalog>({
			titles: await loadAdminCatalog(c.env.DB),
			tmdbConfigured: Tmdb.fromEnv(c.env) !== null,
		}),
	)

	.get("/search", async (c) => {
		const tmdb = requireTmdb(c.env);
		const type = c.req.query("type");
		const q = c.req.query("q")?.trim() ?? "";
		const year = Number(c.req.query("year"));
		if (type !== "movie" && type !== "tv") {
			throw new HTTPException(400, { message: "type must be movie or tv" });
		}
		if (q.length < 2 || q.length > 100) {
			throw new HTTPException(400, { message: "Search for 2–100 characters" });
		}
		const validYear = Number.isInteger(year) && year > 1900 && year < 2100 ? year : null;
		return c.json({
			candidates: await viaTmdb(() => searchCandidates(tmdb, type, q, validYear)),
		});
	})

	.post("/auto-match", async (c) => {
		const tmdb = requireTmdb(c.env);
		return c.json(await viaTmdb(() => autoMatchBatch(c.env.DB, tmdb)));
	})

	.post("/auto-match/reset", async (c) => {
		await resetMatches(c.env.DB);
		return c.json({ ok: true });
	})

	.post("/sync", async (c) => {
		const tmdb = requireTmdb(c.env);
		const body = await parseBody(c, syncRequestSchema);
		if (body.force) {
			await markAllDue(c.env.DB);
		}
		return c.json<SyncBatchResult>(await syncDue(c.env.DB, tmdb, { limit: SYNC_BATCH }));
	})

	.post("/", async (c) => {
		const tmdb = requireTmdb(c.env);
		const body = await parseBody(c, addTitleSchema);
		const d1 = c.env.DB;
		if (tmdbTypeFor(body.kind) !== body.tmdbType) {
			throw new HTTPException(400, {
				message: body.kind === "show" ? "Shows come from TMDB TV" : "Pick a TMDB movie",
			});
		}
		const year = body.releaseDate ? Number(body.releaseDate.slice(0, 4)) : null;
		const slug = await uniqueSlug(c.var.db, body.name, year);
		const upcoming = body.releaseDate !== null && body.releaseDate > todayUtc();
		const created = await d1
			.prepare(
				`INSERT INTO titles (kind, name, slug, franchise, release_date, release_order, chrono_order, status, tracked)
				SELECT ?1, ?2, ?3, ?4, ?5, COALESCE(MAX(release_order), 0) + 1, COALESCE(MAX(release_order), 0) + 1, ?6, 1
				FROM titles RETURNING id`,
			)
			.bind(
				body.kind,
				body.name,
				slug,
				body.franchise,
				body.releaseDate,
				upcoming ? "upcoming" : "released",
			)
			.first<{ id: number }>();
		if (!created) {
			throw new Error("title insert failed");
		}
		try {
			await linkTitle(d1, { id: created.id, kind: body.kind }, body.tmdbType, body.tmdbId);
		} catch (error) {
			await d1.prepare("DELETE FROM titles WHERE id = ?1").bind(created.id).run();
			linkErrors(error);
		}
		const syncError = await syncNow(d1, tmdb, created.id);
		return c.json({ id: created.id, slug, syncError }, 201);
	})

	.put("/:id/tmdb", async (c) => {
		const id = parseId(c.req.param("id"));
		const body = await parseBody(c, linkTmdbSchema);
		const d1 = c.env.DB;
		const title = await titleOr404(d1, id);
		if (body.tmdb === null) {
			await unlinkTitle(d1, id);
			return c.json({ syncError: null });
		}
		const tmdb = requireTmdb(c.env);
		await linkTitle(d1, title, body.tmdb.type, body.tmdb.id).catch(linkErrors);
		return c.json({ syncError: await syncNow(d1, tmdb, id) });
	})

	.post("/:id/sync", async (c) => {
		const id = parseId(c.req.param("id"));
		const tmdb = requireTmdb(c.env);
		await titleOr404(c.env.DB, id);
		return c.json({ syncError: await syncNow(c.env.DB, tmdb, id) });
	})

	.patch("/:id", async (c) => {
		const id = parseId(c.req.param("id"));
		const body = await parseBody(c, editTitleSchema);
		const d1 = c.env.DB;
		await titleOr404(d1, id);
		const changes: Array<[string, string | number | null | undefined]> = [
			["name", body.name],
			["franchise", body.franchise],
			["release_order", body.releaseOrder],
			["chrono_order", body.chronoOrder],
			["release_date", body.releaseDate],
			["status", body.status],
		];
		const sets: Array<string> = [];
		const values: Array<string | number | null> = [id];
		for (const [column, value] of changes) {
			if (value !== undefined) {
				values.push(value);
				sets.push(`${column} = ?${values.length}`);
			}
		}
		await d1
			.prepare(`UPDATE titles SET ${sets.join(", ")} WHERE id = ?1`)
			.bind(...values)
			.run();
		return c.json({ ok: true });
	});
