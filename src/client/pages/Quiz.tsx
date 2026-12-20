// Live quiz: the hub (/quiz) and a game (/quiz/:code). Lazy-loaded.
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { Member } from "../../shared/api.ts";
import type {
	QuizClientMessage,
	QuizGameSummary,
	QuizGameView,
	QuizHub,
	QuizMode,
	QuizPlayer,
	QuizServerMessage,
	QuizSource,
	QuizState,
} from "../../shared/quiz.ts";
import {
	QUIZ_ROUNDS,
	QUIZ_SECONDS,
	QUIZ_SOURCES,
	QUIZ_SOURCE_LABEL,
	TEAM_NAMES,
	modeLabel,
} from "../../shared/quiz.ts";
import { api, tmdbImage } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { fromNow } from "../components/items.tsx";
import { Button, Card, ErrorNote, Heading, Pill, Spinner, inputClass } from "../components/ui.tsx";
import { Segmented } from "../components/watch.tsx";
import { useApi } from "../useApi.ts";

const TEAM_STYLE = [
	{ text: "text-hero-light", bg: "bg-hero", ring: "ring-hero/60", soft: "bg-hero/10" },
	{ text: "text-sky-300", bg: "bg-sky-600", ring: "ring-sky-500/60", soft: "bg-sky-500/10" },
] as const;
const teamStyle = (t: number | null) => TEAM_STYLE[t === 1 ? 1 : 0];
const LETTERS = ["A", "B", "C", "D"];
const CODE_PATTERN = /^[A-Z0-9]{5}$/;
const points = (n: number) => n.toLocaleString();

const SOURCE_HINT: Record<QuizSource, string> = {
	tmdb: "Release years, runtimes, posters and cast, from the catalog",
	crew: "Who's seen what, who rated what: questions about you lot",
	lore: "200+ hand-written questions from the films, shows and comics",
	custom: "Questions your admins wrote",
};

function teamSizes(players: Array<{ team: number | null }>): [number, number] {
	return [players.filter((p) => p.team === 0).length, players.filter((p) => p.team === 1).length];
}

// ---------- Hub ----------

export function QuizHubPage() {
	const { data, error, reload } = useApi<QuizHub>("/quiz");
	const navigate = useNavigate();
	const [code, setCode] = useState("");

	// Keep the open games fresh while the page is in view.
	useEffect(() => {
		const timer = setInterval(() => {
			if (document.visibilityState === "visible") {
				reload();
			}
		}, 10_000);
		return () => clearInterval(timer);
	}, [reload]);

	function join(e: FormEvent) {
		e.preventDefault();
		const c = code.trim().toUpperCase();
		if (CODE_PATTERN.test(c)) {
			void navigate(`/quiz/${c}`);
		}
	}

	return (
		<div className="space-y-4">
			<Heading
				sub={
					<>
						Live trivia for the crew: 1v1, 2v2 or everyone for themselves.{" "}
						<Link to="/leaderboards?tab=quiz" className="text-gold underline">
							Quiz leaderboard →
						</Link>
					</>
				}
			>
				Quiz
			</Heading>
			<ErrorNote error={error} />
			{!data && !error && <Spinner />}
			{data && (
				<div className="grid gap-4 md:grid-cols-2">
					<div className="space-y-4">
						<Card>
							<h2 className="mb-3 font-display text-2xl tracking-wide uppercase">Open games</h2>
							{data.lobbies.length === 0 ? (
								<p className="text-sm text-muted">
									No games right now. Start one and share the code.
								</p>
							) : (
								<ul className="space-y-2">
									{data.lobbies.map((l) => (
										<li key={l.code} className="flex items-center gap-3 rounded-xl bg-panel-2 p-3">
											<div className="min-w-0 flex-1">
												<p className="font-semibold">
													<span className="font-mono tracking-widest">{l.code}</span>{" "}
													<span className="text-sm font-normal text-muted">
														{l.mode === "teams" ? "Teams" : "Free-for-all"} · {l.rounds} questions
													</span>
												</p>
												<p className="text-sm">
													<Emojis ids={l.players.map((p) => p.userId)} members={data.members} />
													{l.players.length === 0 && (
														<span className="text-muted">Waiting for players</span>
													)}
												</p>
											</div>
											{l.status === "playing" ? (
												<Link
													to={`/quiz/${l.code}`}
													className="rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-zinc-500"
												>
													Watch<span className="sr-only"> game {l.code}</span>
												</Link>
											) : (
												<Link
													to={`/quiz/${l.code}`}
													className="rounded-lg bg-hero px-3 py-2 text-sm font-semibold text-white hover:bg-hero-dark"
												>
													Join<span className="sr-only"> game {l.code}</span>
												</Link>
											)}
										</li>
									))}
								</ul>
							)}
							<form onSubmit={join} className="mt-3 flex gap-2">
								<label className="flex-1">
									<span className="sr-only">Game code</span>
									<input
										className={`${inputClass} font-mono tracking-widest uppercase`}
										value={code}
										onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 5))}
										placeholder="Have a code?"
										autoCapitalize="characters"
										autoComplete="off"
										spellCheck={false}
									/>
								</label>
								<Button type="submit" variant="ghost" disabled={!CODE_PATTERN.test(code)}>
									Join
								</Button>
							</form>
						</Card>
						<RecentGames games={data.recent} members={data.members} />
					</div>
					<NewGame available={data.available} />
				</div>
			)}
		</div>
	);
}

