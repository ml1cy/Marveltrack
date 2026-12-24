import { relation } from "../friends/service.ts";
import { circleAudience, groupAudience } from "../groups/scope.ts";
import { Hono } from "hono";
import { loadProviders } from "../catalog/sync.ts";
import { HTTPException } from "hono/http-exception";
import type {
	Catalog,
	CatalogTitle,
	EpisodeDetail,
	MemberWatch,
	Profile,
	ProfileReview,
	RecentWatch,
	SeasonDetail,
	TitleDetail,
	WatchLogEntry,
} from "../../shared/api.ts";
import { FRANCHISES } from "../../shared/api.ts";
import { addWatchSchema, updateWatchSchema, watchTargetSchema } from "../../shared/schemas.ts";
import { requireUser } from "../auth/session.ts";
import type { AppEnv } from "../env.ts";
import { parseBody, parseId } from "../lib/http.ts";
import { loadTitleRatings, ratingSummary } from "../opinions/service.ts";
import { loadMemberBadges } from "../social/service.ts";
import { listedForTitle } from "../together/service.ts";
import {
	findMember,
	loadLogs,
	loadMembers,
	loadSeasons,
	loadTitleBySlug,
	loadTitles,
	todayUtc,
} from "../watch/load.ts";
import { addWatch, deleteWatch, removeWatch, setWatchDate } from "../watch/service.ts";
import {
	computeStats,
	emptyLogs,
	isSeasonReleased,
	listUnits,
	seasonEpisodesSeen,
	seasonWatchCount,
	titleWatchCount,
	watchedUnitKeys,
} from "../watch/stats.ts";

// Mounted at the API root, so each route takes requireUser itself (a wildcard `use` would catch
// every /api request).
export const catalogRoutes = new Hono<AppEnv>();

const me = (c: { var: AppEnv["Variables"] }) => {
	const user = c.var.user;
	if (!user) {
		throw new HTTPException(401, { message: "Sign in first" });
	}
	return user;
};

// ---------- Catalog ----------

catalogRoutes.get("/catalog", requireUser, async (c) => {
	const d1 = c.env.DB;
	// The matrix shows the active group.
	const audience = groupAudience(c);
	const [members, titles, seasons, logs] = await Promise.all([
		loadMembers(d1, audience),
		loadTitles(d1),
		loadSeasons(d1),
		loadLogs(d1, { audience }),
	]);
	const today = todayUtc();
	const seasonsByTitle = Map.groupBy(seasons, (s) => s.titleId);

	const rows: Array<CatalogTitle> = titles.map((t) => {
		const released =
			t.kind === "show"
				? (seasonsByTitle.get(t.id) ?? []).filter((s) => isSeasonReleased(s, t, today))
				: [];
		const seen: CatalogTitle["seen"] = {};
		for (const [userId, userLogs] of logs) {
			const n =
				t.kind === "show"
					? released.filter((s) => seasonWatchCount(s, userLogs) > 0).length
					: titleWatchCount(t.id, userLogs);
			if (n > 0) {
				seen[userId] = n;
			}
		}
		return {
			id: t.id,
			slug: t.slug,
			name: t.name,
			shortName: t.shortName,
			kind: t.kind,
			franchise: t.franchise,
			phase: t.phase,
			releaseDate: t.releaseDate,
			runtimeMin: t.runtimeMin,
			posterPath: t.posterPath,
			releaseOrder: t.releaseOrder,
			chronoOrder: t.chronoOrder,
			status: t.status,
			tracked: t.tracked,
			releasedSeasons: released.length,
			seen,
		};
	});

	return c.json<Catalog>({ members, titles: rows });
});

// ---------- Title page ----------

type LogRow = WatchLogEntry & { targetType: "title" | "season"; targetId: number };
type EpisodeRow = Omit<EpisodeDetail, "myDated" | "watched"> & {
	seasonId: number;
	myDated: number;
};

