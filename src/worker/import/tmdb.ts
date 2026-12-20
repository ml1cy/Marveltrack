// Minimal TMDB client. TMDB_API_KEY may be a v3 API key or a v4 read access token.

const BASE = "https://api.themoviedb.org/3";
// TMDB allows up to 20 extra responses per request with append_to_response.
export const MAX_APPEND = 20;

/** A TMDB failure; `status` is the HTTP status (429 = rate limited, 0 = unreachable). */
export class TmdbError extends Error {
	constructor(
		readonly status: number,
		path: string,
	) {
		super(`TMDB ${status} for ${path}`);
	}
}

export type TmdbSearchResult = {
	id: number;
	title?: string;
	name?: string;
	release_date?: string;
	first_air_date?: string;
	poster_path: string | null;
	overview: string;
	popularity?: number;
};

export type TmdbMovie = {
	id: number;
	title: string;
	release_date: string;
	runtime: number | null;
	poster_path: string | null;
	overview: string;
};

export type TmdbTv = {
	id: number;
	name: string;
	first_air_date: string;
	poster_path: string | null;
	overview: string;
	episode_run_time: Array<number>;
	seasons: Array<{
		season_number: number;
		name: string;
		air_date: string | null;
		episode_count: number;
	}>;
};

export type TmdbSeason = {
	season_number: number;
	episodes: Array<{
		episode_number: number;
		name: string;
		air_date: string | null;
		runtime: number | null;
	}>;
};

export class Tmdb {
	constructor(
		private readonly key: string,
		// Wrapped: the Workers runtime rejects fetch called as a method of another object.
		private readonly fetcher: typeof fetch = (input, init) => fetch(input, init),
		private readonly base: string = BASE,
	) {}

	static fromEnv(env: Env): Tmdb | null {
		const key = env.TMDB_API_KEY?.trim();
		// TMDB_API_BASE is for local end-to-end runs against a fake TMDB; empty in production.
		return key ? new Tmdb(key, undefined, env.TMDB_API_BASE || BASE) : null;
	}

	private async get<T>(path: string, params: Record<string, string | number | undefined> = {}) {
		const url = new URL(this.base + path);
		for (const [k, v] of Object.entries(params)) {
			if (v !== undefined) {
				url.searchParams.set(k, String(v));
			}
		}
		const headers: Record<string, string> = { accept: "application/json" };
		if (this.key.startsWith("eyJ")) {
			headers.authorization = `Bearer ${this.key}`;
		} else {
			url.searchParams.set("api_key", this.key);
		}
		let res: Response;
		try {
			res = await this.fetcher(url, { headers });
		} catch {
			// Status 0: TMDB couldn't be reached at all.
			throw new TmdbError(0, path);
		}
		if (!res.ok) {
			throw new TmdbError(res.status, path);
		}
		return (await res.json()) as T;
	}

	async search(
		type: "movie" | "tv",
		query: string,
		year?: number,
	): Promise<Array<TmdbSearchResult>> {
		const yearParam = type === "movie" ? { year } : { first_air_date_year: year };
		const data = await this.get<{ results: Array<TmdbSearchResult> }>(`/search/${type}`, {
			query,
			include_adult: "false",
			language: "en-US",
			...yearParam,
		});
		return data.results;
	}

	movie(id: number) {
		return this.get<TmdbMovie>(`/movie/${id}`, { language: "en-US" });
	}

	tv(id: number) {
		return this.get<TmdbTv>(`/tv/${id}`, { language: "en-US" });
	}

	season(tvId: number, n: number) {
		return this.get<TmdbSeason>(`/tv/${tvId}/season/${n}`, { language: "en-US" });
	}

	/** Movie details with watch providers and cast, in one request. Parse the result with sync.ts. */
	movieWithProviders(id: number) {
		return this.get<unknown>(`/movie/${id}`, {
			language: "en-US",
			append_to_response: "watch/providers,credits",
		});
	}

	/** Show details with watch providers and cast (across all seasons), in one request. */
	tvWithProviders(id: number) {
		return this.get<unknown>(`/tv/${id}`, {
			language: "en-US",
			append_to_response: "watch/providers,aggregate_credits",
		});
	}

	/** Several seasons (with episodes) of a show in one request, keyed "season/<n>". */
	tvSeasons(id: number, numbers: Array<number>) {
		if (numbers.length > MAX_APPEND) {
			throw new Error("too many seasons for one request");
		}
		return this.get<unknown>(`/tv/${id}`, {
			language: "en-US",
			append_to_response: numbers.map((n) => `season/${n}`).join(","),
		});
	}
}