function Emojis({ ids, members }: { ids: Array<number>; members: Array<Member> }) {
	const list = ids.flatMap((id) => {
		const m = members.find((x) => x.id === id);
		return m ? [m] : [];
	});
	if (list.length === 0) {
		return null;
	}
	return (
		<span>
			<span aria-hidden className="text-lg">
				{list.map((m) => m.emoji).join(" ")}
			</span>
			<span className="sr-only">{list.map((m) => m.displayName).join(", ")}</span>
		</span>
	);
}

function NewGame({ available }: { available: Record<QuizSource, boolean> }) {
	const navigate = useNavigate();
	const [mode, setMode] = useState<QuizMode>("teams");
	const [rounds, setRounds] = useState<number>(10);
	const [seconds, setSeconds] = useState<number>(15);
	const [sources, setSources] = useState<Array<QuizSource>>(() =>
		QUIZ_SOURCES.filter((s) => s !== "custom" && available[s]),
	);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function create(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			const { code } = await api<{ code: string }>("POST", "/quiz/games", {
				mode,
				rounds,
				seconds,
				sources,
			});
			void navigate(`/quiz/${code}`);
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't start a game");
			setBusy(false);
		}
	}

	const toggle = (s: QuizSource) =>
		setSources((list) => (list.includes(s) ? list.filter((x) => x !== s) : [...list, s]));

	return (
		<Card>
			<h2 className="mb-3 font-display text-2xl tracking-wide uppercase">New game</h2>
			<form onSubmit={create} className="space-y-4">
				<div className="space-y-1">
					<p className="text-sm font-medium" id="quiz-mode">
						Mode
					</p>
					<Segmented<QuizMode>
						label="Mode"
						value={mode}
						options={[
							{ value: "teams", label: "Teams (1v1, 2v2…)" },
							{ value: "ffa", label: "Free-for-all" },
						]}
						onChange={setMode}
					/>
				</div>
				<div className="flex flex-wrap gap-4">
					<div className="space-y-1">
						<p className="text-sm font-medium">Questions</p>
						<Segmented<string>
							label="Questions"
							value={String(rounds)}
							options={QUIZ_ROUNDS.map((r) => ({ value: String(r), label: String(r) }))}
							onChange={(v) => setRounds(Number(v))}
						/>
					</div>
					<div className="space-y-1">
						<p className="text-sm font-medium">Time to answer</p>
						<Segmented<string>
							label="Time to answer"
							value={String(seconds)}
							options={QUIZ_SECONDS.map((s) => ({ value: String(s), label: `${s}s` }))}
							onChange={(v) => setSeconds(Number(v))}
						/>
					</div>
				</div>
				<fieldset className="space-y-2">
					<legend className="mb-1 text-sm font-medium">Questions about</legend>
					{QUIZ_SOURCES.map((s) => (
						<label
							key={s}
							className={`flex items-start gap-3 rounded-lg border border-line p-2 ${available[s] ? "cursor-pointer hover:border-zinc-500" : ""}`}
						>
							<input
								type="checkbox"
								className="mt-1 size-4 accent-[var(--color-hero)]"
								checked={sources.includes(s)}
								disabled={!available[s]}
								onChange={() => toggle(s)}
							/>
							<span className="text-sm">
								<span className="block font-semibold">{QUIZ_SOURCE_LABEL[s]}</span>
								<span className="block text-xs text-muted">
									{available[s]
										? SOURCE_HINT[s]
										: s === "custom"
											? "None yet: admins can add some in Admin → Quiz"
											: "Not enough data yet"}
								</span>
							</span>
						</label>
					))}
				</fieldset>
				<ErrorNote error={error} />
				<Button type="submit" disabled={busy || sources.length === 0} className="w-full">
					{busy ? "Creating…" : "Create game"}
				</Button>
				<p className="text-xs text-muted">
					Right answers score 500, plus up to 500 more for speed. Teams must be even to start.
				</p>
			</form>
		</Card>
	);
}

