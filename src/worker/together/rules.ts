// Pure rules for lists, polls and watch parties (unit-tested in test/together.test.ts).

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const POLL_MAX_MS = 30 * DAY;
// Parties can be recorded up to a month after the fact, and planned up to a year ahead.
export const PARTY_PAST_MS = 30 * DAY;
export const PARTY_FUTURE_MS = 366 * DAY;
// A party can be wrapped up (and watches logged) from shortly before its start time.
export const PARTY_EARLY_WRAP_MS = 3 * HOUR;

/**
 * The option with the most votes. Ties go to the option listed first, and are flagged.
 * No votes at all: no winner.
 */
export function pollWinner(options: Array<{ id: number; votes: number }>): {
	winnerOptionId: number | null;
	tied: boolean;
} {
	let best = 0;
	let winnerOptionId: number | null = null;
	let tied = false;
	for (const o of options) {
		if (o.votes > best) {
			best = o.votes;
			winnerOptionId = o.id;
			tied = false;
		} else if (o.votes === best && best > 0) {
			tied = true;
		}
	}
	return { winnerOptionId, tied };
}

/** Whether `next` is a reordering of exactly the ids in `current` (no additions, drops or repeats). */
export function isReorder(current: Array<number>, next: Array<number>): boolean {
	if (current.length !== next.length) {
		return false;
	}
	const ids = new Set(current);
	const seen = new Set<number>();
	for (const id of next) {
		if (!ids.has(id) || seen.has(id)) {
			return false;
		}
		seen.add(id);
	}
	return true;
}

/** A poll's closing time must be in the future and at most 30 days away. */
export function validClosesAt(closesAt: number, now: number): boolean {
	return closesAt > now && closesAt <= now + POLL_MAX_MS;
}

export function validPartyTime(scheduledAt: number, now: number): boolean {
	return scheduledAt >= now - PARTY_PAST_MS && scheduledAt <= now + PARTY_FUTURE_MS;
}

export function canWrapUp(scheduledAt: number, now: number): boolean {
	return now >= scheduledAt - PARTY_EARLY_WRAP_MS;
}
