// One live quiz game: a Durable Object named by the game's join code. Players connect over
// WebSockets (hibernation API); alarms drive the countdown, question timer and reveal. The whole
// room is kept in DO storage so it survives hibernation; results go to D1 when the game ends.
import { DurableObject } from "cloudflare:workers";
import type {
	QuizClientMessage,
	QuizPhase,
	QuizResults,
	QuizReveal,
	QuizServerMessage,
	QuizState,
} from "../../shared/quiz.ts";
import { QUIZ_COUNTDOWN_MS, QUIZ_MAX_PLAYERS, QUIZ_REVEAL_MS } from "../../shared/quiz.ts";
import { quizClientMessageSchema } from "../../shared/schemas.ts";
import { afterMutation } from "../social/after.ts";
import type { Question } from "./generate.ts";
import { buildQuestions } from "./generate.ts";
import {
	answerPoints,
	finalResults,
	shuffleTeams,
	startProblem,
	teamForNewPlayer,
} from "./rules.ts";
import type { RoomInit } from "./service.ts";
import {
	createGame,
	loadQuizData,
	markAbandoned,
	markStarted,
	removeLobbyPlayer,
	saveLobbyPlayer,
	saveLobbyTeams,
	saveResults,
} from "./service.ts";

type Member = { userId: number; name: string; emoji: string };
type Player = Member & { team: number | null; score: number; correct: number };
type Answer = { userId: number; choice: number; at: number };

type Room = RoomInit & {
	phase: QuizPhase;
	players: Array<Player>;
	// Someone has been in the lobby (an empty lobby is then abandoned, not kept waiting).
	everJoined: boolean;
	lastActivity: number;
	questions: Array<Question>;
	index: number;
	openedAt: number;
	deadline: number | null;
	answers: Array<Answer>;
	reveal: QuizReveal | null;
	results: QuizResults | null;
	rematch: string | null;
};

// Lobby: how long a dropped player has to reconnect, how long a lobby may sit idle, and how long a
// brand-new lobby waits for its host to open it.
const RECONNECT_MS = 15_000;
const LOBBY_IDLE_MS = 2 * 3_600_000;
const EMPTY_LOBBY_MS = 10 * 60_000;
// Answers that arrive just after the buzzer (network lag) still count, for base points.
const LATE_GRACE_MS = 500;
// How long a finished room keeps its state for the players still looking at the results.
const KEEP_FINISHED_MS = 3_600_000;
const MAX_MESSAGE = 1024;

export const MEMBER_HEADER = "X-Quiz-Member";

function isMember(v: unknown): v is Member {
	return (
		typeof v === "object" &&
		v !== null &&
		"userId" in v &&
		typeof v.userId === "number" &&
		"name" in v &&
		typeof v.name === "string" &&
		"emoji" in v &&
		typeof v.emoji === "string"
	);
}

export function parseMember(raw: string | null): Member | null {
	if (!raw) {
		return null;
	}
	try {
		const v: unknown = JSON.parse(raw);
		return isMember(v) ? { userId: v.userId, name: v.name, emoji: v.emoji } : null;
	} catch {
		return null;
	}
}

function decodeHeader(raw: string | null): string | null {
	try {
		return raw === null ? null : decodeURIComponent(raw);
	} catch {
		return null;
	}
}

/** A message for the player who sent a bad request (not a crash). */
class RoomError extends Error {
	readonly roomError = true;
}
const isRoomError = (e: unknown): e is RoomError =>
	typeof e === "object" && e !== null && "roomError" in e;