function RecentGames({
	games,
	members,
}: {
	games: Array<QuizGameSummary>;
	members: Array<Member>;
}) {
	const [now] = useState(() => Date.now());
	if (games.length === 0) {
		return null;
	}
	return (
		<Card>
			<h2 className="mb-3 font-display text-2xl tracking-wide uppercase">Recent results</h2>
			<ul className="divide-y divide-line">
				{games.map((g) => (
					<li key={g.id} className="py-2">
						<Link to={`/quiz/${g.code}`} className="block rounded-lg p-1 hover:bg-panel-2">
							<GameLine game={g} members={members} />
							<span className="block text-xs text-muted">
								{modeLabel(g.mode, teamSizes(g.players))} ·{" "}
								<time dateTime={new Date(g.finishedAt).toISOString()}>
									{fromNow(g.finishedAt, now)}
								</time>
							</span>
						</Link>
					</li>
				))}
			</ul>
		</Card>
	);
}

function GameLine({ game, members }: { game: QuizGameSummary; members: Array<Member> }) {
	const team = (t: number) => game.players.filter((p) => p.team === t).map((p) => p.userId);
	if (game.mode === "teams" && game.teamScores) {
		const [red = 0, blue = 0] = game.teamScores;
		const w = game.winningTeam;
		return (
			<span className="flex items-center gap-2 text-sm">
				<Emojis ids={team(0)} members={members} />
				<span className={`font-display text-xl tabular-nums ${w === 0 ? "text-gold" : ""}`}>
					{points(red)}
				</span>
				<span className="text-muted">–</span>
				<span className={`font-display text-xl tabular-nums ${w === 1 ? "text-gold" : ""}`}>
					{points(blue)}
				</span>
				<Emojis ids={team(1)} members={members} />
				{w === null && <Pill>Tie</Pill>}
			</span>
		);
	}
	const sorted = [...game.players].sort((a, b) => b.score - a.score);
	return (
		<span className="flex flex-wrap items-center gap-x-3 text-sm">
			{sorted.map((p) => (
				<span key={p.userId} className={p.place === 1 && p.score > 0 ? "text-gold" : ""}>
					<Emojis ids={[p.userId]} members={members} />{" "}
					<span className="tabular-nums">{points(p.score)}</span>
				</span>
			))}
		</span>
	);
}

// ---------- A game ----------

function isServerMessage(v: unknown): v is QuizServerMessage {
	return (
		typeof v === "object" && v !== null && "type" in v && (v.type === "state" || v.type === "error")
	);
}

type Connection = "connecting" | "open" | "retrying" | "lost";

/** The game's WebSocket: reconnects with backoff, keeps the latest state and the clock offset. */
function useQuizSocket(code: string) {
	const [state, setState] = useState<QuizState | null>(null);
	const [offset, setOffset] = useState(0);
	const [connection, setConnection] = useState<Connection>("connecting");
	const [error, setError] = useState<string | null>(null);
	const socket = useRef<WebSocket | null>(null);
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		let stopped = false;
		let failures = 0;
		let retry: ReturnType<typeof setTimeout> | undefined;
		let last: QuizState | null = null;

		function open() {
			const scheme = window.location.protocol === "https:" ? "wss" : "ws";
			const ws = new WebSocket(`${scheme}://${window.location.host}/api/quiz/games/${code}/ws`);
			socket.current = ws;
			ws.addEventListener("open", () => {
				failures = 0;
				setConnection("open");
			});
			ws.addEventListener("message", (event) => {
				if (typeof event.data !== "string" || event.data === "pong") {
					return;
				}
				let msg: unknown;
				try {
					msg = JSON.parse(event.data);
				} catch {
					return;
				}
				if (!isServerMessage(msg)) {
					return;
				}
				if (msg.type === "state") {
					last = msg.state;
					setState(msg.state);
					setOffset(msg.state.serverNow - Date.now());
				} else {
					setError(msg.message);
				}
			});
			ws.addEventListener("close", () => {
				if (socket.current === ws) {
					socket.current = null;
				}
				if (stopped || last?.phase === "abandoned") {
					return;
				}
				failures += 1;
				if (failures > 6) {
					setConnection("lost");
					return;
				}
				setConnection("retrying");
				retry = setTimeout(open, Math.min(500 * 2 ** failures, 8000));
			});
		}
		open();
		// Keeps phone networks and proxies from dropping a quiet connection.
		const ping = setInterval(() => {
			if (socket.current?.readyState === WebSocket.OPEN) {
				socket.current.send("ping");
			}
		}, 25_000);
		return () => {
			stopped = true;
			clearTimeout(retry);
			clearInterval(ping);
			socket.current?.close();
			socket.current = null;
		};
	}, [code, attempt]);

	const send = useCallback((msg: QuizClientMessage) => {
		setError(null);
		if (socket.current?.readyState === WebSocket.OPEN) {
			socket.current.send(JSON.stringify(msg));
		}
	}, []);
	const reconnect = useCallback(() => setAttempt((a) => a + 1), []);
	return { state, offset, connection, error, send, reconnect };
}

