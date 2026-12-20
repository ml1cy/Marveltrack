// Live quiz rules: pure functions, unit-tested in test/quiz.test.ts.
import type { QuizMode, QuizPlayer, QuizResults } from "../../shared/quiz.ts";
import { QUIZ_BASE_POINTS, QUIZ_MAX_PLAYERS, QUIZ_SPEED_POINTS } from "../../shared/quiz.ts";

export type Random = () => number;

/** A shuffled copy (sorted by a random key per item). */
export function shuffle<T>(list: ReadonlyArray<T>, random: Random = Math.random): Array<T> {
	return list
		.map((value) => ({ value, key: random() }))
		.toSorted((a, b) => a.key - b.key)
		.map((x) => x.value);
}

export const pick = <T>(list: ReadonlyArray<T>, random: Random = Math.random): T | undefined =>
	list[Math.floor(random() * list.length)];

// No 0/O or 1/I/L: codes get read out loud and typed on phones.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function gameCode(random: Random = Math.random, length = 5): string {
	let code = "";
	for (let i = 0; i < length; i++) {
		code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
	}
	return code;
}

/** Points for one answer: nothing if wrong, otherwise the base plus a bonus for speed. */
export function answerPoints(
	correct: boolean,
	answeredAt: number,
	openedAt: number,
	seconds: number,
): number {
	if (!correct) {
		return 0;
	}
	const total = seconds * 1000;
	const left = Math.min(Math.max(total - (answeredAt - openedAt), 0), total);
	return QUIZ_BASE_POINTS + Math.round((QUIZ_SPEED_POINTS * left) / total);
}

export const teamSizes = (players: ReadonlyArray<Pick<QuizPlayer, "team">>): [number, number] => [
	players.filter((p) => p.team === 0).length,
	players.filter((p) => p.team === 1).length,
];

/** Why the game can't start yet, or null if it can. Teams must be even (1v1, 2v2, …). */
export function startProblem(
	mode: QuizMode,
	players: ReadonlyArray<Pick<QuizPlayer, "team">>,
): string | null {
	if (players.length > QUIZ_MAX_PLAYERS) {
		return `At most ${QUIZ_MAX_PLAYERS} players`;
	}
	if (mode === "ffa") {
		return players.length < 2 ? "Waiting for at least 2 players" : null;
	}
	const [a, b] = teamSizes(players);
	if (a === 0 || b === 0) {
		return "Each team needs at least one player";
	}
	if (a !== b) {
		return `Teams must be even (now ${a}v${b})`;
	}
	return null;
}

/** The team a new player joins: the smaller one (red on a tie). */
export const teamForNewPlayer = (players: ReadonlyArray<Pick<QuizPlayer, "team">>): number => {
	const [a, b] = teamSizes(players);
	return b < a ? 1 : 0;
};

/** Even teams in random order (the extra player, if any, goes red). */
export function shuffleTeams<T extends { team: number | null }>(
	players: ReadonlyArray<T>,
	random: Random = Math.random,
): Array<T> {
	const order = shuffle(players, random);
	return order.map((p, i) => ({ ...p, team: i % 2 }));
}

/** Places (1 = best, ties share) for a list of scores. */
export function places(scores: ReadonlyArray<number>): Array<number> {
	return scores.map((s) => 1 + scores.filter((o) => o > s).length);
}

/** Final standings: team totals and the winners. */
export function finalResults(
	mode: QuizMode,
	players: ReadonlyArray<Pick<QuizPlayer, "userId" | "team" | "score">>,
): QuizResults & { places: Map<number, number> } {
	if (mode === "teams") {
		const teamScores = [0, 1].map((t) =>
			players.filter((p) => p.team === t).reduce((sum, p) => sum + p.score, 0),
		);
		const [red = 0, blue = 0] = teamScores;
		const winningTeam = red === blue ? null : red > blue ? 0 : 1;
		const placeOf = (team: number | null) =>
			winningTeam === null ? 1 : team === winningTeam ? 1 : 2;
		return {
			teamScores,
			winningTeam,
			winners:
				winningTeam === null
					? []
					: players.flatMap((p) => (p.team === winningTeam ? [p.userId] : [])),
			places: new Map(players.map((p) => [p.userId, placeOf(p.team)])),
		};
	}
	const top = Math.max(0, ...players.map((p) => p.score));
	return {
		teamScores: null,
		winningTeam: null,
		// Nobody wins a game where nobody scored.
		winners: top > 0 ? players.flatMap((p) => (p.score === top ? [p.userId] : [])) : [],
		places: new Map(
			players.map((p) => [p.userId, 1 + players.filter((o) => o.score > p.score).length]),
		),
	};
}

/** Which sources each question uses: spread evenly, then shuffled. */
export function sourcePlan<S>(
	sources: ReadonlyArray<S>,
	rounds: number,
	random: Random = Math.random,
): Array<S> {
	const plan: Array<S> = [];
	for (let i = 0; i < rounds && sources.length > 0; i++) {
		const source = sources[i % sources.length];
		if (source !== undefined) {
			plan.push(source);
		}
	}
	return shuffle(plan, random);
}
