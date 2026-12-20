// Pure rules for refreshing the catalog from TMDB. TMDB responses are parsed leniently with zod:
// missing or odd fields become null rather than failing the whole sync.

import { z } from "zod";
import type { Provider, Providers } from "../../shared/api.ts";

export const REGION = "US";

const str = z.string().nullish().catch(null);
const num = z.number().nullish().catch(null);

const providerSchema = z.object({
	provider_id: z.number(),
	provider_name: z.string(),
	logo_path: str,
	display_priority: num,
});
const providerList = z.array(providerSchema).catch([]).default([]);
const regionSchema = z.object({
	link: str,
	flatrate: providerList,
	free: providerList,
	ads: providerList,
	rent: providerList,
	buy: providerList,
});
const watchProviders = z
	.object({ results: z.record(z.string(), z.unknown()).catch({}) })
	.nullish()
	.catch(null);

// Credits (for quiz questions): movies have one role per cast entry, shows a list of roles.
const movieCredits = z
	.object({
		cast: z
			.array(
				z
					.object({ name: str, character: str, order: num })
					.catch({ name: null, character: null, order: null }),
			)
			.catch([]),
	})
	.nullish()
	.catch(null);
const tvCredits = z
	.object({
		cast: z
			.array(
				z
					.object({
						name: str,
						order: num,
						roles: z
							.array(
								z
									.object({ character: str, episode_count: num })
									.catch({ character: null, episode_count: null }),
							)
							.catch([]),
					})
					.catch({ name: null, order: null, roles: [] }),
			)
			.catch([]),
	})
	.nullish()
	.catch(null);

const movieSchema = z.object({
	release_date: str,
	runtime: num,
	poster_path: str,
	overview: str,
	"watch/providers": watchProviders,
	credits: movieCredits,
});

const tvSeasonSummary = z.object({
	season_number: z.number(),
	name: str,
	air_date: str,
	episode_count: num,
});

const tvSchema = z.object({
	first_air_date: str,
	poster_path: str,
	overview: str,
	episode_run_time: z.array(z.number()).catch([]).default([]),
	seasons: z.array(tvSeasonSummary).catch([]).default([]),
	"watch/providers": watchProviders,
	aggregate_credits: tvCredits,
});

const seasonDetail = z.object({
	season_number: z.number(),
	episodes: z
		.array(
			z.object({
				episode_number: z.number(),
				name: str,
				air_date: str,
				runtime: num,
			}),
		)
		.catch([])
		.default([]),
});

/** TMDB sends "" for unknown dates and text; treat blanks as missing. */
const blank = (v: string | null | undefined) => (v && v.trim() ? v : null);
const positive = (v: number | null | undefined) => (v && v > 0 ? Math.round(v) : null);

export type Fetched = {
	releaseDate: string | null;
	runtimeMin: number | null;
	posterPath: string | null;
	overview: string | null;
};

export type FetchedSeason = {
	number: number;
	name: string | null;
	releaseDate: string | null;
	episodeCount: number | null;
};

export type FetchedEpisode = {
	number: number;
	name: string | null;
	airDate: string | null;
	runtimeMin: number | null;
};

function providersFrom(raw: z.infer<typeof watchProviders>): Providers | null {
	const region = raw?.results[REGION];
	if (region === undefined) {
		return raw ? emptyProviders() : null;
	}
	const parsed = regionSchema.safeParse(region);
	if (!parsed.success) {
		return emptyProviders();
	}
	const r = parsed.data;
	return {
		link: blank(r.link),
		stream: toProviders(r.flatrate),
		// Free and with-ads services read the same to viewers.
		free: dedupe(toProviders([...r.free, ...r.ads])),
		rent: toProviders(r.rent),
		buy: toProviders(r.buy),
	};
}

export const emptyProviders = (): Providers => ({
	link: null,
	stream: [],
	free: [],
	rent: [],
	buy: [],
});

function toProviders(list: Array<z.infer<typeof providerSchema>>): Array<Provider> {
	return [...list]
		.sort((a, b) => (a.display_priority ?? 999) - (b.display_priority ?? 999))
		.map((p) => ({ id: p.provider_id, name: p.provider_name, logoPath: blank(p.logo_path) }));
}

function dedupe(list: Array<Provider>): Array<Provider> {
	const seen = new Set<number>();
	return list.filter((p) => !seen.has(p.id) && seen.add(p.id));
}

export type CastCredit = { name: string; character: string };
// Top-billed cast kept per title.
export const CAST_LIMIT = 12;