export class QuizRoom extends DurableObject<Env> {
	private room: Room | null = null;
	// Set while a start or rematch awaits D1, so a double tap can't run it twice.
	private busy = false;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
		void ctx.blockConcurrencyWhile(async () => {
			this.room = (await ctx.storage.get<Room>("room")) ?? null;
		});
	}

	/** Called once by createGame(), right after the game row is made. */
	async init(game: RoomInit): Promise<void> {
		if (this.room) {
			return;
		}
		this.room = {
			...game,
			phase: "lobby",
			players: [],
			everJoined: false,
			lastActivity: game.createdAt,
			questions: [],
			index: 0,
			openedAt: 0,
			deadline: null,
			answers: [],
			reveal: null,
			results: null,
			rematch: null,
		};
		await this.save();
		await this.ctx.storage.setAlarm(game.createdAt + EMPTY_LOBBY_MS);
	}

	/** The WebSocket upgrade, forwarded by the Worker with the signed-in member in a header. */
	override async fetch(request: Request): Promise<Response> {
		const room = this.room;
		const member = parseMember(decodeHeader(request.headers.get(MEMBER_HEADER)));
		if (request.headers.get("Upgrade") !== "websocket" || !member) {
			return new Response("Expected a WebSocket", { status: 426 });
		}
		if (!room || room.phase === "abandoned") {
			return new Response("Game not found", { status: 404 });
		}
		const pair = new WebSocketPair();
		const [client, server] = Object.values(pair);
		if (!client || !server) {
			return new Response("WebSocket failed", { status: 500 });
		}
		this.ctx.acceptWebSocket(server);
		server.serializeAttachment(member);
		await this.join(room, member);
		return new Response(null, { status: 101, webSocket: client });
	}

	override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
		const member = parseMember(JSON.stringify(ws.deserializeAttachment()));
		const room = this.room;
		if (!member || !room || typeof message !== "string" || message.length > MAX_MESSAGE) {
			return;
		}
		let parsed: QuizClientMessage;
		try {
			const result = quizClientMessageSchema.safeParse(JSON.parse(message));
			if (!result.success) {
				return;
			}
			parsed = result.data;
		} catch {
			return;
		}
		try {
			await this.handle(room, member, parsed);
		} catch (error) {
			if (isRoomError(error)) {
				send(ws, { type: "error", message: error.message });
				return;
			}
			throw error;
		}
	}

	override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
		try {
			ws.close(code === 1005 || code === 1006 ? 1000 : code, "bye");
		} catch {
			// Already closed.
		}
		await this.dropped();
	}

	override async webSocketError(): Promise<void> {
		await this.dropped();
	}

	override async alarm(): Promise<void> {
		const room = this.room;
		if (!room) {
			return;
		}
		const now = Date.now();
		switch (room.phase) {
			case "lobby": {
				await this.pruneLobby(room, now);
				break;
			}
			case "countdown": {
				await this.openQuestion(room, 0, now);
				break;
			}
			case "question": {
				await this.revealAnswer(room, now);
				break;
			}
			case "reveal": {
				const connected = this.connected();
				if (room.players.every((p) => !connected.has(p.userId))) {
					await this.abandon(room);
				} else if (room.index + 1 < room.questions.length) {
					await this.openQuestion(room, room.index + 1, now);
				} else {
					await this.finish(room, now);
				}
				break;
			}
			case "finished":
			case "abandoned": {
				for (const ws of this.ctx.getWebSockets()) {
					ws.close(1000, "Game over");
				}
				await this.ctx.storage.deleteAll();
				this.room = null;
				break;
			}
		}
	}

	// ---------- Players ----------

	private connected(except?: WebSocket): Set<number> {
		const ids = new Set<number>();
		for (const ws of this.ctx.getWebSockets()) {
			if (ws === except || ws.readyState !== WebSocket.OPEN) {
				continue;
			}
			const m = parseMember(JSON.stringify(ws.deserializeAttachment()));
			if (m) {
				ids.add(m.userId);
			}
		}
		return ids;
	}

	private async join(room: Room, member: Member) {
		const now = Date.now();
		const existing = room.players.find((p) => p.userId === member.userId);
		if (existing) {
			// Pick up a changed name or emoji.
			existing.name = member.name;
			existing.emoji = member.emoji;
		} else if (room.phase === "lobby" && room.players.length < QUIZ_MAX_PLAYERS) {
			const team = room.mode === "teams" ? teamForNewPlayer(room.players) : null;
			room.players.push({ ...member, team, score: 0, correct: 0 });
			room.everJoined = true;
			await saveLobbyPlayer(this.env.DB, room.gameId, member.userId, team);
		}
		if (room.phase === "lobby") {
			room.lastActivity = now;
			await this.scheduleLobby(room, now);
		}
		await this.commit(room);
	}

	/** A socket closed: lobby players get a moment to reconnect; mid-game players just show as away. */
	private async dropped() {
		const room = this.room;
		if (!room) {
			return;
		}
		if (room.phase === "lobby") {
			await this.scheduleLobby(room, Date.now());
		} else if (room.phase === "question" && this.everyoneAnswered(room)) {
			await this.revealAnswer(room, Date.now());
			return;
		}
		this.broadcast(room);
	}

	private async scheduleLobby(room: Room, now: number) {
		const connected = this.connected();
		const waiting = room.players.some((p) => !connected.has(p.userId));
		const at = waiting
			? now + RECONNECT_MS
			: room.players.length === 0 && !room.everJoined
				? room.createdAt + EMPTY_LOBBY_MS
				: room.lastActivity + LOBBY_IDLE_MS;
		await this.ctx.storage.setAlarm(at);
	}

	/** Lobby alarm: drop players who didn't come back; give up on empty or idle lobbies. */
	private async pruneLobby(room: Room, now: number) {
		const connected = this.connected();
		const gone = room.players.filter((p) => !connected.has(p.userId)).map((p) => p.userId);
		if (gone.length > 0) {
			room.players = room.players.filter((p) => connected.has(p.userId));
			if (!room.players.some((p) => p.userId === room.hostId) && room.players[0]) {
				room.hostId = room.players[0].userId;
			}
			await removeLobbyPlayer(this.env.DB, room.gameId, gone, room.hostId);
		}
		const empty =
			room.players.length === 0 && (room.everJoined || now >= room.createdAt + EMPTY_LOBBY_MS);
		if (empty || now >= room.lastActivity + LOBBY_IDLE_MS) {
			await this.abandon(room);
			return;
		}
		await this.scheduleLobby(room, now);
		await this.commit(room);
	}

	private async abandon(room: Room) {
		room.phase = "abandoned";
		room.deadline = null;
		await markAbandoned(this.env.DB, room.gameId);
		await this.commit(room);
		await this.ctx.storage.setAlarm(Date.now() + 60_000);
	}

	// ---------- Messages ----------

	private async handle(room: Room, member: Member, msg: QuizClientMessage) {
		const now = Date.now();
		const player = room.players.find((p) => p.userId === member.userId);
		const isHost = member.userId === room.hostId;
		switch (msg.type) {
			case "team": {
				if (room.phase !== "lobby" || room.mode !== "teams" || !player) {
					throw new RoomError("You can't switch teams now");
				}
				player.team = msg.team;
				room.lastActivity = now;
				await saveLobbyPlayer(this.env.DB, room.gameId, player.userId, player.team);
				await this.scheduleLobby(room, now);
				await this.commit(room);
				return;
			}
			case "shuffle": {
				if (room.phase !== "lobby" || room.mode !== "teams" || !isHost) {
					throw new RoomError("Only the host can shuffle teams");
				}
				room.players = shuffleTeams(room.players);
				room.lastActivity = now;
				await saveLobbyTeams(this.env.DB, room.gameId, room.players);
				await this.scheduleLobby(room, now);
				await this.commit(room);
				return;
			}
			case "start": {
				await this.start(room, isHost, now);
				return;
			}
			case "answer": {
				if (
					room.phase !== "question" ||
					!player ||
					msg.index !== room.index ||
					now > (room.deadline ?? 0) + LATE_GRACE_MS ||
					room.answers.some((a) => a.userId === player.userId)
				) {
					return;
				}
				const q = room.questions[room.index];
				if (!q || msg.choice >= q.choices.length) {
					return;
				}
				room.answers.push({ userId: player.userId, choice: msg.choice, at: now });
				if (this.everyoneAnswered(room)) {
					await this.revealAnswer(room, now);
				} else {
					await this.commit(room);
				}
				return;
			}
			case "rematch": {
				await this.rematch(room, isHost);
				return;
			}
		}
	}

	private async start(room: Room, isHost: boolean, now: number) {
		if (!isHost) {
			throw new RoomError("Only the host can start the game");
		}
		if (room.phase !== "lobby" || this.busy) {
			return;
		}
		// Anyone who dropped out of the lobby doesn't play.
		const connected = this.connected();
		const playing = room.players.filter((p) => connected.has(p.userId));
		const problem = startProblem(room.mode, playing);
		if (problem) {
			throw new RoomError(problem);
		}
		this.busy = true;
		try {
			const data = await loadQuizData(this.env.DB, room.groupId ?? 1, now);
			const questions = buildQuestions(data, room.sources, room.rounds);
			if (questions.length === 0) {
				throw new RoomError("There aren't any questions for these categories yet");
			}
			const started = Date.now();
			room.players = playing;
			room.questions = questions;
			room.rounds = questions.length;
			room.phase = "countdown";
			room.deadline = started + QUIZ_COUNTDOWN_MS;
			await markStarted(this.env.DB, room.gameId, room.rounds, room.players, started);
			await this.ctx.storage.setAlarm(room.deadline);
			await this.commit(room);
		} finally {
			this.busy = false;
		}
	}

	private async rematch(room: Room, isHost: boolean) {
		if (!isHost) {
			throw new RoomError("Only the host can start a rematch");
		}
		if (room.phase !== "finished" || room.rematch || this.busy) {
			return;
		}
		this.busy = true;
		try {
			const next = await createGame(this.env.DB, room.hostId, room.groupId ?? 1, {
				mode: room.mode,
				rounds: room.rounds,
				seconds: room.seconds,
				sources: room.sources,
			});
			room.rematch = next.code;
			await this.commit(room);
		} finally {
			this.busy = false;
		}
	}

	// ---------- Rounds ----------

	private everyoneAnswered(room: Room): boolean {
		const connected = this.connected();
		const present = room.players.filter((p) => connected.has(p.userId));
		return (
			present.length > 0 && present.every((p) => room.answers.some((a) => a.userId === p.userId))
		);
	}

	private async openQuestion(room: Room, index: number, now: number) {
		room.phase = "question";
		room.index = index;
		room.answers = [];
		room.reveal = null;
		room.openedAt = now;
		room.deadline = now + room.seconds * 1000;
		await this.ctx.storage.setAlarm(room.deadline);
		await this.commit(room);
	}

	private async revealAnswer(room: Room, now: number) {
		const q = room.questions[room.index];
		if (room.phase !== "question" || !q) {
			return;
		}
		const results = room.players.map((p) => {
			const a = room.answers.find((x) => x.userId === p.userId);
			const right = a?.choice === q.answer;
			const points = a ? answerPoints(right, a.at, room.openedAt, room.seconds) : 0;
			p.score += points;
			p.correct += right ? 1 : 0;
			return { userId: p.userId, choice: a?.choice ?? null, points };
		});
		room.phase = "reveal";
		room.reveal = { answer: q.answer, explanation: q.explanation, results };
		room.deadline = now + QUIZ_REVEAL_MS;
		await this.ctx.storage.setAlarm(room.deadline);
		await this.commit(room);
	}

	private async finish(room: Room, now: number) {
		const { places, ...results } = finalResults(room.mode, room.players);
		room.phase = "finished";
		room.deadline = null;
		room.results = results;
		await this.commit(room);
		const saved = await saveResults(
			this.env.DB,
			{ gameId: room.gameId, mode: room.mode, questionKeys: room.questions.map((q) => q.key) },
			room.players.map((p) => ({
				userId: p.userId,
				team: p.team,
				score: p.score,
				correct: p.correct,
				place: places.get(p.userId) ?? 1,
			})),
			results,
			now,
		);
		await this.ctx.storage.setAlarm(now + KEEP_FINISHED_MS);
		if (saved) {
			// Quiz badges, then the result (and any badges) to Discord.
			await afterMutation(
				this.env.DB,
				room.players.map((p) => p.userId),
			);
		}
	}

	// ---------- State ----------

	private async save() {
		if (this.room) {
			await this.ctx.storage.put("room", this.room);
		}
	}

	private async commit(room: Room) {
		this.room = room;
		await this.save();
		this.broadcast(room);
	}

	private broadcast(room: Room) {
		const connected = this.connected();
		const spectators = new Map<number, Member>();
		const sockets = this.ctx.getWebSockets();
		for (const ws of sockets) {
			const m = parseMember(JSON.stringify(ws.deserializeAttachment()));
			if (m && !room.players.some((p) => p.userId === m.userId)) {
				spectators.set(m.userId, m);
			}
		}
		for (const ws of sockets) {
			const m = parseMember(JSON.stringify(ws.deserializeAttachment()));
			if (m) {
				send(ws, {
					type: "state",
					state: this.view(room, m.userId, connected, [...spectators.values()]),
				});
			}
		}
	}

	private view(
		room: Room,
		viewer: number,
		connected: Set<number>,
		spectators: Array<Member>,
	): QuizState {
		const q = room.questions[room.index];
		const showQuestion = (room.phase === "question" || room.phase === "reveal") && q;
		return {
			code: room.code,
			gameId: room.gameId,
			mode: room.mode,
			rounds: room.rounds,
			seconds: room.seconds,
			sources: room.sources,
			hostId: room.hostId,
			phase: room.phase,
			players: room.players.map((p) => ({
				userId: p.userId,
				name: p.name,
				emoji: p.emoji,
				team: p.team,
				score: p.score,
				correct: p.correct,
				connected: connected.has(p.userId),
			})),
			deadline: room.deadline,
			question: showQuestion
				? {
						index: room.index,
						total: room.questions.length,
						source: q.source,
						prompt: q.prompt,
						image: q.image,
						choices: q.choices,
						deadline:
							room.phase === "question"
								? (room.deadline ?? 0)
								: room.openedAt + room.seconds * 1000,
						answered: room.answers.map((a) => a.userId),
					}
				: null,
			reveal: room.phase === "reveal" ? room.reveal : null,
			results: room.phase === "finished" ? room.results : null,
			myChoice:
				room.phase === "question" || room.phase === "reveal"
					? (room.answers.find((a) => a.userId === viewer)?.choice ?? null)
					: null,
			spectators: spectators.map((s) => ({ userId: s.userId, name: s.name, emoji: s.emoji })),
			rematch: room.rematch,
			startProblem:
				room.phase === "lobby"
					? startProblem(
							room.mode,
							room.players.filter((p) => connected.has(p.userId)),
						)
					: null,
			serverNow: Date.now(),
		};
	}
}

function send(ws: WebSocket, msg: QuizServerMessage) {
	try {
		ws.send(JSON.stringify(msg));
	} catch {
		// The socket closed under us; its close handler tidies up.
	}
}
