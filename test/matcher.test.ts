import { describe, expect, it } from "vite-plus/test";
import {
	decide,
	normalizeTitle,
	scoreCandidates,
	similarity,
} from "../src/worker/import/matcher.ts";
import { slugify } from "../src/worker/import/service.ts";
import { SEED_LIST } from "../src/worker/import/seed-list.ts";

describe("seed list", () => {
	it("has the 105 rows of the original list in order", () => {
		expect(SEED_LIST).toHaveLength(105);
		expect(SEED_LIST.map((r) => r.no)).toEqual(SEED_LIST.map((_, i) => i + 1));
		expect(SEED_LIST.every((r) => /^[LCIET]*$/.test(r.seen))).toBe(true);
	});

	it("marks only Avengers: Secret Wars as upcoming", () => {
		expect(SEED_LIST.filter((r) => r.upcoming).map((r) => r.name)).toEqual([
			"Avengers: Secret Wars",
		]);
	});

	it("gives every row a unique slug", () => {
		const slugs = SEED_LIST.map((r) => slugify(r.name));
		expect(new Set(slugs).size).toBe(slugs.length);
		expect(slugify("Thunderbolts*")).toBe("thunderbolts");
		expect(slugify("Deadpool & Wolverine")).toBe("deadpool-and-wolverine");
	});
});

describe("title matching", () => {
	it("normalizes common naming differences", () => {
		expect(normalizeTitle("Marvel's Daredevil")).toBe(normalizeTitle("Daredevil (Netflix)"));
		expect(normalizeTitle("Guardians of the Galaxy Vol.2")).toBe(
			normalizeTitle("Guardians of the Galaxy Vol. 2"),
		);
		expect(normalizeTitle("Marvel One-Shot: Item 47")).toBe("item 47");
	});

	it("scores exact names above near misses", () => {
		expect(similarity("Iron Man", "Iron Man")).toBe(1);
		expect(similarity("Iron Man", "Iron Man 2")).toBeLessThan(1);
	});

	const result = (id: number, title: string, release_date: string) => ({
		id,
		title,
		release_date,
		poster_path: null,
		overview: "",
	});

	it("auto-matches a confident, unambiguous movie", () => {
		const cands = scoreCandidates(["Iron Man"], 2008, [
			result(1726, "Iron Man", "2008-04-30"),
			result(10_138, "Iron Man 2", "2010-04-28"),
		]);
		expect(decide({ kind: "movie", year: 2008, upcoming: false }, cands)).toMatchObject({
			status: "matched",
			tmdbId: 1726,
		});
	});

	it("sends close calls, One-Shots, specials and recent titles to review", () => {
		const cands = scoreCandidates(["Fantastic Four"], 2005, [
			result(9738, "Fantastic Four", "2005-06-29"),
			result(166_424, "Fantastic Four", "2015-08-05"),
		]);
		// Year separates these, so this one is fine…
		expect(decide({ kind: "movie", year: 2005, upcoming: false }, cands).status).toBe("matched");

		const exact = scoreCandidates(["The Consultant"], 2011, [
			result(1, "The Consultant", "2011-09-13"),
		]);
		expect(decide({ kind: "one_shot", year: 2011, upcoming: false }, exact).status).toBe(
			"needs_review",
		);
		expect(decide({ kind: "special", year: 2022, upcoming: false }, exact).status).toBe(
			"needs_review",
		);
		expect(decide({ kind: "movie", year: 2026, upcoming: false }, exact).status).toBe(
			"needs_review",
		);
		expect(decide({ kind: "movie", year: 2011, upcoming: false }, []).status).toBe("needs_review");
	});
});
