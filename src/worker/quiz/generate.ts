// Quiz question generators: pure functions over a snapshot of the catalog and the crew's data,
// unit-tested in test/quiz.test.ts. Each returns null when the data can't make a fair question.
import type { QuizSource } from "../../shared/quiz.ts";
import type { LoreQuestion } from "./lore.ts";
import type { Random } from "./rules.ts";
import { pick, shuffle, sourcePlan } from "./rules.ts";

export type CastMember = { name: string; character: string };

export type QuizTitle = {
	id: number;
	name: string;
	kind: "movie" | "show" | "one_shot" | "special";
	releaseDate: string | null;
	runtimeMin: number | null;
	posterPath: string | null;
	cast: Array<CastMember> | null;
};

export type QuizSeason = { titleId: number; number: number; episodeCount: number | null };

export type CrewMember = { id: number; label: string };

/** A watchable unit (movie or show season) with who has seen it and their ratings (1–10). */
export type CrewUnit = {
	key: string;
	label: string;
	seenBy: Set<number>;
	ratings: Map<number, number>;
};

export type QuizData = {
	// Released titles only.
	titles: Array<QuizTitle>;
	seasons: Array<QuizSeason>;
	members: Array<CrewMember>;
	// Units watched and minutes watched, per member.
	watchedCount: Map<number, number>;
	minutes: Map<number, number>;
	units: Array<CrewUnit>;
	lore: ReadonlyArray<LoreQuestion>;
	custom: Array<{ id: number; prompt: string; choices: Array<string>; explanation: string | null }>;
	// Lore/admin keys asked in recent games: used only when nothing fresher is left.
	recentKeys: Set<string>;
};

export type Question = {
	key: string;
	source: QuizSource;
	prompt: string;
	image: string | null;
	choices: Array<string>;
	answer: number;
	explanation: string | null;
};

type Draft = Omit<Question, "choices" | "answer" | "source"> & {
	right: string;
	wrong: Array<string>;
	// Keep choices in this order (numbers, years) instead of shuffling.
	sorted?: boolean;
};

const norm = (s: string) => s.trim().toLowerCase();

/** Right answer plus up to 3 distinct wrong ones, shuffled (or sorted for numbers). */
export function finish(d: Draft, source: QuizSource, random: Random): Question | null {
	const seen = new Set([norm(d.right)]);
	const wrong: Array<string> = [];
	for (const w of d.wrong) {
		if (wrong.length < 3 && w.trim() && !seen.has(norm(w))) {
			seen.add(norm(w));
			wrong.push(w);
		}
	}
	if (wrong.length === 0) {
		return null;
	}
	const all = [d.right, ...wrong];
	const choices = d.sorted
		? all.toSorted((a, b) => Number.parseFloat(a) - Number.parseFloat(b))
		: shuffle(all, random);
	return {
		key: d.key,
		source,
		prompt: d.prompt,
		image: d.image,
		choices,
		answer: choices.indexOf(d.right),
		explanation: d.explanation,
	};
}

const year = (t: QuizTitle) => Number(t.releaseDate?.slice(0, 4));
type Dated = QuizTitle & { releaseDate: string };
type Timed = QuizTitle & { runtimeMin: number };
const dated = (data: QuizData) => data.titles.filter((t): t is Dated => t.releaseDate !== null);
const fmtRuntime = (m: number) => `${Math.floor(m / 60)}h ${m % 60}m`;
const starsOf = (u: CrewUnit) => (average(u) / 2).toFixed(1);
const isFilm = (t: QuizTitle) => t.kind !== "show";
const premiered = (t: QuizTitle) => (t.kind === "show" ? "premiere" : "come out");

/** n items from a list, at random, none failing `ok` against the ones already taken. */
function spread<T>(
	list: ReadonlyArray<T>,
	n: number,
	ok: (candidate: T, taken: Array<T>) => boolean,
	random: Random,
): Array<T> | null {
	const taken: Array<T> = [];
	for (const item of shuffle(list, random)) {
		if (ok(item, taken)) {
			taken.push(item);
			if (taken.length === n) {
				return taken;
			}
		}
	}
	return null;
}