/** Milliseconds left until a server-clock deadline, ticking while there is one. */
function useRemaining(deadline: number | null, offset: number): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (deadline === null) {
			return;
		}
		const timer = setInterval(() => setNow(Date.now()), 100);
		return () => clearInterval(timer);
	}, [deadline]);
	return deadline === null ? 0 : Math.max(0, deadline - (now + offset));
}

export function QuizGamePage() {
	const params = useParams();
	const code = (params.code ?? "").toUpperCase();
	const { data, error } = useApi<QuizGameView>(
		CODE_PATTERN.test(code) ? `/quiz/games/${code}` : null,
	);

	if (!CODE_PATTERN.test(code) || error) {
		return (
			<Missing>
				{CODE_PATTERN.test(code) ? (error ?? "Game not found") : "That isn't a game code."}
			</Missing>
		);
	}
	if (!data) {
		return <Spinner />;
	}
	if (data.status === "abandoned") {
		return <Missing>This game was abandoned before it finished.</Missing>;
	}
	if (data.status === "finished" && data.result) {
		return <FinishedGame view={data} result={data.result} />;
	}
	return <LiveGame key={code} code={code} />;
}

function Missing({ children }: { children: ReactNode }) {
	return (
		<div className="space-y-4">
			<Heading>Quiz</Heading>
			<Card className="space-y-3 text-center">
				<p className="text-4xl" aria-hidden>
					🕳️
				</p>
				<p>{children}</p>
				<Link to="/quiz" className="inline-block text-gold underline">
					Back to the quiz hub
				</Link>
			</Card>
		</div>
	);
}

function FinishedGame({ view, result }: { view: QuizGameView; result: QuizGameSummary }) {
	const { data } = useApi<{ members: Array<Member> }>("/members");
	const members = data?.members ?? [];
	const players: Array<QuizPlayer> = result.players.map((p) => {
		const m = members.find((x) => x.id === p.userId);
		return {
			userId: p.userId,
			name: m?.displayName ?? "Someone",
			emoji: m?.emoji ?? "👤",
			team: p.team,
			score: p.score,
			correct: 0,
			connected: true,
		};
	});
	return (
		<div className="space-y-4">
			<Heading sub={`${modeLabel(view.mode, teamSizes(players))} · ${view.rounds} questions`}>
				Game {view.code}
			</Heading>
			<Results
				mode={view.mode}
				players={players}
				teamScores={result.teamScores}
				winningTeam={result.winningTeam}
				winners={result.players
					.filter((p) =>
						view.mode === "teams"
							? result.winningTeam !== null && p.team === result.winningTeam
							: p.place === 1 && p.score > 0,
					)
					.map((p) => p.userId)}
				rounds={null}
			/>
			<Link to="/quiz" className="inline-block text-gold underline">
				Back to the quiz hub
			</Link>
		</div>
	);
}