/** Top-billed cast with a named character; null when TMDB sent no credits (keep what's stored). */
function topCast(
	raw:
		| Array<{ name?: string | null; character?: string | null; order?: number | null }>
		| undefined,
): Array<CastCredit> | null {
	if (!raw) {
		return null;
	}
	return raw
		.flatMap((c) => {
			const name = blank(c.name);
			const character = blank(c.character);
			return name && character ? [{ name, character, order: c.order ?? 999 }] : [];
		})
		.toSorted((a, b) => a.order - b.order)
		.slice(0, CAST_LIMIT)
		.map(({ name, character }) => ({ name, character }));
}

export function parseMovie(raw: unknown): {
	fields: Fetched;
	providers: Providers | null;
	cast: Array<CastCredit> | null;
} {
	const m = movieSchema.parse(raw);
	return {
		fields: {
			releaseDate: blank(m.release_date),
			runtimeMin: positive(m.runtime),
			posterPath: blank(m.poster_path),
			overview: blank(m.overview),
		},
		providers: providersFrom(m["watch/providers"]),
		cast: topCast(m.credits?.cast),
	};
}

export function parseTv(raw: unknown): {
	fields: Fetched;
	providers: Providers | null;
	cast: Array<CastCredit> | null;
	seasons: Array<FetchedSeason>;
	fallbackRuntime: number | null;
} {
	const t = tvSchema.parse(raw);
	return {
		fields: {
			releaseDate: blank(t.first_air_date),
			runtimeMin: null,
			posterPath: blank(t.poster_path),
			overview: blank(t.overview),
		},
		providers: providersFrom(t["watch/providers"]),
		// A show's main role: the character played in the most episodes.
		cast: topCast(
			t.aggregate_credits?.cast.map((c) => ({
				name: c.name,
				order: c.order,
				character: c.roles.toSorted((a, b) => (b.episode_count ?? 0) - (a.episode_count ?? 0))[0]
					?.character,
			})),
		),
		seasons: t.seasons
			.map((s) => ({
				number: s.season_number,
				name: blank(s.name),
				releaseDate: blank(s.air_date),
				episodeCount: positive(s.episode_count),
			}))
			// Season 0 is TMDB's "Specials"; announced seasons with no date or episodes are skipped.
			.filter((s) => s.number > 0 && (s.episodeCount !== null || s.releaseDate !== null)),
		fallbackRuntime: positive(t.episode_run_time[0]),
	};
}

/** Episodes from a tvSeasons() response, by season number. */
export function parseSeasons(
	raw: unknown,
	numbers: Array<number>,
	fallbackRuntime: number | null,
): Map<number, Array<FetchedEpisode>> {
	const out = new Map<number, Array<FetchedEpisode>>();
	const record = z.record(z.string(), z.unknown()).catch({}).parse(raw);
	for (const n of numbers) {
		const parsed = seasonDetail.safeParse(record[`season/${n}`]);
		if (!parsed.success) {
			continue;
		}
		out.set(
			n,
			parsed.data.episodes
				.filter((e) => e.episode_number > 0)
				.map((e) => ({
					number: e.episode_number,
					name: blank(e.name),
					airDate: blank(e.air_date),
					runtimeMin: positive(e.runtime) ?? fallbackRuntime,
				})),
		);
	}
	return out;
}

export type TitleState = Fetched & { status: "released" | "upcoming" };

/**
 * Merges fresh TMDB data into a title. TMDB never blanks out something we have; the status
 * follows the release date when there is one.
 */
export function mergeTitle(current: TitleState, fetched: Fetched, today: string): TitleState {
	const releaseDate = fetched.releaseDate ?? current.releaseDate;
	return {
		releaseDate,
		runtimeMin: fetched.runtimeMin ?? current.runtimeMin,
		posterPath: fetched.posterPath ?? current.posterPath,
		overview: fetched.overview ?? current.overview,
		status: releaseDate ? (releaseDate <= today ? "released" : "upcoming") : current.status,
	};
}

/** Splits season numbers into requests of at most `max` appended seasons. */
export function chunk<T>(list: Array<T>, max: number): Array<Array<T>> {
	const out: Array<Array<T>> = [];
	for (let i = 0; i < list.length; i += max) {
		out.push(list.slice(i, i + max));
	}
	return out;
}

/** The kind of TMDB entry a catalog kind links to. */
export const tmdbTypeFor = (kind: string): "movie" | "tv" => (kind === "show" ? "tv" : "movie");

const storedProvider = z.object({
	id: z.number(),
	name: z.string(),
	logoPath: z.string().nullable(),
});
const storedProviders = z.object({
	link: z.string().nullable(),
	stream: z.array(storedProvider),
	free: z.array(storedProvider),
	rent: z.array(storedProvider),
	buy: z.array(storedProvider),
});

/** Reads a provider_cache row back; anything unreadable counts as no data. */
export function readStoredProviders(json: string): Providers | null {
	try {
		const parsed = storedProviders.safeParse(JSON.parse(json));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}