function nearbyNumbers(value: number, min: number, random: Random): Array<string> {
	const offsets = shuffle([-4, -3, -2, -1, 1, 2, 3, 4], random);
	return offsets
		.map((o) => value + o)
		.filter((v) => v >= min)
		.slice(0, 3)
		.map(String);
}

// ---------- Movies & shows (TMDB data) ----------

const STOP_CHARACTERS = /^(himself|herself|self|themselves|narrator|additional voices?)$/i;

export function cleanCharacter(character: string): string | null {
	const c = character
		.replaceAll(/\s*\((voice|uncredited|archive footage|credit only)\)/gi, "")
		.replaceAll(/\s+/g, " ")
		.trim();
	return c && c.length <= 60 && !STOP_CHARACTERS.test(c) ? c : null;
}

type Generator = (data: QuizData, random: Random) => Draft | null;

const tmdbYear: Generator = (data, random) => {
	const t = pick(dated(data), random);
	if (!t) {
		return null;
	}
	const y = year(t);
	return {
		key: `tmdb:year:${t.id}`,
		prompt: `What year did ${t.name} ${premiered(t)}?`,
		image: null,
		right: String(y),
		wrong: nearbyNumbers(y, 1940, random),
		sorted: true,
		explanation: null,
	};
};

const MONTH_MS = 30 * 86_400_000;
const tmdbFirst: Generator = (data, random) => {
	const four = spread(
		dated(data),
		4,
		(c, taken) =>
			taken.every(
				(t) => Math.abs(Date.parse(t.releaseDate) - Date.parse(c.releaseDate)) > MONTH_MS,
			),
		random,
	);
	if (!four) {
		return null;
	}
	const latest = random() < 0.4;
	const order = four.toSorted((a, b) => a.releaseDate.localeCompare(b.releaseDate));
	const right = latest ? order.at(-1) : order[0];
	if (!right) {
		return null;
	}
	return {
		key: `tmdb:${latest ? "last" : "first"}:${four
			.map((t) => t.id)
			.toSorted((a, b) => a - b)
			.join("-")}`,
		prompt: latest ? "Which of these came out most recently?" : "Which of these came out first?",
		image: null,
		right: right.name,
		wrong: four.filter((t) => t !== right).map((t) => t.name),
		explanation: order.map((t) => `${t.name} (${year(t)})`).join(" → "),
	};
};

const tmdbRuntime: Generator = (data, random) => {
	const movies = data.titles.filter((t): t is Timed => t.kind === "movie" && Boolean(t.runtimeMin));
	const four = spread(
		movies,
		4,
		(c, taken) => taken.every((t) => Math.abs(t.runtimeMin - c.runtimeMin) >= 6),
		random,
	);
	if (!four) {
		return null;
	}
	const shortest = random() < 0.3;
	const order = four.toSorted((a, b) => a.runtimeMin - b.runtimeMin);
	const right = shortest ? order[0] : order.at(-1);
	if (!right) {
		return null;
	}
	return {
		key: `tmdb:${shortest ? "short" : "long"}:${four
			.map((t) => t.id)
			.toSorted((a, b) => a - b)
			.join("-")}`,
		prompt: shortest
			? "Which of these movies is the shortest?"
			: "Which of these movies is the longest?",
		image: null,
		right: right.name,
		wrong: four.filter((t) => t !== right).map((t) => t.name),
		explanation: order.map((t) => `${t.name}: ${fmtRuntime(t.runtimeMin)}`).join(" · "),
	};
};

