import { runDurableObjectAlarm } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";
import type { QuizServerMessage, QuizState } from "../src/shared/quiz.ts";
import app from "../src/worker/app.ts";
import type { QuizData } from "../src/worker/quiz/generate.ts";
import {
	buildQuestions,
	cleanCharacter,
	finish,
	questionFrom,
} from "../src/worker/quiz/generate.ts";
import { LORE } from "../src/worker/quiz/lore.ts";
import {
	answerPoints,
	finalResults,
	gameCode,
	places,
	shuffleTeams,
	sourcePlan,
	startProblem,
	teamForNewPlayer,
} from "../src/worker/quiz/rules.ts";
import { call, seedCatalog, twoMembers } from "./helpers.ts";

/** Deterministic random numbers (mulberry32). */
function seeded(seed: number) {
	let a = seed;
	return () => {
		a = (a + 0x6d_2b_79_f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
	};
}

const player = (userId: number, team: number | null, score = 0) => ({
	userId,
	name: `P${userId}`,
	emoji: "🙂",
	team,
	score,
	correct: 0,
	connected: true,
});

describe("quiz rules", () => {
	it("scores right answers with a speed bonus", () => {
		expect(answerPoints(false, 1000, 0, 10)).toBe(0);
		expect(answerPoints(true, 0, 0, 10)).toBe(1000);
		expect(answerPoints(true, 5000, 0, 10)).toBe(750);
		expect(answerPoints(true, 10_000, 0, 10)).toBe(500);
		// Late (within the grace period) still gets the base.
		expect(answerPoints(true, 10_400, 0, 10)).toBe(500);
	});

	it("only starts with even teams or 2+ players", () => {
		expect(startProblem("ffa", [player(1, null)])).toMatch(/at least 2/);
		expect(startProblem("ffa", [player(1, null), player(2, null)])).toBeNull();
		expect(startProblem("teams", [player(1, 0), player(2, 0)])).toMatch(/Each team/);
		expect(startProblem("teams", [player(1, 0), player(2, 1), player(3, 0)])).toMatch(/2v1/);
		expect(startProblem("teams", [player(1, 0), player(2, 1)])).toBeNull();
		expect(
			startProblem("teams", [player(1, 0), player(2, 1), player(3, 0), player(4, 1)]),
		).toBeNull();
		const eleven = Array.from({ length: 11 }, (_, i) => player(i, null));
		expect(startProblem("ffa", eleven)).toMatch(/At most/);
	});

	it("balances teams", () => {
		expect(teamForNewPlayer([])).toBe(0);
		expect(teamForNewPlayer([{ team: 0 }])).toBe(1);
		expect(teamForNewPlayer([{ team: 0 }, { team: 1 }])).toBe(0);
		expect(teamForNewPlayer([{ team: 1 }, { team: 1 }, { team: 0 }])).toBe(0);
		const shuffled = shuffleTeams(
			[player(1, 0), player(2, 0), player(3, 0), player(4, 0)],
			seeded(3),
		);
		expect(shuffled.filter((p) => p.team === 0)).toHaveLength(2);
		expect(shuffled.filter((p) => p.team === 1)).toHaveLength(2);
	});

	it("works out winners and places", () => {
		expect(places([300, 500, 300, 0])).toEqual([2, 1, 2, 4]);

		const teams = finalResults("teams", [
			player(1, 0, 900),
			player(2, 1, 700),
			player(3, 0, 100),
			player(4, 1, 400),
		]);
		expect(teams.teamScores).toEqual([1000, 1100]);
		expect(teams.winningTeam).toBe(1);
		expect(teams.winners.toSorted((x, y) => x - y)).toEqual([2, 4]);
		expect(teams.places.get(1)).toBe(2);
		expect(teams.places.get(4)).toBe(1);

		const tie = finalResults("teams", [player(1, 0, 500), player(2, 1, 500)]);
		expect(tie.winningTeam).toBeNull();
		expect(tie.winners).toEqual([]);

		const ffa = finalResults("ffa", [
			player(1, null, 800),
			player(2, null, 800),
			player(3, null, 200),
		]);
		expect(ffa.winners).toEqual([1, 2]);
		expect(ffa.places.get(3)).toBe(3);
		// Nobody wins when nobody scored.
		expect(finalResults("ffa", [player(1, null), player(2, null)]).winners).toEqual([]);
	});

	it("makes readable codes and even source plans", () => {
		const code = gameCode(seeded(1));
		expect(code).toMatch(/^[A-HJ-KMNP-Z2-9]{5}$/);
		const plan = sourcePlan(["tmdb", "lore", "crew"], 10, seeded(2));
		expect(plan).toHaveLength(10);
		expect(plan.filter((s) => s === "tmdb")).toHaveLength(4);
		expect(plan.filter((s) => s === "lore")).toHaveLength(3);
		expect(sourcePlan([], 5)).toEqual([]);
	});
});

describe("lore bank", () => {
	it("has well-formed questions with unique ids", () => {
		expect(LORE.length).toBeGreaterThanOrEqual(200);
		expect(new Set(LORE.map((q) => q.id)).size).toBe(LORE.length);
		expect(new Set(LORE.map((q) => q.q.toLowerCase())).size).toBe(LORE.length);
		for (const q of LORE) {
			const all = [q.a, ...q.wrong].map((x) => x.trim().toLowerCase());
			expect(new Set(all).size, q.id).toBe(4);
			expect(
				all.every((x) => x.length > 0),
				q.id,
			).toBe(true);
			expect(q.q.endsWith("?"), q.id).toBe(true);
		}
	});
});

// ---------- Generators ----------

const cast = (pairs: Array<[string, string]>) =>
	pairs.map(([name, character]) => ({ name, character }));

function sampleData(): QuizData {
	const movie = (
		id: number,
		name: string,
		date: string,
		runtime: number,
		people: Array<[string, string]>,
	) => ({
		id,
		name,
		kind: "movie" as const,
		releaseDate: date,
		runtimeMin: runtime,
		posterPath: `/p${id}.jpg`,
		cast: cast(people),
	});
	const members = [1, 2, 3, 4].map((id) => ({ id, label: `M${id}` }));
	const unit = (
		key: string,
		label: string,
		seen: Array<number>,
		ratings: Array<[number, number]>,
	) => ({
		key,
		label,
		seenBy: new Set(seen),
		ratings: new Map(ratings),
	});
	return {
		titles: [
			movie(1, "Iron Man", "2008-05-02", 126, [
				["Robert Downey Jr.", "Tony Stark"],
				["Gwyneth Paltrow", "Pepper Potts"],
			]),
			movie(2, "Thor", "2011-05-06", 115, [
				["Chris Hemsworth", "Thor"],
				["Tom Hiddleston", "Loki"],
			]),
			movie(3, "The Avengers", "2012-05-04", 143, [
				["Robert Downey Jr.", "Tony Stark"],
				["Chris Evans", "Steve Rogers / Captain America"],
			]),
			movie(4, "Ant-Man", "2015-07-17", 117, [
				["Paul Rudd", "Scott Lang"],
				["Michael Douglas", "Hank Pym"],
			]),
			movie(5, "Black Panther", "2018-02-16", 134, [
				["Chadwick Boseman", "T'Challa / Black Panther"],
				["Letitia Wright", "Shuri"],
			]),
			movie(6, "Logan", "2017-03-03", 137, [
				["Hugh Jackman", "Logan"],
				["Dafne Keen", "Laura"],
			]),
			{
				id: 7,
				name: "Loki",
				kind: "show",
				releaseDate: "2021-06-09",
				runtimeMin: null,
				posterPath: "/p7.jpg",
				cast: null,
			},
		],
		seasons: [{ titleId: 7, number: 1, episodeCount: 6 }],
		members,
		watchedCount: new Map([
			[1, 40],
			[2, 30],
			[3, 30],
			[4, 5],
		]),
		minutes: new Map([
			[1, 4000],
			[2, 5000],
			[3, 100],
			[4, 0],
		]),
		units: [
			unit(
				"title:1",
				"Iron Man",
				[1, 2, 3, 4],
				[
					[1, 10],
					[2, 9],
				],
			),
			unit(
				"title:2",
				"Thor",
				[1, 2, 3],
				[
					[1, 4],
					[2, 6],
				],
			),
			unit(
				"title:3",
				"The Avengers",
				[1, 2],
				[
					[1, 8],
					[3, 2],
				],
			),
			unit(
				"title:4",
				"Ant-Man",
				[1],
				[
					[2, 1],
					[3, 1],
				],
			),
			unit("season:9", "Loki Season 1", [1, 2, 3], []),
		],
		lore: LORE.slice(0, 10),
		custom: [
			{
				id: 1,
				prompt: "Who is the best crew member?",
				choices: ["Everyone", "Nobody", "Thanos"],
				explanation: null,
			},
		],
		recentKeys: new Set(),
	};
}

describe("question generators", () => {
	it("cleans character names", () => {
		expect(cleanCharacter("Groot (voice)")).toBe("Groot");
		expect(cleanCharacter("Himself")).toBeNull();
		expect(cleanCharacter("  Tony   Stark ")).toBe("Tony Stark");
	});

	it("keeps up to three distinct wrong answers", () => {
		const q = finish(
			{
				key: "k",
				prompt: "p",
				image: null,
				right: "A",
				wrong: ["a", "B", "B", "C", "D", "E"],
				explanation: null,
			},
			"lore",
			seeded(1),
		);
		expect(q?.choices.toSorted()).toEqual(["A", "B", "C", "D"]);
		expect(q?.choices[q.answer]).toBe("A");
		expect(
			finish(
				{ key: "k", prompt: "p", image: null, right: "A", wrong: ["a"], explanation: null },
				"lore",
				seeded(1),
			),
		).toBeNull();
	});

	it("only asks well-formed questions with the right answer", () => {
		const data = sampleData();
		for (let seed = 1; seed <= 40; seed++) {
			const questions = buildQuestions(data, ["tmdb", "crew", "lore", "custom"], 15, seeded(seed));
			expect(questions.length).toBeGreaterThan(0);
			expect(new Set(questions.map((q) => q.key)).size).toBe(questions.length);
			for (const q of questions) {
				expect(q.choices.length).toBeGreaterThanOrEqual(2);
				expect(new Set(q.choices.map((c) => c.toLowerCase())).size).toBe(q.choices.length);
				const right = q.choices[q.answer];
				expect(right).toBeDefined();
				const year = /^What year did (.+) come out\?$/.exec(q.prompt);
				if (year) {
					const t = data.titles.find((x) => x.name === year[1]);
					expect(right).toBe(t?.releaseDate?.slice(0, 4));
				}
				const plays = /^Who plays (.+) in (.+)\?$/.exec(q.prompt);
				if (plays) {
					const t = data.titles.find((x) => x.name === plays[2]);
					expect(
						t?.cast?.some((c) => c.name === right && cleanCharacter(c.character) === plays[1]),
					).toBe(true);
					// No wrong answer is also in that title's cast.
					const others = q.choices.filter((c) => c !== right);
					expect(others.some((o) => t?.cast?.some((c) => c.name === o))).toBe(false);
				}
				if (q.prompt === "Who in the crew has watched the most?") {
					expect(right).toBe("M1");
				}
				if (q.prompt === "Who in the crew has spent the most hours watching?") {
					expect(right).toBe("M2");
				}
				if (q.prompt.startsWith("Who in the crew hasn't seen Thor")) {
					expect(right).toBe("M4");
				}
				if (q.prompt === "Which of these came out first?") {
					const dates = q.choices.map(
						(c) => data.titles.find((t) => t.name === c)?.releaseDate ?? "",
					);
					expect(right).toBe(q.choices[dates.indexOf(dates.toSorted()[0] ?? "")]);
				}
				if (q.key.startsWith("lore:")) {
					const lore = LORE.find((l) => `lore:${l.id}` === q.key);
					expect(right).toBe(lore?.a);
				}
			}
		}
	});

	it("hands a dry source's turn to the others", () => {
		const data = { ...sampleData(), custom: [] };
		expect(questionFrom("custom", data, new Set(), seeded(1))).toBeNull();
		const questions = buildQuestions(data, ["custom", "lore"], 5, seeded(4));
		expect(questions).toHaveLength(5);
		expect(questions.every((q) => q.source === "lore")).toBe(true);
	});

	it("prefers lore questions that weren't asked recently", () => {
		const data = { ...sampleData(), lore: LORE.slice(0, 3) };
		data.recentKeys = new Set([`lore:${LORE[0]?.id}`, `lore:${LORE[1]?.id}`]);
		const q = questionFrom("lore", data, new Set(), seeded(9));
		expect(q?.key).toBe(`lore:${LORE[2]?.id}`);
	});
});

// ---------- Games ----------

type Client = { ws: WebSocket; state: QuizState | null; errors: Array<string> };

async function connect(code: string, cookie: string, origin = "https://tracker.example") {
	const res = await app.request(
		`https://tracker.example/api/quiz/games/${code}/ws`,
		{ headers: { Upgrade: "websocket", cookie, origin } },
		env,
	);
	const ws = res.webSocket;
	if (!ws) {
		return { status: res.status, client: null };
	}
	ws.accept();
	const client: Client = { ws, state: null, errors: [] };
	ws.addEventListener("message", (event) => {
		const msg: QuizServerMessage = JSON.parse(String(event.data));
		if (msg.type === "state") {
			client.state = msg.state;
		} else {
			client.errors.push(msg.message);
		}
	});
	return { status: res.status, client };
}

async function until(client: Client, check: (s: QuizState) => boolean): Promise<QuizState> {
	for (let i = 0; i < 300; i++) {
		if (client.state && check(client.state)) {
			return client.state;
		}
		await sleep(10);
	}
	throw new Error(`timed out; last state: ${JSON.stringify(client.state?.phase)}`);
}

const sleep = (ms: number) =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, ms);
	});
