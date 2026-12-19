// Pure rules for ratings and the group tier list.
import type { OpinionTarget, Tier } from "../../shared/api.ts";
import { TIERS } from "../../shared/api.ts";

export const TIER_VALUE: Record<Tier, number> = { S: 6, A: 5, B: 4, C: 3, D: 2, F: 1 };
export const MIN_GROUP_PLACEMENTS = 2;

/** Nearest tier to an average placement value (S = 6 … F = 1); halves round up a tier. */
export function valueToTier(value: number): Tier {
	const rounded = Math.min(6, Math.max(1, Math.round(value)));
	return TIERS[6 - rounded] ?? "F";
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export type Placement = OpinionTarget & { userId: number; tier: Tier };

export type GroupPlacement = OpinionTarget & {
	tier: Tier;
	average: number;
	spread: number;
	placements: Array<{ userId: number; tier: Tier }>;
};

/**
 * Averages everyone's placements per item. Items need at least `min` placements to appear.
 * Sorted best first (by average, then by how many people placed it).
 */
export function groupTiers(
	entries: Array<Placement>,
	min = MIN_GROUP_PLACEMENTS,
): Array<GroupPlacement> {
	const byTarget = Map.groupBy(entries, (e) => `${e.targetType}:${e.targetId}`);
	const out: Array<GroupPlacement> = [];
	for (const group of byTarget.values()) {
		const first = group[0];
		if (!first || group.length < min) {
			continue;
		}
		const values = group.map((e) => TIER_VALUE[e.tier]);
		const mean = values.reduce((a, b) => a + b, 0) / values.length;
		const variance = values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length;
		out.push({
			targetType: first.targetType,
			targetId: first.targetId,
			tier: valueToTier(mean),
			average: round2(mean),
			spread: round2(Math.sqrt(variance)),
			placements: group
				.map((e) => ({ userId: e.userId, tier: e.tier }))
				.sort((a, b) => TIER_VALUE[b.tier] - TIER_VALUE[a.tier] || a.userId - b.userId),
		});
	}
	return out.sort((a, b) => b.average - a.average || b.placements.length - a.placements.length);
}

/** Average rating in stars (½ … 5), from stored half-star steps (1 … 10). */
export function averageStars(steps: Array<number>): number | null {
	if (steps.length === 0) {
		return null;
	}
	return round2(steps.reduce((a, b) => a + b, 0) / steps.length / 2);
}