catalogRoutes.get("/titles/:slug", requireUser, async (c) => {
	const d1 = c.env.DB;
	const user = me(c);
	const title = await loadTitleBySlug(d1, c.req.param("slug"));
	if (!title) {
		throw new HTTPException(404, { message: "Title not found" });
	}

	// Who's seen it, ratings and reviews come from the active group.
	const audience = groupAudience(c);
	const [members, seasons, logs, mine, episodeRows, ratings, listed, providers] = await Promise.all(
		[
			loadMembers(d1, audience),
			loadSeasons(d1, title.id),
			loadLogs(d1, { titleId: title.id, audience }),
			d1
				.prepare(
					`SELECT id, target_type AS targetType, target_id AS targetId, watched_on AS watchedOn, source,
					created_at AS createdAt
				FROM watch_logs WHERE user_id = ?1 AND (
					(target_type = 'title' AND target_id = ?2)
					OR (target_type = 'season' AND target_id IN (SELECT id FROM seasons WHERE title_id = ?2)))
				ORDER BY created_at, id`,
				)
				.bind(user.id, title.id)
				.all<LogRow>(),
			d1
				.prepare(
					`SELECT e.id, e.season_id AS seasonId, e.number, e.name, e.air_date AS airDate,
					e.runtime_min AS runtimeMin, COUNT(w.id) AS myCount,
					COALESCE(SUM(w.watched_on IS NOT NULL), 0) AS myDated
				FROM episodes e JOIN seasons s ON s.id = e.season_id
				LEFT JOIN watch_logs w ON w.target_type = 'episode' AND w.target_id = e.id AND w.user_id = ?2
				WHERE s.title_id = ?1 GROUP BY e.id ORDER BY s.number, e.number`,
				)
				.bind(title.id, user.id)
				.all<EpisodeRow>(),
			loadTitleRatings(d1, title.id, audience),
			listedForTitle(d1, user.id, title.id, c.var.group?.id ?? null),
			loadProviders(d1, title.id),
		],
	);

	const today = todayUtc();
	const myLogs = mine.results;
	const myUserLogs = logs.get(user.id) ?? emptyLogs();
	const episodesBySeason = Map.groupBy(episodeRows.results, (e) => e.seasonId);
	const entry = ({ id, watchedOn, source, createdAt }: LogRow): WatchLogEntry => ({
		id,
		watchedOn,
		source,
		createdAt,
	});

	const seasonDetails: Array<SeasonDetail> = seasons.map((s) => {
		const seen: Array<MemberWatch> = [];
		for (const [userId, userLogs] of logs) {
			const count = seasonWatchCount(s, userLogs);
			const episodesSeen = seasonEpisodesSeen(s, userLogs);
			if (count > 0 || episodesSeen > 0) {
				seen.push({ userId, count, episodesSeen });
			}
		}
		const seasonLogs = myLogs.filter((l) => l.targetType === "season" && l.targetId === s.id);
		const coveredBySeason = (myUserLogs.seasons.get(s.id) ?? 0) > 0;
		const episodes = (episodesBySeason.get(s.id) ?? []).map(
			({ seasonId: _seasonId, myDated, ...e }): EpisodeDetail => ({
				...e,
				myDated: myDated > 0,
				watched: coveredBySeason || e.myCount > 0,
			}),
		);
		return {
			id: s.id,
			number: s.number,
			name: s.name,
			releaseDate: s.releaseDate,
			released: isSeasonReleased(s, title, today),
			episodeCount: s.episodes,
			minutes: s.minutes,
			seen,
			myLogs: seasonLogs.map(entry),
			myDatedLogs:
				seasonLogs.filter((l) => l.watchedOn !== null).length +
				episodes.filter((e) => e.myDated).length,
			episodes,
			rating: ratingSummary(
				ratings.get(`season:${s.id}`) ?? [],
				user.id,
				seasonWatchCount(s, myUserLogs) > 0,
			),
			listed: listed({ targetType: "season", targetId: s.id }),
		};
	});

	const seen: Array<MemberWatch> = [];
	if (title.kind !== "show") {
		for (const [userId, userLogs] of logs) {
			const count = titleWatchCount(title.id, userLogs);
			if (count > 0) {
				seen.push({ userId, count });
			}
		}
	}

	return c.json<TitleDetail>({
		providers: providers.providers,
		providersFetchedAt: providers.fetchedAt,
		listed: title.kind === "show" ? null : listed({ targetType: "title", targetId: title.id }),
		rating:
			title.kind === "show"
				? null
				: ratingSummary(
						ratings.get(`title:${title.id}`) ?? [],
						user.id,
						titleWatchCount(title.id, myUserLogs) > 0,
					),
		title: {
			id: title.id,
			slug: title.slug,
			name: title.name,
			shortName: title.shortName,
			kind: title.kind,
			franchise: title.franchise,
			phase: title.phase,
			saga: title.saga,
			releaseDate: title.releaseDate,
			runtimeMin: title.runtimeMin,
			posterPath: title.posterPath,
			overview: title.overview,
			releaseOrder: title.releaseOrder,
			chronoOrder: title.chronoOrder,
			status: title.status,
			tracked: title.tracked,
			tmdbId: title.tmdbId,
			tmdbType: title.tmdbType,
		},
		members,
		seen,
		myLogs: myLogs.filter((l) => l.targetType === "title").map(entry),
		seasons: seasonDetails,
	});
});

// ---------- Logging ----------

catalogRoutes.post("/watch", requireUser, async (c) => {
	const body = await parseBody(c, addWatchSchema);
	c.set("touched", [me(c).id]);
	const result = await addWatch(
		c.env.DB,
		me(c).id,
		{ targetType: body.targetType, targetId: body.targetId },
		body.watchedOn ?? null,
	);
	return c.json(result, 201);
});