const tmdbPoster: Generator = (data, random) => {
	const t = pick(
		data.titles.filter((x) => x.posterPath),
		random,
	);
	if (!t) {
		return null;
	}
	// Distractors of the same kind (movie vs show) where possible, so it isn't a giveaway.
	const sameKind = data.titles.filter((x) => x !== t && isFilm(x) === isFilm(t));
	const pool = sameKind.length >= 3 ? sameKind : data.titles.filter((x) => x !== t);
	return {
		key: `tmdb:poster:${t.id}`,
		prompt: "Which title is this poster from?",
		image: t.posterPath,
		right: t.name,
		wrong: shuffle(pool, random).map((x) => x.name),
		explanation: null,
	};
};

const tmdbEpisodes: Generator = (data, random) => {
	const shows = new Map(data.titles.filter((t) => t.kind === "show").map((t) => [t.id, t]));
	const s = pick(
		data.seasons.filter((x) => shows.has(x.titleId) && (x.episodeCount ?? 0) >= 2),
		random,
	);
	const show = s && shows.get(s.titleId);
	const count = s?.episodeCount ?? 0;
	if (!s || !show || count < 2) {
		return null;
	}
	return {
		key: `tmdb:episodes:${s.titleId}:${s.number}`,
		prompt: `How many episodes are in ${show.name} Season ${s.number}?`,
		image: null,
		right: String(count),
		wrong: nearbyNumbers(count, 1, random),
		sorted: true,
		explanation: null,
	};
};

type Credit = { title: QuizTitle; actor: string; character: string };

function credits(data: QuizData): Array<Credit> {
	return data.titles.flatMap((title) =>
		(title.cast ?? []).flatMap((c) => {
			const character = cleanCharacter(c.character);
			return character && c.name.trim() ? [{ title, actor: c.name.trim(), character }] : [];
		}),
	);
}

const castNames = (t: QuizTitle) => new Set((t.cast ?? []).map((c) => norm(c.name)));

const tmdbWhoPlays: Generator = (data, random) => {
	const all = credits(data);
	const c = pick(all, random);
	if (!c) {
		return null;
	}
	const inTitle = castNames(c.title);
	const others = [...new Set(all.map((x) => x.actor))].filter((a) => !inTitle.has(norm(a)));
	return {
		key: `tmdb:plays:${c.title.id}:${norm(c.actor)}`,
		prompt: `Who plays ${c.character} in ${c.title.name}?`,
		image: null,
		right: c.actor,
		wrong: shuffle(others, random),
		explanation: null,
	};
};

const tmdbWhichCharacter: Generator = (data, random) => {
	const all = credits(data);
	const c = pick(all, random);
	if (!c) {
		return null;
	}
	const here = new Set(
		(c.title.cast ?? []).flatMap((x) => {
			const ch = cleanCharacter(x.character);
			return ch ? [norm(ch)] : [];
		}),
	);
	const others = [...new Set(all.map((x) => x.character))].filter((ch) => !here.has(norm(ch)));
	return {
		key: `tmdb:role:${c.title.id}:${norm(c.actor)}`,
		prompt: `Who does ${c.actor} play in ${c.title.name}?`,
		image: null,
		right: c.character,
		wrong: shuffle(others, random),
		explanation: null,
	};
};

const tmdbStarsIn: Generator = (data, random) => {
	const all = credits(data);
	const c = pick(all, random);
	if (!c) {
		return null;
	}
	const actor = norm(c.actor);
	// Only titles whose cast we know, so a "wrong" title can't secretly star them too.
	const without = data.titles.filter(
		(t) => t.cast && t.cast.length > 0 && !castNames(t).has(actor),
	);
	return {
		key: `tmdb:stars:${actor}`,
		prompt: `Which of these stars ${c.actor}?`,
		image: null,
		right: c.title.name,
		wrong: shuffle(without, random).map((t) => t.name),
		explanation: `${c.actor} plays ${c.character} in ${c.title.name}.`,
	};
};

// ---------- The crew ----------

/** The member with the strictly highest value, if there is one. */
function uniqueTop(values: Map<number, number>): number | null {
	const sorted = [...values.entries()].filter(([, v]) => v > 0).toSorted((a, b) => b[1] - a[1]);
	const [first, second] = sorted;
	return first && (!second || second[1] < first[1]) ? first[0] : null;
}

