import { describe, expect, it } from "vite-plus/test";
import type { Placement } from "../src/worker/opinions/tiers.ts";
import { averageStars, groupTiers, valueToTier } from "../src/worker/opinions/tiers.ts";

const p = (
	userId: number,
	targetId: number,
	tier: Placement["tier"],
	targetType: Placement["targetType"] = "title",
): Placement => ({
	userId,
	targetType,
	targetId,
	tier,
});

describe("valueToTier", () => {
	it("rounds to the nearest tier, halves up", () => {
		expect(valueToTier(6)).toBe("S");
		expect(valueToTier(5.4)).toBe("A");
		expect(valueToTier(5.5)).toBe("S");
		expect(valueToTier(3.5)).toBe("B");
		expect(valueToTier(1.2)).toBe("F");
	});

	it("clamps out-of-range values", () => {
		expect(valueToTier(9)).toBe("S");
		expect(valueToTier(0)).toBe("F");
	});
});

describe("groupTiers", () => {
	it("averages placements and needs at least two", () => {
		const out = groupTiers([p(1, 10, "S"), p(2, 10, "A"), p(1, 11, "F")]);
		expect(out).toEqual([
			{
				targetType: "title",
				targetId: 10,
				tier: "S", // 5.5 rounds up
				average: 5.5,
				spread: 0.5,
				placements: [
					{ userId: 1, tier: "S" },
					{ userId: 2, tier: "A" },
				],
			},
		]);
	});

	it("keeps titles and seasons with the same id apart", () => {
		const out = groupTiers([
			p(1, 5, "S"),
			p(2, 5, "S"),
			p(1, 5, "F", "season"),
			p(2, 5, "D", "season"),
		]);
		expect(out.map((o) => `${o.targetType}:${o.tier}`)).toEqual(["title:S", "season:D"]); // F + D = 1.5, rounds up
	});

	it("reports spread so divisive items stand out", () => {
		const [split, agreed] = groupTiers([
			p(1, 1, "S"),
			p(2, 1, "F"),
			p(1, 2, "C"),
			p(2, 2, "B"),
		]).toSorted((a, b) => a.targetId - b.targetId);
		expect(split).toMatchObject({ average: 3.5, tier: "B", spread: 2.5 });
		expect(agreed).toMatchObject({ average: 3.5, tier: "B", spread: 0.5 });
	});

	it("sorts best first, then by number of placements", () => {
		const out = groupTiers([
			p(1, 1, "A"),
			p(2, 1, "A"),
			p(1, 2, "A"),
			p(2, 2, "A"),
			p(3, 2, "A"),
			p(1, 3, "S"),
			p(2, 3, "S"),
		]);
		expect(out.map((o) => o.targetId)).toEqual([3, 2, 1]);
	});

	it("honours a custom minimum", () => {
		expect(groupTiers([p(1, 1, "A")], 1)).toHaveLength(1);
	});
});

describe("averageStars", () => {
	it("converts half-star steps to stars", () => {
		expect(averageStars([10, 7])).toBe(4.25);
		expect(averageStars([1])).toBe(0.5);
		expect(averageStars([])).toBeNull();
	});
});
