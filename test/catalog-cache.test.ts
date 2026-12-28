import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";
import { loadSeasons, loadTitles } from "../src/worker/watch/load.ts";
import { seedCatalog } from "./helpers.ts";

/** D1 with every prepared statement's SQL recorded, to see what a load actually read. */
function counting() {
	const sql: Array<string> = [];
	const d1 = new Proxy(env.DB, {
		get(target, prop) {
			if (prop === "prepare") {
				return (query: string) => {
					sql.push(query);
					return target.prepare(query);
				};
			}
			const value: unknown = Reflect.get(target, prop);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
	const catalogReads = () => sql.filter((q) => /FROM (titles|seasons)/.test(q)).length;
	return { d1, catalogReads };
}

const version = async () =>
	(
		await env.DB.prepare("SELECT value FROM settings WHERE key = 'catalog_version'").first<{
			value: string;
		}>()
	)?.value;

describe("catalog cache", () => {
	it("reads the catalog once, then only the version row until something changes", async () => {
		const f = await seedCatalog();
		const { d1, catalogReads } = counting();

		const first = await loadTitles(d1);
		expect(first.map((t) => t.name)).toEqual(["Iron Man", "Daredevil", "Avengers: Secret Wars"]);
		await loadTitles(d1);
		await loadSeasons(d1);
		await loadSeasons(d1);
		expect(catalogReads()).toBe(2); // one titles read, one seasons read

		// A real change: the next load sees it.
		await env.DB.prepare("UPDATE titles SET name = 'Iron Man (2008)' WHERE id = ?1")
			.bind(f.ironMan)
			.run();
		expect((await loadTitles(d1))[0]?.name).toBe("Iron Man (2008)");
		expect(catalogReads()).toBe(3);

		// Episodes count toward their season's totals.
		await env.DB.prepare(
			"INSERT INTO episodes (season_id, number, name, runtime_min) VALUES (?1, 4, 'Episode 4', 45)",
		)
			.bind(f.s1)
			.run();
		const s1 = (await loadSeasons(d1, f.daredevil)).find((s) => s.id === f.s1);
		expect(s1).toMatchObject({ episodes: 4, minutes: 210 });
	});

	it("ignores sync bookkeeping and identical rewrites", async () => {
		const f = await seedCatalog();
		const before = await version();
		expect(before).toBeTruthy();
		await env.DB.prepare(
			`UPDATE titles SET synced_at = 123, sync_error = 'x', "cast" = '[]', name = name WHERE id = ?1`,
		)
			.bind(f.ironMan)
			.run();
		await env.DB.prepare("UPDATE episodes SET name = name, runtime_min = runtime_min").run();
		expect(await version()).toBe(before);

		await env.DB.prepare("UPDATE seasons SET release_date = '2015-04-11' WHERE id = ?1")
			.bind(f.s2)
			.run();
		expect(await version()).not.toBe(before);
	});

	it("filters one title's seasons and hands out read-only records", async () => {
		const f = await seedCatalog();
		const seasons = await loadSeasons(env.DB, f.daredevil);
		expect(seasons.map((s) => s.number)).toEqual([1, 2]);
		expect(await loadSeasons(env.DB, f.ironMan)).toEqual([]);

		// Callers get their own array to sort, but the records themselves are shared.
		const titles = await loadTitles(env.DB);
		titles.reverse();
		expect((await loadTitles(env.DB))[0]?.id).toBe(f.ironMan);
		expect(() => {
			Object.assign(titles[0] ?? {}, { name: "changed" });
		}).toThrow();
	});

	it("doesn't cache without a version row", async () => {
		await seedCatalog();
		await env.DB.prepare("DELETE FROM settings WHERE key = 'catalog_version'").run();
		const { d1, catalogReads } = counting();
		await loadTitles(d1);
		await loadTitles(d1);
		expect(catalogReads()).toBe(2);
	});
});
