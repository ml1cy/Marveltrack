// Minimal TMDB client. TMDB_API_KEY may be a v3 API key or a v4 read access token.

const BASE = "https://api.themoviedb.org/3";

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
		private readonly fetcher: typeof fetch = fetch,
	) {}

	static fromEnv(env: Env): Tmdb | null {
		const key = env.TMDB_API_KEY?.trim();
		return key ? new Tmdb(key) : null;
	}

	private async get<T>(path: string, params: Record<string, string | number | undefined> = {}) {
		const url = new URL(BASE + path);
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
		const res = await this.fetcher(url, { headers });
		if (!res.ok) {
			throw new Error(`TMDB ${res.status} for ${path}`);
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
}