const send = (client: Client, msg: unknown) => client.ws.send(JSON.stringify(msg));
const room = (code: string) => exports.QuizRoom.getByName(code);

async function newGame(
	cookie: string,
	body: Partial<{ mode: string; rounds: number; sources: Array<string> }> = {},
) {
	const res = await call("POST", "/api/quiz/games", {
		cookie,
		body: { mode: "teams", rounds: 5, seconds: 10, sources: ["lore"], ...body },
	});
	expect(res.status).toBe(201);
	return res.body.code as string;
}

/** The index of the right answer to a lore question, from the bank. */
function loreAnswer(state: QuizState): number {
	const q = state.question;
	const lore = LORE.find((l) => l.q === q?.prompt);
	return q && lore ? q.choices.indexOf(lore.a) : -1;
}

describe("quiz games", () => {
	it("validates new games and lists open lobbies", async () => {
		const { admin } = await twoMembers();
		expect(
			(
				await call("POST", "/api/quiz/games", {
					cookie: admin,
					body: { mode: "teams", rounds: 7, seconds: 10, sources: ["lore"] },
				})
			).status,
		).toBe(400);
		expect(
			(
				await call("POST", "/api/quiz/games", {
					cookie: admin,
					body: { mode: "ffa", rounds: 5, seconds: 10, sources: [] },
				})
			).status,
		).toBe(400);
		expect(
			(
				await call("POST", "/api/quiz/games", {
					body: { mode: "ffa", rounds: 5, seconds: 10, sources: ["lore"] },
				})
			).status,
		).toBe(401);
		const code = await newGame(admin, { mode: "ffa" });
		const hub = await call("GET", "/api/quiz", { cookie: admin });
		expect(hub.body.lobbies).toEqual([
			expect.objectContaining({ code, status: "lobby", mode: "ffa", players: [] }),
		]);
		expect(hub.body.available.lore).toBe(true);
		expect(hub.body.available.custom).toBe(false);
		expect((await call("GET", `/api/quiz/games/${code}`, { cookie: admin })).body).toMatchObject({
			code,
			status: "lobby",
		});
		expect((await call("GET", "/api/quiz/games/ZZZZZ", { cookie: admin })).status).toBe(404);
	});

	it("refuses other sites and plain requests", async () => {
		const { admin } = await twoMembers();
		const code = await newGame(admin);
		expect((await connect(code, admin, "https://evil.example")).status).toBe(403);
		expect((await call("GET", `/api/quiz/games/${code}/ws`, { cookie: admin })).status).toBe(426);
		expect((await connect("ZZZZZ", admin)).status).toBe(404);
	});

	it("plays a 1v1 game from lobby to results", async () => {
		const { admin, adminId, lucas, lucasId } = await twoMembers();
		const code = await newGame(admin);
		const a = (await connect(code, admin)).client!;
		const l = (await connect(code, lucas)).client!;
		let state = await until(a, (s) => s.players.length === 2);
		expect(state.players.map((p) => [p.userId, p.team])).toEqual([
			[adminId, 0],
			[lucasId, 1],
		]);
		expect(state.startProblem).toBeNull();
		const lobby = await call("GET", "/api/quiz", { cookie: admin });
		expect(lobby.body.lobbies[0].players).toHaveLength(2);

		// Only the host starts; uneven teams can't.
		send(l, { type: "start" });
		await until(l, () => l.errors.length > 0);
		expect(l.errors[0]).toMatch(/Only the host/);
		send(l, { type: "team", team: 0 });
		state = await until(a, (s) => s.startProblem !== null);
		expect(state.startProblem).toMatch(/Each team/);
		send(l, { type: "team", team: 1 });
		await until(a, (s) => s.startProblem === null);

		send(a, { type: "start" });
		state = await until(a, (s) => s.phase === "countdown");
		expect(state.rounds).toBe(5);

		for (let i = 0; i < 5; i++) {
			await runDurableObjectAlarm(room(code));
			state = await until(a, (s) => s.phase === "question" && s.question?.index === i);
			expect(state.reveal).toBeNull();
			const right = loreAnswer(state);
			expect(right).toBeGreaterThanOrEqual(0);
			// Ijaz always right, Lucas always wrong; the reveal comes as soon as both answer.
			send(a, { type: "answer", index: i, choice: right });
			await until(a, (s) => s.myChoice === right && s.question?.answered.length === 1);
			send(a, { type: "answer", index: i, choice: (right + 1) % 4 });
			send(l, { type: "answer", index: i, choice: (right + 1) % state.question!.choices.length });
			state = await until(a, (s) => s.phase === "reveal" && s.question?.index === i);
			expect(state.reveal?.answer).toBe(right);
			// A second answer didn't replace the first.
			expect(state.reveal?.results.find((r) => r.userId === adminId)?.choice).toBe(right);
			expect(state.reveal?.results.find((r) => r.userId === lucasId)?.points).toBe(0);
		}
		await runDurableObjectAlarm(room(code));
		state = await until(l, (s) => s.phase === "finished");
		expect(state.results?.winningTeam).toBe(0);
		expect(state.results?.winners).toEqual([adminId]);
		const me = state.players.find((p) => p.userId === adminId);
		expect(me?.correct).toBe(5);
		expect(me?.score).toBeGreaterThanOrEqual(2500);

		const game = await env.DB.prepare(
			"SELECT status, team_scores, winning_team, question_keys FROM quiz_games WHERE code = ?1",
		)
			.bind(code)
			.first<{
				status: string;
				team_scores: string;
				winning_team: number;
				question_keys: string;
			}>();
		expect(game?.status).toBe("finished");
		expect(game?.winning_team).toBe(0);
		expect(JSON.parse(game?.question_keys ?? "[]")).toHaveLength(5);
		const rows = await env.DB.prepare(
			"SELECT user_id, place, correct FROM quiz_players ORDER BY place",
		).all();
		expect(rows.results).toEqual([
			{ user_id: adminId, place: 1, correct: 5 },
			{ user_id: lucasId, place: 2, correct: 0 },
		]);
		const activity = await env.DB.prepare(
			"SELECT user_id, payload FROM activity WHERE type = 'quiz_finished'",
		).all<{
			user_id: number;
			payload: string;
		}>();
		expect(activity.results).toHaveLength(1);
		expect(activity.results[0]?.user_id).toBe(adminId);
		expect(JSON.parse(activity.results[0]?.payload ?? "{}").quiz.winners).toEqual([adminId]);

		// Badges (Ijaz won with every answer right), the feed and the leaderboard.
		const badges = await env.DB.prepare(
			"SELECT b.key FROM user_badges ub JOIN badges b ON b.id = ub.badge_id WHERE ub.user_id = ?1 ORDER BY b.key",
		)
			.bind(adminId)
			.all<{ key: string }>();
		expect(badges.results.map((b) => b.key)).toEqual(["quiz_perfect", "quiz_win"]);
		const feed = await call("GET", "/api/activity", { cookie: lucas });
		const event = feed.body.events.find((e: { type: string }) => e.type === "quiz_finished");
		expect(event.quiz).toMatchObject({ mode: "teams", winningTeam: 0, winners: [adminId] });
		const boards = await call("GET", "/api/leaderboards?period=month", { cookie: lucas });
		expect(boards.body.quiz[0]).toMatchObject({
			userId: adminId,
			games: 1,
			wins: 1,
			winRate: 100,
			accuracy: 100,
		});
		expect(boards.body.quiz[1]).toMatchObject({
			userId: lucasId,
			games: 1,
			wins: 0,
			winRate: 0,
			accuracy: 0,
		});

		const hub = await call("GET", "/api/quiz", { cookie: lucas });
		expect(hub.body.lobbies).toEqual([]);
		expect(hub.body.recent[0]).toMatchObject({ code, winningTeam: 0 });
		const view = await call("GET", `/api/quiz/games/${code}`, { cookie: lucas });
		expect(view.body.result.players[0]).toMatchObject({ userId: adminId, place: 1 });

		// Rematch: same settings, a new code.
		send(l, { type: "rematch" });
		send(a, { type: "rematch" });
		state = await until(l, (s) => s.rematch !== null);
		expect(state.rematch).not.toBe(code);
		const next = await call("GET", `/api/quiz/games/${state.rematch}`, { cookie: lucas });
		expect(next.body).toMatchObject({
			status: "lobby",
			mode: "teams",
			rounds: 5,
			sources: ["lore"],
		});
		a.ws.close();
		l.ws.close();
	});

	it("drops lobby players who don't come back and abandons empty lobbies", async () => {
		const { admin, adminId, lucas, lucasId } = await twoMembers();
		const code = await newGame(admin, { mode: "ffa" });
		const a = (await connect(code, admin)).client!;
		const l = (await connect(code, lucas)).client!;
		await until(a, (s) => s.players.length === 2);
		// The host leaves: Lucas takes over once the reconnect window passes.
		a.ws.close();
		await until(l, (s) => s.players.some((p) => !p.connected));
		await runDurableObjectAlarm(room(code));
		let state = await until(l, (s) => s.players.length === 1);
		expect(state.hostId).toBe(lucasId);
		const host = await env.DB.prepare("SELECT host_id FROM quiz_games WHERE code = ?1")
			.bind(code)
			.first<{ host_id: number }>();
		expect(host?.host_id).toBe(lucasId);
		expect(adminId).not.toBe(lucasId);

		l.ws.close();
		await sleep(50);
		await runDurableObjectAlarm(room(code));
		const game = await env.DB.prepare("SELECT status FROM quiz_games WHERE code = ?1")
			.bind(code)
			.first<{ status: string }>();
		expect(game?.status).toBe("abandoned");
		expect((await connect(code, admin)).status).toBe(404);
		state = l.state!;
		expect(state.phase).toBe("lobby");
	});

	it("keeps players who drop and reconnect mid-game", async () => {
		const { admin, lucas, lucasId } = await twoMembers();
		await seedCatalog();
		const code = await newGame(admin, { mode: "ffa" });
		const a = (await connect(code, admin)).client!;
		send(a, { type: "start" });
		await until(a, () => a.errors.length > 0);
		expect(a.errors[0]).toMatch(/at least 2/);
		const l = (await connect(code, lucas)).client!;
		await until(a, (s) => s.players.length === 2);
		send(a, { type: "start" });
		await until(a, (s) => s.phase === "countdown");
		l.ws.close();
		await until(a, (s) => s.players.some((p) => !p.connected));
		const again = (await connect(code, lucas)).client!;
		const state = await until(again, (s) => s.players.every((p) => p.connected));
		// Lucas is still a player (joined before the start).
		expect(state.players.map((p) => p.userId)).toContain(lucasId);
		expect(state.spectators).toEqual([]);
		a.ws.close();
		again.ws.close();
	});
});