const memberLabel = (data: QuizData, id: number) =>
	data.members.find((m) => m.id === id)?.label ?? "?";

function memberChoices(data: QuizData, right: number, random: Random, from?: Array<number>) {
	const pool = (from ?? data.members.map((m) => m.id)).filter((id) => id !== right);
	return shuffle(pool, random).map((id) => memberLabel(data, id));
}

const crewMostWatched: Generator = (data, random) => {
	const top = uniqueTop(data.watchedCount);
	if (top === null || data.members.length < 2) {
		return null;
	}
	return {
		key: "crew:most-watched",
		prompt: "Who in the crew has watched the most?",
		image: null,
		right: memberLabel(data, top),
		wrong: memberChoices(data, top, random),
		explanation: `${memberLabel(data, top)} has watched ${data.watchedCount.get(top)}.`,
	};
};

const crewMostHours: Generator = (data, random) => {
	const top = uniqueTop(data.minutes);
	if (top === null || data.members.length < 2) {
		return null;
	}
	return {
		key: "crew:most-hours",
		prompt: "Who in the crew has spent the most hours watching?",
		image: null,
		right: memberLabel(data, top),
		wrong: memberChoices(data, top, random),
		explanation: `${memberLabel(data, top)}: ${Math.round((data.minutes.get(top) ?? 0) / 60)} hours.`,
	};
};

const crewHowMany: Generator = (data, random) => {
	const n = data.members.length;
	const unit = pick(
		data.units.filter((u) => u.seenBy.size > 0),
		random,
	);
	if (!unit || n < 3) {
		return null;
	}
	const k = unit.seenBy.size;
	const others = shuffle(
		Array.from({ length: n + 1 }, (_, i) => i).filter((i) => i !== k),
		random,
	);
	return {
		key: `crew:count:${unit.key}`,
		prompt: `How many of the crew have seen ${unit.label}?`,
		image: null,
		right: String(k),
		wrong: others.map(String),
		sorted: true,
		explanation: null,
	};
};

const crewNotSeen: Generator = (data, random) => {
	const n = data.members.length;
	const unit = pick(
		data.units.filter((u) => u.seenBy.size === n - 1),
		random,
	);
	const missing = unit && data.members.find((m) => !unit.seenBy.has(m.id));
	if (!unit || !missing || n < 3) {
		return null;
	}
	return {
		key: `crew:unseen:${unit.key}`,
		prompt: `Who in the crew hasn't seen ${unit.label}?`,
		image: null,
		right: missing.label,
		wrong: memberChoices(data, missing.id, random, [...unit.seenBy]),
		explanation: null,
	};
};

const average = (u: CrewUnit) =>
	[...u.ratings.values()].reduce((a, b) => a + b, 0) / u.ratings.size;

const crewTopRated: Generator = (data, random) => {
	const four = spread(
		data.units.filter((u) => u.ratings.size >= 2),
		4,
		// At least a half star apart, so the answer is clear.
		(c, taken) => taken.every((t) => Math.abs(average(t) - average(c)) >= 1),
		random,
	);
	const [best, ...rest] = four?.toSorted((a, b) => average(b) - average(a)) ?? [];
	if (!four || !best) {
		return null;
	}
	const order = [best, ...rest];
	return {
		key: `crew:rated:${four
			.map((u) => u.key)
			.toSorted()
			.join("-")}`,
		prompt: "Which of these does the crew rate highest?",
		image: null,
		right: best.label,
		wrong: rest.map((u) => u.label),
		explanation: order.map((u) => `${u.label} ★${starsOf(u)}`).join(" · "),
	};
};