catalogRoutes.post("/watch/remove", requireUser, async (c) => {
	const target = await parseBody(c, watchTargetSchema);
	const removed = await removeWatch(c.env.DB, me(c).id, target);
	return c.json({ removed });
});

catalogRoutes.patch("/watch/:id", requireUser, async (c) => {
	const { watchedOn } = await parseBody(c, updateWatchSchema);
	c.set("touched", [me(c).id]);
	await setWatchDate(c.env.DB, me(c).id, parseId(c.req.param("id")), watchedOn);
	return c.json({ ok: true });
});

catalogRoutes.delete("/watch/:id", requireUser, async (c) => {
	await deleteWatch(c.env.DB, me(c).id, parseId(c.req.param("id")));
	return c.json({ ok: true });
});

// ---------- Profiles ----------

catalogRoutes.get("/users/:user", requireUser, async (c) => {
	const d1 = c.env.DB;
	const viewerId = me(c).id;
	// Strangers (not in any of your groups, not your friend) are hidden: 404, as if they didn't exist.
	const member = findMember(await loadMembers(d1, circleAudience(c)), c.req.param("user"));
	if (!member) {
		throw new HTTPException(404, { message: "Member not found" });
	}

	const [titles, seasons, logs, recent, imported, reviews, counts, badges, rel] = await Promise.all(
		[
			loadTitles(d1),
			loadSeasons(d1),
			loadLogs(d1, { audience: { ids: [member.id, viewerId] } }),
			d1
				.prepare(
					`SELECT w.id, w.target_type AS targetType, t.slug, t.name, t.poster_path AS posterPath,
					s.number AS seasonNumber, w.watched_on AS watchedOn, w.source, w.created_at AS createdAt
				FROM watch_logs w
				LEFT JOIN seasons s ON w.target_type = 'season' AND s.id = w.target_id
				JOIN titles t ON t.id = CASE w.target_type WHEN 'title' THEN w.target_id ELSE s.title_id END
				WHERE w.user_id = ?1 AND w.target_type IN ('title', 'season')
					AND w.source NOT IN ('import', 'catch_up')
				ORDER BY w.created_at DESC, w.id DESC LIMIT 20`,
				)
				.bind(member.id)
				.all<RecentWatch>(),
			d1
				.prepare("SELECT COUNT(*) AS n FROM watch_logs WHERE user_id = ?1 AND source = 'import'")
				.bind(member.id)
				.first<{ n: number }>(),
			d1
				.prepare(
					`SELECT r.target_type AS targetType, r.target_id AS targetId, r.user_id AS userId, r.stars, r.review,
					r.has_spoilers AS hasSpoilers, r.updated_at AS updatedAt, t.slug, COALESCE(t.short_name, t.name) AS name,
					s.number AS seasonNumber, t.poster_path AS posterPath
				FROM ratings r
				LEFT JOIN seasons s ON r.target_type = 'season' AND s.id = r.target_id
				JOIN titles t ON t.id = CASE r.target_type WHEN 'title' THEN r.target_id ELSE s.title_id END
				WHERE r.user_id = ?1 AND r.review IS NOT NULL
				ORDER BY r.updated_at DESC LIMIT 20`,
				)
				.bind(member.id)
				.all<Omit<ProfileReview, "viewerWatched" | "hasSpoilers"> & { hasSpoilers: number }>(),
			d1
				.prepare(
					`SELECT (SELECT COUNT(*) FROM ratings WHERE user_id = ?1) AS ratings,
					(SELECT COUNT(*) FROM tier_entries WHERE user_id = ?1) AS tiers`,
				)
				.bind(member.id)
				.first<{ ratings: number; tiers: number }>(),
			loadMemberBadges(d1, member.id),
			relation(d1, viewerId, member.id),
		],
	);

	const units = listUnits(titles, seasons, todayUtc());
	const titleMap = new Map(titles.map((t) => [t.id, t]));
	const seasonMap = new Map(seasons.map((s) => [s.id, s]));
	const userLogs = logs.get(member.id) ?? emptyLogs();
	// Reviews are blurred for things the viewer hasn't watched.
	const viewerWatched = watchedUnitKeys(units, seasonMap, logs.get(viewerId) ?? emptyLogs());

	return c.json<Profile>({
		member,
		relation: rel,
		stats: computeStats(units, titleMap, seasonMap, userLogs),
		byFranchise: FRANCHISES.map((franchise) => ({
			franchise,
			...computeStats(units, titleMap, seasonMap, userLogs, franchise),
		})).filter((f) => f.total > 0),
		recent: recent.results,
		importedCount: imported?.n ?? 0,
		reviews: reviews.results.map((r) => ({
			...r,
			hasSpoilers: Boolean(r.hasSpoilers),
			viewerWatched: viewerWatched.has(`${r.targetType}:${r.targetId}`),
		})),
		ratingsCount: counts?.ratings ?? 0,
		tiersPlaced: counts?.tiers ?? 0,
		badges: badges.badges,
		streak: badges.streak,
	});
});