function LiveGame({ code }: { code: string }) {
	const { me } = useAuth();
	const navigate = useNavigate();
	const { state, offset, connection, error, send, reconnect } = useQuizSocket(code);
	const remaining = useRemaining(state?.deadline ?? null, offset);

	// The host goes straight to the rematch they made; everyone else gets a button.
	useEffect(() => {
		if (state?.rematch && state.hostId === me?.id) {
			void navigate(`/quiz/${state.rematch}`);
		}
	}, [state?.rematch, state?.hostId, me?.id, navigate]);

	if (connection === "lost" && !state) {
		return (
			<Missing>
				Couldn't connect to game {code}.{" "}
				<button type="button" className="text-gold underline" onClick={reconnect}>
					Try again
				</button>
			</Missing>
		);
	}
	if (!state) {
		return <Spinner label="Joining the game" />;
	}

	const meId = me?.id;
	const mine = state.players.find((p) => p.userId === meId);
	const isHost = state.hostId === meId;

	return (
		<div className="mx-auto max-w-2xl space-y-4">
			<header className="flex flex-wrap items-baseline justify-between gap-2">
				<h1 className="font-display text-3xl tracking-wide uppercase">
					Quiz <span className="font-mono text-2xl tracking-widest text-gold">{state.code}</span>
				</h1>
				<p className="text-sm text-muted">
					{modeLabel(state.mode, state.mode === "teams" ? teamSizes(state.players) : undefined)} ·{" "}
					{state.rounds} questions · {state.seconds}s
				</p>
			</header>
			<Announcer state={state} meId={meId} />
			{connection !== "open" && (
				<p role="status" className="rounded-lg bg-gold/15 px-3 py-2 text-sm text-gold">
					{connection === "lost" ? (
						<>
							Connection lost.{" "}
							<button type="button" className="underline" onClick={reconnect}>
								Reconnect
							</button>
						</>
					) : (
						"Reconnecting…"
					)}
				</p>
			)}
			<ErrorNote error={error} />

			{state.phase === "lobby" && <Lobby state={state} meId={meId} isHost={isHost} send={send} />}
			{state.phase === "countdown" && (
				<Card className="py-10 text-center">
					<p className="text-sm tracking-widest text-muted uppercase">Get ready</p>
					<p className="font-display text-8xl text-gold tabular-nums" aria-hidden>
						{Math.max(1, Math.ceil(remaining / 1000))}
					</p>
				</Card>
			)}
			{(state.phase === "question" || state.phase === "reveal") && state.question && (
				<QuestionView
					state={state}
					meId={meId}
					remaining={remaining}
					send={send}
					playing={!!mine}
				/>
			)}
			{state.phase === "finished" && state.results && (
				<>
					<Results
						mode={state.mode}
						players={state.players}
						teamScores={state.results.teamScores}
						winningTeam={state.results.winningTeam}
						winners={state.results.winners}
						rounds={state.rounds}
					/>
					<div className="flex flex-wrap gap-2">
						{state.rematch ? (
							<Link
								to={`/quiz/${state.rematch}`}
								className="inline-flex min-h-10 items-center rounded-lg bg-hero px-4 text-sm font-semibold text-white hover:bg-hero-dark"
							>
								Join the rematch →
							</Link>
						) : isHost ? (
							<Button onClick={() => send({ type: "rematch" })}>Rematch</Button>
						) : (
							<p className="text-sm text-muted">The host can start a rematch.</p>
						)}
						<Link
							to="/quiz"
							className="inline-flex min-h-10 items-center rounded-lg border border-line px-4 text-sm font-semibold hover:border-zinc-500"
						>
							Quiz hub
						</Link>
					</div>
				</>
			)}
			{state.phase === "abandoned" && <Missing>Everyone left, so this game was abandoned.</Missing>}
			{state.spectators.length > 0 && (
				<p className="text-sm text-muted">
					Watching:{" "}
					{state.spectators.map((s) => (
						<span key={s.userId} title={s.name}>
							<span aria-hidden>{s.emoji}</span>
							<span className="sr-only">{s.name}</span>{" "}
						</span>
					))}
				</p>
			)}
		</div>
	);
}

/** Screen-reader announcements for each new phase and question. */
function Announcer({ state, meId }: { state: QuizState; meId: number | undefined }) {
	let text = "";
	if (state.phase === "countdown") {
		text = "The game is starting.";
	} else if (state.phase === "question" && state.question) {
		text = `Question ${state.question.index + 1} of ${state.question.total}.`;
	} else if (state.phase === "reveal" && state.reveal && state.question) {
		const right = state.question.choices[state.reveal.answer] ?? "";
		const mine = state.reveal.results.find((r) => r.userId === meId);
		text = mine
			? mine.points > 0
				? `Correct! Plus ${mine.points} points.`
				: `The answer was ${right}.`
			: `The answer was ${right}.`;
	} else if (state.phase === "finished") {
		text = "Game over.";
	}
	return (
		<p className="sr-only" aria-live="polite">
			{text}
		</p>
	);
}

