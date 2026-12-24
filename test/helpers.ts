import { env } from "cloudflare:workers";
import app from "../src/worker/app.ts";

export const SETUP_CODE = "test-setup-code";
export const ADMIN = { username: "ijaz", password: "infinity-stones-6" };

export type Res = { status: number; body: any; cookie: string | null };

export async function call(
	method: string,
	path: string,
	opts: { body?: unknown; cookie?: string | null; ip?: string; group?: number } = {},
): Promise<Res> {
	const headers: Record<string, string> = {
		"CF-Connecting-IP": opts.ip ?? "203.0.113.1",
		origin: "https://tracker.example",
	};
	if (opts.body !== undefined) {
		headers["content-type"] = "application/json";
	}
	if (opts.cookie) {
		headers.cookie = opts.cookie;
	}
	if (opts.group !== undefined) {
		headers["X-Group"] = String(opts.group);
	}
	const res = await app.request(
		`https://tracker.example${path}`,
		{ method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) },
		env,
	);
	const setCookie = res.headers.get("set-cookie");
	const cookie = setCookie ? setCookie.split(";")[0]! : null;
	const text = await res.text();
	return { status: res.status, body: text ? JSON.parse(text) : null, cookie };
}

export function tokenFrom(link: string): string {
	return new URL(link).searchParams.get("token")!;
}

/** First-run setup: claims the Ijaz admin profile and returns its session cookie. */
export async function setupAdmin(): Promise<string> {
	const res = await call("POST", "/api/auth/setup", { body: { code: SETUP_CODE, ...ADMIN } });
	if (res.status !== 200 || !res.cookie) {
		throw new Error(`setup failed: ${res.status} ${JSON.stringify(res.body)}`);
	}
	return res.cookie;
}

export async function login(username: string, password: string): Promise<Res> {
	return call("POST", "/api/auth/login", { body: { username, password } });
}

/** Admin creates an invite link; returns its token. */
export async function invite(
	adminCookie: string,
	body: { userId?: number; displayName?: string; emoji?: string },
): Promise<string> {
	const res = await call("POST", "/api/admin/invites", { cookie: adminCookie, body });
	if (res.status !== 201) {
		throw new Error(`invite failed: ${res.status} ${JSON.stringify(res.body)}`);
	}
	return tokenFrom(res.body.link);
}

export async function accept(token: string, username: string | undefined, password: string) {
	return call("POST", "/api/auth/invite/accept", { body: { token, username, password } });
}

export async function userIdByName(name: string): Promise<number> {
	const row = await env.DB.prepare("SELECT id FROM users WHERE display_name = ?1")
		.bind(name)
		.first<{ id: number }>();
	return row!.id;
}

export type Fixture = {
	ironMan: number;
	daredevil: number;
	secretWars: number;
	s1: number;
	s2: number;
	s1Episodes: Array<number>;
	s2Episodes: Array<number>;
};

/** A tiny catalog: a movie, a two-season show (3 + 2 episodes) and an upcoming movie. */
export async function seedCatalog(): Promise<Fixture> {
	const title = (
		name: string,
		slug: string,
		kind: string,
		franchise: string,
		order: number,
		runtime: number | null,
		status = "released",
	) =>
		env.DB.prepare(
			`INSERT INTO titles (kind, name, slug, franchise, release_order, runtime_min, status, release_date)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, '2008-05-02') RETURNING id`,
		)
			.bind(kind, name, slug, franchise, order, runtime, status)
			.first<{ id: number }>()
			.then((r) => r!.id);
	const ironMan = await title("Iron Man", "iron-man", "movie", "MCU", 1, 126);
	const daredevil = await title("Daredevil", "daredevil", "show", "Netflix", 2, null);
	const secretWars = await title(
		"Avengers: Secret Wars",
		"avengers-secret-wars",
		"movie",
		"MCU",
		3,
		150,
		"upcoming",
	);

	const season = (n: number) =>
		env.DB.prepare(
			"INSERT INTO seasons (title_id, number, name, release_date) VALUES (?1, ?2, ?3, '2015-04-10') RETURNING id",
		)
			.bind(daredevil, n, `Season ${n}`)
			.first<{ id: number }>()
			.then((r) => r!.id);
	const s1 = await season(1);
	const s2 = await season(2);
	const episodes = async (seasonId: number, runtimes: Array<number>) => {
		const ids: Array<number> = [];
		for (const [i, runtime] of runtimes.entries()) {
			const row = await env.DB.prepare(
				"INSERT INTO episodes (season_id, number, name, runtime_min) VALUES (?1, ?2, ?3, ?4) RETURNING id",
			)
				.bind(seasonId, i + 1, `Episode ${i + 1}`, runtime)
				.first<{ id: number }>();
			ids.push(row!.id);
		}
		return ids;
	};
	return {
		ironMan,
		daredevil,
		secretWars,
		s1,
		s2,
		s1Episodes: await episodes(s1, [50, 55, 60]),
		s2Episodes: await episodes(s2, [50, 50]),
	};
}

/** Admin plus a second signed-in member (Lucas). */
export async function twoMembers() {
	const admin = await setupAdmin();
	const lucasId = await userIdByName("Lucas");
	const token = await invite(admin, { userId: lucasId });
	const res = await accept(token, "lucas", "spinach-power-1");
	if (!res.cookie) {
		throw new Error("accept failed");
	}
	return { admin, adminId: await userIdByName("Ijaz"), lucas: res.cookie, lucasId };
}
