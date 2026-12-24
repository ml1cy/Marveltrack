import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { QuizGameView, QuizHub, QuizQuestionAdmin } from "../../shared/quiz.ts";
import { newQuizSchema, quizQuestionSchema } from "../../shared/schemas.ts";
import { requireUser } from "../auth/session.ts";
import type { AppEnv } from "../env.ts";
import { parseBody, parseId } from "../lib/http.ts";
import { activeGroup } from "../groups/scope.ts";
import { notifyQuizLobby } from "../push/events.ts";
import { MEMBER_HEADER } from "../quiz/room.ts";
import {
	createGame,
	createQuestion,
	deleteQuestion,
	listQuestions,
	loadGame,
	loadGameView,
	loadHub,
	quizRoom,
	updateQuestion,
} from "../quiz/service.ts";

const CODE = /^[A-Z0-9]{5}$/;

function gameCode(raw: string | undefined): string {
	const code = (raw ?? "").toUpperCase();
	if (!CODE.test(code)) {
		throw new HTTPException(404, { message: "Game not found" });
	}
	return code;
}

// Mounted at the API root (see catalog.ts): requireUser goes on each route.
export const quizRoutes = new Hono<AppEnv>()
	.get("/quiz", requireUser, async (c) =>
		c.json<QuizHub>(await loadHub(c.env.DB, activeGroup(c).id)),
	)

	.post("/quiz/games", requireUser, async (c) => {
		const body = await parseBody(c, newQuizSchema);
		const user = c.var.user;
		if (!user) {
			throw new HTTPException(401, { message: "Sign in required" });
		}
		const group = activeGroup(c);
		const game = await createGame(c.env.DB, user.id, group.id, body);
		await notifyQuizLobby(c.env.DB, game.code, user, group);
		return c.json({ code: game.code }, 201);
	})

	.get("/quiz/games/:code", requireUser, async (c) => {
		const view = await loadGameView(c.env.DB, gameCode(c.req.param("code")));
		// Games belong to a group: anyone outside it gets 404.
		if (!view || !c.var.groups.some((g) => g.id === view.groupId)) {
			throw new HTTPException(404, { message: "Game not found" });
		}
		return c.json<QuizGameView>(view);
	})

	// The live connection. The room trusts the member header because only this Worker can reach it.
	.get("/quiz/games/:code/ws", requireUser, async (c) => {
		const user = c.var.user;
		if (!user) {
			throw new HTTPException(401, { message: "Sign in required" });
		}
		if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
			throw new HTTPException(426, { message: "Expected a WebSocket" });
		}
		// Browsers always send Origin on WebSocket handshakes; refuse other sites' pages.
		const origin = c.req.header("Origin");
		if (origin && origin !== new URL(c.req.url).origin) {
			throw new HTTPException(403, { message: "Cross-site connection refused" });
		}
		const code = gameCode(c.req.param("code"));
		const game = await loadGame(c.env.DB, code);
		if (!game || game.status === "abandoned" || !c.var.groups.some((g) => g.id === game.groupId)) {
			throw new HTTPException(404, { message: "Game not found" });
		}
		// Encoded: header values must be ASCII, and names and emoji aren't.
		const member = encodeURIComponent(
			JSON.stringify({ userId: user.id, name: user.displayName, emoji: user.emoji }),
		);
		return quizRoom(code).fetch("https://quiz-room/ws", {
			headers: { Upgrade: "websocket", [MEMBER_HEADER]: member },
		});
	});

// Mounted under /api/admin/quiz (admin-only).
export const quizAdminRoutes = new Hono<AppEnv>()
	.get("/questions", async (c) =>
		c.json<{ questions: Array<QuizQuestionAdmin> }>({ questions: await listQuestions(c.env.DB) }),
	)

	.post("/questions", async (c) => {
		const body = await parseBody(c, quizQuestionSchema);
		const user = c.var.user;
		if (!user) {
			throw new HTTPException(401, { message: "Sign in required" });
		}
		const id = await createQuestion(c.env.DB, user.id, body);
		return c.json({ id }, 201);
	})

	.patch("/questions/:id", async (c) => {
		const body = await parseBody(c, quizQuestionSchema);
		if (!(await updateQuestion(c.env.DB, parseId(c.req.param("id")), body))) {
			throw new HTTPException(404, { message: "Question not found" });
		}
		return c.json({ ok: true });
	})

	.delete("/questions/:id", async (c) => {
		if (!(await deleteQuestion(c.env.DB, parseId(c.req.param("id"))))) {
			throw new HTTPException(404, { message: "Question not found" });
		}
		return c.json({ ok: true });
	});