function PlayerChip({ p, host, me }: { p: QuizPlayer; host: boolean; me: boolean }) {
	return (
		<li
			className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${me ? "bg-panel-2 ring-1 ring-gold/40" : "bg-panel-2"}`}
		>
			<span className={`text-2xl ${p.connected ? "" : "opacity-40 grayscale"}`} aria-hidden>
				{p.emoji}
			</span>
			<span className="min-w-0 flex-1 truncate text-sm font-semibold">
				{p.name}
				{me && <span className="font-normal text-muted"> (you)</span>}
			</span>
			{host && <Pill tone="gold">Host</Pill>}
			{!p.connected && <span className="text-xs text-muted">reconnecting…</span>}
		</li>
	);
}

function Lobby({
	state,
	meId,
	isHost,
	send,
}: {
	state: QuizState;
	meId: number | undefined;
	isHost: boolean;
	send: (m: QuizClientMessage) => void;
}) {
	const [copied, setCopied] = useState(false);
	const mine = state.players.find((p) => p.userId === meId);
	const host = state.players.find((p) => p.userId === state.hostId);

	async function share() {
		const url = `${window.location.origin}/quiz/${state.code}`;
		try {
			if (navigator.share) {
				await navigator.share({
					title: "Join my Marvel quiz",
					text: `Game code ${state.code}`,
					url,
				});
				return;
			}
			await navigator.clipboard.writeText(url);
			setCopied(true);
		} catch {
			// Share sheet dismissed.
		}
	}

	return (
		<div className="space-y-4">
			<Card className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<p className="text-xs tracking-widest text-muted uppercase">Game code</p>
					<p className="font-mono text-4xl font-bold tracking-[0.3em] text-gold">{state.code}</p>
				</div>
				<Button variant="ghost" onClick={share}>
					{copied ? "Link copied" : "Invite the crew"}
				</Button>
			</Card>

			{state.mode === "teams" ? (
				<div className="grid grid-cols-2 gap-3">
					{[0, 1].map((t) => {
						const members = state.players.filter((p) => p.team === t);
						const style = teamStyle(t);
						return (
							<section key={t} className={`rounded-2xl border border-line p-3 ${style.soft}`}>
								<h2 className={`mb-2 font-display text-2xl tracking-wide uppercase ${style.text}`}>
									{TEAM_NAMES[t]} <span className="text-base text-muted">({members.length})</span>
								</h2>
								<ul className="space-y-1.5">
									{members.map((p) => (
										<PlayerChip
											key={p.userId}
											p={p}
											host={p.userId === state.hostId}
											me={p.userId === meId}
										/>
									))}
								</ul>
								{mine && mine.team !== t && (
									<Button
										variant="ghost"
										className="mt-2 w-full"
										onClick={() => send({ type: "team", team: t })}
									>
										Join {TEAM_NAMES[t]}
									</Button>
								)}
							</section>
						);
					})}
				</div>
			) : (
				<Card>
					<h2 className="mb-2 font-display text-2xl tracking-wide uppercase">
						Players <span className="text-base text-muted">({state.players.length})</span>
					</h2>
					<ul className="grid gap-1.5 sm:grid-cols-2">
						{state.players.map((p) => (
							<PlayerChip
								key={p.userId}
								p={p}
								host={p.userId === state.hostId}
								me={p.userId === meId}
							/>
						))}
					</ul>
				</Card>
			)}

			{!mine && <p className="text-sm text-muted">This game is full, so you're watching.</p>}

			{isHost ? (
				<div className="space-y-2">
					<div className="flex flex-wrap gap-2">
						<Button
							className="flex-1"
							disabled={state.startProblem !== null}
							onClick={() => send({ type: "start" })}
						>
							Start the game
						</Button>
						{state.mode === "teams" && state.players.length > 1 && (
							<Button variant="ghost" onClick={() => send({ type: "shuffle" })}>
								Shuffle teams
							</Button>
						)}
					</div>
					{state.startProblem && <p className="text-sm text-muted">{state.startProblem}.</p>}
				</div>
			) : (
				<p className="text-sm text-muted">Waiting for {host ? host.name : "the host"} to start…</p>
			)}
			<p className="text-xs text-muted">
				Questions: {state.sources.map((s) => QUIZ_SOURCE_LABEL[s]).join(" · ")}
			</p>
		</div>
	);
}

function QuestionView({
	state,
	meId,
	remaining,
	send,
	playing,
}: {
	state: QuizState;
	meId: number | undefined;
	remaining: number;
	send: (m: QuizClientMessage) => void;
	playing: boolean;
}) {
	const q = state.question;
	if (!q) {
		return null;
	}
	const reveal = state.reveal;
	const asking = state.phase === "question";
	const answered = state.myChoice !== null;
	const total = state.seconds * 1000;
	const left = asking ? remaining : 0;
	const mineResult = reveal?.results.find((r) => r.userId === meId);
	const pickedBy = (i: number) =>
		reveal ? reveal.results.filter((r) => r.choice === i).map((r) => r.userId) : [];
	const playerById = new Map(state.players.map((p) => [p.userId, p]));

	return (
		<div className="space-y-4">
			<div className="flex items-center justify-between text-sm text-muted">
				<span>
					Question {q.index + 1} of {q.total}
				</span>
				<Pill>{QUIZ_SOURCE_LABEL[q.source]}</Pill>
			</div>
			<div className="h-2 overflow-hidden rounded-full bg-panel-2" aria-hidden>
				<div
					className={`h-full rounded-full ${left < 3000 ? "bg-hero" : "bg-gold"}`}
					style={{ width: `${(left / total) * 100}%` }}
				/>
			</div>
			<Card className="space-y-4">
				{q.image && (
					<div className="mx-auto aspect-[2/3] w-40 overflow-hidden rounded-lg bg-panel-2">
						<img
							src={tmdbImage(q.image, "w342") ?? ""}
							alt={reveal ? "The poster" : "A close-up of a poster"}
							className={`size-full object-cover transition-transform duration-700 ${reveal ? "scale-100" : "scale-[2.2]"}`}
						/>
					</div>
				)}
				<h2 className="text-xl leading-snug font-semibold">{q.prompt}</h2>
				<div className="grid gap-2" role="group" aria-label="Answers">
					{q.choices.map((choice, i) => {
						const mine = state.myChoice === i;
						const right = reveal?.answer === i;
						const tone = reveal
							? right
								? "border-emerald-400 bg-emerald-500/15"
								: mine
									? "border-hero-light bg-hero/15"
									: "border-line opacity-70"
							: mine
								? "border-gold bg-gold/10"
								: "border-line hover:border-zinc-500";
						return (
							<button
								key={choice}
								type="button"
								disabled={!asking || answered || !playing}
								aria-pressed={mine}
								onClick={() => send({ type: "answer", index: q.index, choice: i })}
								className={`flex min-h-12 items-center gap-3 rounded-xl border-2 px-3 py-2 text-left transition-colors disabled:cursor-default ${tone}`}
							>
								<span className="grid size-7 shrink-0 place-items-center rounded-md bg-panel-2 text-sm font-bold">
									{LETTERS[i]}
								</span>
								<span className="flex-1 font-medium">{choice}</span>
								{reveal && right && (
									<span className="text-emerald-300">
										✓<span className="sr-only"> right answer</span>
									</span>
								)}
								{reveal && (
									<span
										aria-label={`Picked by ${
											pickedBy(i)
												.map((id) => playerById.get(id)?.name ?? "")
												.join(", ") || "nobody"
										}`}
									>
										<span aria-hidden>
											{pickedBy(i)
												.map((id) => playerById.get(id)?.emoji ?? "")
												.join("")}
										</span>
									</span>
								)}
							</button>
						);
					})}
				</div>
				{asking && (
					<p className="text-sm text-muted">
						{!playing
							? "You're watching this one."
							: answered
								? "Locked in. Waiting for the others…"
								: `${Math.ceil(left / 1000)}s left`}
						<span className="ml-2">
							<span className="sr-only">
								{q.answered.length} of {state.players.length} answered
							</span>
							<span aria-hidden>
								{q.answered.map((id) => playerById.get(id)?.emoji ?? "").join("")}
							</span>
						</span>
					</p>
				)}
				{reveal && (
					<div className="space-y-1">
						{mineResult && (
							<p
								className={`font-display text-3xl ${mineResult.points > 0 ? "text-emerald-300" : "text-hero-light"}`}
							>
								{mineResult.points > 0
									? `+${points(mineResult.points)}`
									: mineResult.choice === null
										? "Too slow!"
										: "Not quite"}
							</p>
						)}
						{reveal.explanation && <p className="text-sm text-muted">{reveal.explanation}</p>}
					</div>
				)}
			</Card>
			<Scoreboard state={state} meId={meId} />
		</div>
	);
}

function Scoreboard({ state, meId }: { state: QuizState; meId: number | undefined }) {
	if (state.mode === "teams") {
		const totals = [0, 1].map((t) =>
			state.players.filter((p) => p.team === t).reduce((n, p) => n + p.score, 0),
		);
		return (
			<div className="grid grid-cols-2 gap-3">
				{[0, 1].map((t) => (
					<div key={t} className={`rounded-xl p-3 ${teamStyle(t).soft}`}>
						<p className={`text-xs font-semibold tracking-widest uppercase ${teamStyle(t).text}`}>
							{TEAM_NAMES[t]}{" "}
							<span aria-hidden>
								{state.players
									.filter((p) => p.team === t)
									.map((p) => p.emoji)
									.join("")}
							</span>
						</p>
						<p className="font-display text-3xl tabular-nums">{points(totals[t] ?? 0)}</p>
					</div>
				))}
			</div>
		);
	}
	const sorted = [...state.players].sort((a, b) => b.score - a.score);
	return (
		<ol className="space-y-1">
			{sorted.map((p, i) => (
				<li
					key={p.userId}
					className={`flex items-center gap-2 rounded-lg px-2 py-1 text-sm ${p.userId === meId ? "bg-panel-2" : ""}`}
				>
					<span className="w-5 text-muted tabular-nums">{i + 1}</span>
					<span aria-hidden>{p.emoji}</span>
					<span className="flex-1 truncate">{p.name}</span>
					<span className="font-display text-xl tabular-nums">{points(p.score)}</span>
				</li>
			))}
		</ol>
	);
}

function Results({
	mode,
	players,
	teamScores,
	winningTeam,
	winners,
	rounds,
}: {
	mode: QuizMode;
	players: Array<QuizPlayer>;
	teamScores: Array<number> | null;
	winningTeam: number | null;
	winners: Array<number>;
	// Shown as "correct of N" during a live game (not known for old games).
	rounds: number | null;
}) {
	const sorted = [...players].sort((a, b) => b.score - a.score);
	const winnerNames = sorted.filter((p) => winners.includes(p.userId));
	const banner =
		mode === "teams"
			? winningTeam === null
				? "It's a tie!"
				: `${TEAM_NAMES[winningTeam]} team wins!`
			: winnerNames.length > 0
				? `${winnerNames.map((p) => `${p.emoji} ${p.name}`).join(" & ")} ${winnerNames.length > 1 ? "win" : "wins"}!`
				: "Nobody scored!";
	return (
		<Card className="space-y-4">
			<p
				className={`text-center font-display text-4xl tracking-wide uppercase ${mode === "teams" && winningTeam !== null ? teamStyle(winningTeam).text : "text-gold"}`}
			>
				{banner}
			</p>
			{mode === "teams" && teamScores && (
				<p className="text-center font-display text-3xl tabular-nums">
					<span className={teamStyle(0).text}>{points(teamScores[0] ?? 0)}</span>
					<span className="mx-3 text-muted">–</span>
					<span className={teamStyle(1).text}>{points(teamScores[1] ?? 0)}</span>
				</p>
			)}
			<table className="w-full text-sm">
				<caption className="sr-only">Final scores</caption>
				<thead>
					<tr className="text-left text-xs text-muted uppercase">
						<th scope="col" className="py-1 font-medium">
							Player
						</th>
						{rounds !== null && (
							<th scope="col" className="py-1 text-right font-medium">
								Right
							</th>
						)}
						<th scope="col" className="py-1 text-right font-medium">
							Score
						</th>
					</tr>
				</thead>
				<tbody>
					{sorted.map((p) => (
						<tr key={p.userId} className="border-t border-line">
							<td className="py-2">
								<span aria-hidden className="mr-2">
									{p.emoji}
								</span>
								<span className={mode === "teams" ? teamStyle(p.team).text : ""}>{p.name}</span>
								{winners.includes(p.userId) && (
									<span role="img" aria-label="Winner" className="ml-1">
										🏆
									</span>
								)}
							</td>
							{rounds !== null && (
								<td className="py-2 text-right tabular-nums">
									{p.correct}/{rounds}
								</td>
							)}
							<td className="py-2 text-right font-display text-xl tabular-nums">
								{points(p.score)}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</Card>
	);
}