const crewTopRater: Generator = (data, random) => {
	const unit = pick(
		data.units.filter((u) => u.ratings.size >= 2 && uniqueTop(u.ratings) !== null),
		random,
	);
	const top = unit ? uniqueTop(unit.ratings) : null;
	if (!unit || top === null) {
		return null;
	}
	return {
		key: `crew:rater:${unit.key}`,
		prompt: `Who rated ${unit.label} the highest?`,
		image: null,
		right: memberLabel(data, top),
		wrong: memberChoices(data, top, random, [...unit.ratings.keys()]),
		explanation: `${memberLabel(data, top)} gave it ★${((unit.ratings.get(top) ?? 0) / 2).toFixed(1)}.`,
	};
};

// ---------- Fixed banks: lore and admin questions ----------

function fromBank(
	bank: Array<{
		key: string;
		prompt: string;
		right: string;
		wrong: Array<string>;
		explanation: string | null;
	}>,
	data: QuizData,
	used: Set<string>,
	random: Random,
): Draft | null {
	const unused = bank.filter((q) => !used.has(q.key));
	const fresh = unused.filter((q) => !data.recentKeys.has(q.key));
	const q = pick(fresh.length > 0 ? fresh : unused, random);
	return q
		? {
				key: q.key,
				prompt: q.prompt,
				image: null,
				right: q.right,
				wrong: q.wrong,
				explanation: q.explanation,
			}
		: null;
}

const loreBank = (data: QuizData) =>
	data.lore.map((q) => ({
		key: `lore:${q.id}`,
		prompt: q.q,
		right: q.a,
		wrong: [...q.wrong],
		explanation: q.why ?? null,
	}));

const customBank = (data: QuizData) =>
	data.custom.flatMap((q) => {
		const [right, ...wrong] = q.choices;
		return right
			? [{ key: `custom:${q.id}`, prompt: q.prompt, right, wrong, explanation: q.explanation }]
			: [];
	});

// ---------- Building a game ----------

const GENERATORS: Record<"tmdb" | "crew", ReadonlyArray<Generator>> = {
	tmdb: [
		tmdbYear,
		tmdbFirst,
		tmdbRuntime,
		tmdbPoster,
		tmdbEpisodes,
		tmdbWhoPlays,
		tmdbWhichCharacter,
		tmdbStarsIn,
	],
	crew: [crewMostWatched, crewMostHours, crewHowMany, crewNotSeen, crewTopRated, crewTopRater],
};

const ATTEMPTS = 25;

/** One fresh question from a source, or null if the source has nothing more to ask. */
export function questionFrom(
	source: QuizSource,
	data: QuizData,
	used: Set<string>,
	random: Random,
): Question | null {
	if (source === "lore" || source === "custom") {
		const bank = source === "lore" ? loreBank(data) : customBank(data);
		const draft = fromBank(bank, data, used, random);
		return draft ? finish(draft, source, random) : null;
	}
	for (let i = 0; i < ATTEMPTS; i++) {
		const draft = pick(GENERATORS[source], random)?.(data, random);
		if (draft && !used.has(draft.key)) {
			const q = finish(draft, source, random);
			if (q) {
				return q;
			}
		}
	}
	return null;
}

/** Whether a source can ask anything right now (for the new-game form). */
export function sourceAvailable(source: QuizSource, data: QuizData): boolean {
	return questionFrom(source, data, new Set(), Math.random) !== null;
}

/**
 * The questions for a game: sources spread evenly and shuffled; a source that runs dry hands
 * its turn to the others. May return fewer than `rounds` if everything runs dry.
 */
export function buildQuestions(
	data: QuizData,
	sources: ReadonlyArray<QuizSource>,
	rounds: number,
	random: Random = Math.random,
): Array<Question> {
	const used = new Set<string>();
	const dry = new Set<QuizSource>();
	const out: Array<Question> = [];
	for (const planned of sourcePlan(sources, rounds, random)) {
		const order = [
			planned,
			...shuffle(
				sources.filter((s) => s !== planned),
				random,
			),
		];
		for (const source of order) {
			if (dry.has(source)) {
				continue;
			}
			const q = questionFrom(source, data, used, random);
			if (q) {
				used.add(q.key);
				out.push(q);
				break;
			}
			dry.add(source);
		}
	}
	return out;
}
