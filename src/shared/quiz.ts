// Live quiz: types and limits shared by the Worker, the game room (Durable Object) and the SPA.
// Runtime-neutral: no zod here (request schemas are in schemas.ts).
import type { Member } from "./api.ts";

export const QUIZ_SOURCES = ["tmdb", "crew", "lore", "custom"] as const;
export type QuizSource = (typeof QUIZ_SOURCES)[number];
export const QUIZ_SOURCE_LABEL: Record<QuizSource, string> = {
	tmdb: "Movies & shows",
	crew: "The crew",
	lore: "Marvel lore",
	custom: "Admin questions",
};

export const isQuizSource = (v: unknown): v is QuizSource => QUIZ_SOURCES.some((s) => s === v);

export const QUIZ_MODES = ["teams", "ffa"] as const;
export type QuizMode = (typeof QUIZ_MODES)[number];
export const isQuizMode = (v: unknown): v is QuizMode => QUIZ_MODES.some((m) => m === v);

export const QUIZ_ROUNDS = [5, 10, 15] as const;
export const QUIZ_SECONDS = [10, 15, 20] as const;
export const QUIZ_MAX_PLAYERS = 10;
// Points for a right answer: the base plus a speed bonus that shrinks to 0 at the buzzer.
export const QUIZ_BASE_POINTS = 500;
export const QUIZ_SPEED_POINTS = 500;
export const QUIZ_REVEAL_MS = 5000;
export const QUIZ_COUNTDOWN_MS = 3000;
export const TEAM_NAMES = ["Red", "Blue"] as const;

export type QuizPhase = "lobby" | "countdown" | "question" | "reveal" | "finished" | "abandoned";

export type QuizPlayer = {
	userId: number;
	name: string;
	emoji: string;
	// 0 or 1 in teams mode; null in free-for-all.
	team: number | null;
	score: number;
	correct: number;
	connected: boolean;
};

/** A question as players see it: no answer until the reveal. */
export type QuizQuestionView = {
	index: number;
	total: number;
	source: QuizSource;
	prompt: string;
	// TMDB poster path, shown zoomed in for "name that poster".
	image: string | null;
	choices: Array<string>;
	deadline: number;
	// Who has answered so far (not what).
	answered: Array<number>;
};

export type QuizReveal = {
	answer: number;
	explanation: string | null;
	results: Array<{ userId: number; choice: number | null; points: number }>;
};

export type QuizResults = {
	// Teams mode: [team 0, team 1] totals, and the winning team (null on a tie).
	teamScores: Array<number> | null;
	winningTeam: number | null;
	// Members who won (whole winning team, or the top scorers in free-for-all).
	winners: Array<number>;
};

/** The whole room as one player sees it; sent after every change. */
export type QuizState = {
	code: string;
	gameId: number;
	mode: QuizMode;
	rounds: number;
	seconds: number;
	sources: Array<QuizSource>;
	hostId: number;
	phase: QuizPhase;
	players: Array<QuizPlayer>;
	// Phase deadline (countdown, question or reveal end), server clock.
	deadline: number | null;
	question: QuizQuestionView | null;
	reveal: QuizReveal | null;
	results: QuizResults | null;
	// The viewer's own answer to the current question (null if none yet, or not playing).
	myChoice: number | null;
	// Signed-in members watching who aren't playing (joined late, or the game was full).
	spectators: Array<{ userId: number; name: string; emoji: string }>;
	// Set when the host starts a rematch: everyone moves to this code.
	rematch: string | null;
	// Why the start button is disabled, if it is.
	startProblem: string | null;
	serverNow: number;
};

export type QuizClientMessage =
	| { type: "team"; team: number }
	| { type: "shuffle" }
	| { type: "start" }
	| { type: "answer"; index: number; choice: number }
	| { type: "rematch" };

export type QuizServerMessage =
	| { type: "state"; state: QuizState }
	| { type: "error"; message: string };

// ---------- REST ----------

/** An open game in the hub: waiting for players, or in progress (to watch). */
export type QuizLobby = {
	code: string;
	status: "lobby" | "playing";
	mode: QuizMode;
	rounds: number;
	seconds: number;
	hostId: number | null;
	players: Array<{ userId: number; team: number | null }>;
	createdAt: number;
};

export type QuizGameSummary = {
	id: number;
	code: string;
	mode: QuizMode;
	finishedAt: number;
	teamScores: Array<number> | null;
	winningTeam: number | null;
	players: Array<{ userId: number; team: number | null; score: number; place: number | null }>;
};

export type QuizHub = {
	members: Array<Member>;
	lobbies: Array<QuizLobby>;
	recent: Array<QuizGameSummary>;
	// Which sources currently have enough data to ask anything.
	available: Record<QuizSource, boolean>;
};

/** The payload of a `quiz_finished` activity event. */
export type QuizActivity = {
	gameId: number;
	mode: QuizMode;
	teamScores: Array<number> | null;
	winningTeam: number | null;
	winners: Array<number>;
	players: Array<{ userId: number; team: number | null; score: number }>;
};

export type QuizGameView = {
	code: string;
	status: string;
	mode: QuizMode;
	rounds: number;
	seconds: number;
	sources: Array<QuizSource>;
	// Finished games only.
	result: QuizGameSummary | null;
};

export type QuizQuestionAdmin = {
	id: number;
	prompt: string;
	// The right answer first.
	choices: Array<string>;
	explanation: string | null;
	active: boolean;
	createdBy: number | null;
	updatedAt: number;
};

/** "2v2", "1v1", "3v2" from team sizes, or "Free-for-all". */
export function modeLabel(mode: QuizMode, teams?: Array<number>): string {
	if (mode === "ffa") {
		return "Free-for-all";
	}
	return teams && teams.length === 2 ? `${teams[0]}v${teams[1]}` : "Teams";
}
