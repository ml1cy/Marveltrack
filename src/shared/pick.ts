// Shared by the Worker's tests and the picker page.

import type { PickResult } from "./api.ts";

/**
 * "Surprise me": a weighted draw from the top picks, better ones likelier. `random` is in [0, 1).
 * Returns an index into `results`, or -1 when there's nothing to pick.
 */
export function surprise(
	results: Array<Pick<PickResult, "score">>,
	random: number,
	top = 5,
): number {
	const pool = results.slice(0, top);
	if (pool.length === 0) {
		return -1;
	}
	const low = Math.min(...pool.map((r) => r.score));
	// Everyone in the pool gets a chance; the best get more.
	const weights = pool.map((r) => r.score - low + 0.5);
	let target = random * weights.reduce((a, b) => a + b, 0);
	for (const [i, w] of weights.entries()) {
		target -= w;
		if (target < 0) {
			return i;
		}
	}
	return pool.length - 1;
}