describe("admin questions", () => {
	it("are admin-only, validated, and asked in games", async () => {
		const { admin, lucas } = await twoMembers();
		const body = {
			prompt: "Who brought the snacks last time?",
			choices: ["Chuck", "Evan", "Tyler"],
			explanation: null,
			active: true,
		};
		expect((await call("POST", "/api/admin/quiz/questions", { cookie: lucas, body })).status).toBe(
			403,
		);
		expect(
			(
				await call("POST", "/api/admin/quiz/questions", {
					cookie: admin,
					body: { ...body, choices: ["A", "a"] },
				})
			).status,
		).toBe(400);
		const created = await call("POST", "/api/admin/quiz/questions", { cookie: admin, body });
		expect(created.status).toBe(201);
		const list = await call("GET", "/api/admin/quiz/questions", { cookie: admin });
		expect(list.body.questions).toEqual([
			expect.objectContaining({ id: created.body.id, choices: body.choices, active: true }),
		]);
		expect((await call("GET", "/api/quiz", { cookie: lucas })).body.available.custom).toBe(true);

		expect(
			(
				await call("PATCH", `/api/admin/quiz/questions/${created.body.id}`, {
					cookie: admin,
					body: { ...body, active: false },
				})
			).status,
		).toBe(200);
		expect((await call("GET", "/api/quiz", { cookie: lucas })).body.available.custom).toBe(false);
		expect(
			(await call("DELETE", `/api/admin/quiz/questions/${created.body.id}`, { cookie: admin }))
				.status,
		).toBe(200);
		expect(
			(await call("DELETE", `/api/admin/quiz/questions/${created.body.id}`, { cookie: admin }))
				.status,
		).toBe(404);
	});
});
