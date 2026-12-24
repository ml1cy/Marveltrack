import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type {
	CountedItem,
	CrewYearReview,
	Member,
	TierItem,
	YearReview,
} from "../../shared/api.ts";
import { badgeByKey } from "../../shared/badges.ts";
import { useAuth } from "../auth.tsx";
import { itemLabel } from "../components/items.tsx";
import { Stars } from "../components/rating.tsx";
import { Card, ErrorNote, Heading, Spinner } from "../components/ui.tsx";
import { Poster, formatHours, profilePath } from "../components/watch.tsx";
import { drawShareCard, shareImage, shareLines } from "../review/shareCard.ts";
import { useApi } from "../useApi.ts";

// ---------- Shared bits ----------

const ordinal = (n: number) => {
	const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
	return `${n}${n % 10 > 3 ? "th" : s}`;
};
const monthName = (m: number) =>
	new Date(Date.UTC(2000, m - 1, 1)).toLocaleString(undefined, { month: "long", timeZone: "UTC" });
const starsText = (tenths: number) => `${Math.round(tenths * 5) / 10} ★`;
const plural = (n: number, one: string, many: string) =>
	`${n.toLocaleString()} ${n === 1 ? one : many}`;

/** The years a review exists for, newest first. */
function YearLinks({
	years,
	current,
	to,
}: {
	years: Array<number>;
	current: number;
	to: (y: number) => string;
}) {
	if (years.length < 2) {
		return null;
	}
	return (
		<nav aria-label="Other years" className="flex flex-wrap gap-2">
			{years.map((y) => (
				<Link
					key={y}
					to={to(y)}
					aria-current={y === current ? "page" : undefined}
					className={`min-h-9 rounded-full border px-3 py-1.5 text-sm font-semibold ${y === current ? "border-gold bg-gold text-ink" : "border-line bg-panel-2 hover:border-zinc-500"}`}
				>
					{y}
				</Link>
			))}
		</nav>
	);
}

/** Up to six posters, each named underneath. */
function PosterShelf({
	items,
	note,
	dark = true,
}: {
	items: Array<TierItem | CountedItem>;
	note?: (item: CountedItem) => string;
	dark?: boolean;
}) {
	return (
		<ul className={items.length === 1 ? "w-44" : "grid grid-cols-3 gap-3"}>
			{items.map((i) => (
				<li key={`${i.targetType}:${i.targetId}`}>
					<Link to={`/t/${i.slug}`} className="group block">
						<Poster
							path={i.posterPath}
							name={itemLabel(i)}
							size="w185"
							className={`border-4 shadow-[5px_5px_0_rgba(0,0,0,0.45)] ${dark ? "border-ink" : "border-white"}`}
						/>
						<span className="mt-1.5 block truncate text-sm font-semibold group-hover:underline">
							{itemLabel(i)}
						</span>
						{note && "count" in i && <span className="block text-sm opacity-90">{note(i)}</span>}
					</Link>
				</li>
			))}
		</ul>
	);
}

// ---------- The story ----------

type Tone = "red" | "gold" | "blue" | "ink";
const TONE: Record<Tone, string> = {
	red: "bg-hero text-white",
	gold: "bg-gold text-ink",
	blue: "bg-[#1d3c8f] text-white",
	ink: "bg-ink text-white",
};
const DOTS: Record<Tone, string> = {
	red: "rgba(0,0,0,0.16)",
	gold: "rgba(11,11,16,0.12)",
	blue: "rgba(255,255,255,0.07)",
	ink: "rgba(255,255,255,0.05)",
};

type Slide = { key: string; tone: Tone; title: string; body: ReactNode };

/** The comic-book narration box every slide opens with. */
function Caption({ tone, children }: { tone: Tone; children: ReactNode }) {
	return (
		<p
			className={`inline-block -rotate-1 self-start px-3 py-1 text-base font-bold shadow-[4px_4px_0_rgba(0,0,0,0.5)] ${tone === "gold" ? "bg-ink text-gold" : "bg-gold text-ink"}`}
		>
			{children}
		</p>
	);
}

function Big({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
	return (
		<div>
			<p className="font-display text-[7.5rem] leading-[0.85] tracking-wide [text-shadow:5px_5px_0_rgba(0,0,0,0.35)] sm:text-[9rem]">
				{children}
			</p>
			{sub && <p className="mt-2 text-xl font-semibold">{sub}</p>}
		</div>
	);
}

function buildSlides(
	r: YearReview,
	isMe: boolean,
	crewPath: string,
	share: ReactNode,
): Array<Slide> {
	const you = isMe ? "you" : r.member.displayName;
	const your = isMe ? "your" : `${r.member.displayName}'s`;
	const Your = isMe ? "Your" : `${r.member.displayName}'s`;
	const slides: Array<Slide> = [];
	const add = (s: Slide | false | null) => {
		if (s) {
			slides.push(s);
		}
	};

	add({
		key: "cover",
		tone: "red",
		title: `${r.member.displayName}'s ${r.year}`,
		body: (
			<>
				<Caption tone="red">The year in Marvel{r.inProgress ? ", so far" : ""}</Caption>
				<p
					aria-hidden
					className="text-[7rem] leading-none drop-shadow-[6px_6px_0_rgba(0,0,0,0.35)]"
				>
					{r.member.emoji}
				</p>
				<h1
					tabIndex={-1}
					className="font-display text-7xl leading-[0.9] tracking-wide focus:outline-none sm:text-8xl"
				>
					{r.member.displayName}'s
					<span className="block text-gold [text-shadow:5px_5px_0_rgba(0,0,0,0.35)]">{r.year}</span>
				</h1>
				<p className="text-lg">
					{r.inProgress ? "The year isn't over, but here's how it's gone. " : ""}Tap or press → to
					turn the page.
				</p>
			</>
		),
	});

	const quiet = r.logged === 0 && r.episodes === 0;
	add({
		key: "logged",
		tone: "ink",
		title: "Logged",
		body: quiet ? (
			<>
				<Caption tone="ink">A quiet year on the log</Caption>
				<Big sub={`Nothing logged in ${r.year}${r.inProgress ? " yet" : ""}.`}>0</Big>
				<p className="text-lg text-zinc-300">
					{Your} history from the old list still counts toward everything else.
				</p>
			</>
		) : (
			<>
				<Caption tone="ink">This year {you} logged</Caption>
				<Big
					sub={
						r.logged === 1
							? "movie, One-Shot, special or season"
							: "movies, One-Shots, specials and seasons"
					}
				>
					{r.logged}
				</Big>
				<ul className="flex flex-wrap gap-2 text-base">
					{r.firstTimes > 0 && (
						<li className="rounded-full bg-white/10 px-3 py-1">
							{r.firstTimes} for the first time
						</li>
					)}
					{r.rewatches > 0 && (
						<li className="rounded-full bg-white/10 px-3 py-1">
							{plural(r.rewatches, "rewatch", "rewatches")}
						</li>
					)}
					{r.episodes > 0 && (
						<li className="rounded-full bg-white/10 px-3 py-1">
							{plural(r.episodes, "episode", "episodes")} on top
						</li>
					)}
				</ul>
				<p className="text-sm text-zinc-400">
					Counts watches dated in {r.year}, plus undated ones logged during it. Imported history
					isn't included.
				</p>
			</>
		),
	});

	if (r.minutes >= 60) {
		const hours = Math.round(r.minutes / 60);
		add({
			key: "hours",
			tone: "blue",
			title: "Screen time",
			body: (
				<>
					<Caption tone="blue">Screen time</Caption>
					<Big sub="hours">{hours.toLocaleString()}</Big>
					<p className="text-xl">
						{hours >= 24
							? `That's ${plural(Math.round(hours / 24), "full day", "full days")} of Marvel.`
							: `About ${plural(Math.max(1, Math.round(r.minutes / 130)), "movie night", "movie nights")}.`}
					</p>
				</>
			),
		});
	}

	if (r.logged >= 3 && r.busiestMonth) {
		const top = r.franchises[0]?.count ?? 1;
		add({
			key: "month",
			tone: "gold",
			title: "Busiest month",
			body: (
				<>
					<Caption tone="gold">{Your} busiest month</Caption>
					<Big sub={`${plural(r.busiestMonth.count, "thing", "things")} logged`}>
						{monthName(r.busiestMonth.month)}
					</Big>
					<div>
						<h2 className="mb-2 text-lg font-bold">By franchise</h2>
						<ul className="space-y-2">
							{r.franchises.map((f) => (
								<li key={f.franchise} className="flex items-center gap-3">
									<span className="w-20 shrink-0 font-semibold">{f.franchise}</span>
									<span
										className="h-5 bg-ink"
										style={{ width: `${Math.max(4, (f.count / top) * 70)}%` }}
									/>
									<span className="font-semibold">{f.count}</span>
								</li>
							))}
						</ul>
					</div>
				</>
			),
		});
	}

	if (r.mostRewatched) {
		const m = r.mostRewatched;
		add({
			key: "repeat",
			tone: "red",
			title: "On repeat",
			body: (
				<>
					<Caption tone="red">On repeat</Caption>
					<PosterShelf items={[m]} />
					<p className="font-display text-5xl leading-none tracking-wide">
						{plural(m.count, "time", "times")} this year
					</p>
				</>
			),
		});
	}

	if (r.ratings.count > 0) {
		const rt = r.ratings;
		add({
			key: "ratings",
			tone: "ink",
			title: "The critic",
			body: (
				<>
					<Caption tone="ink">The critic</Caption>
					<Big
						sub={
							rt.count === 1
								? "rating"
								: `ratings${rt.reviews > 0 ? `, ${plural(rt.reviews, "with a review", "with reviews")}` : ""}`
						}
					>
						{rt.count}
					</Big>
					{rt.average !== null && (
						<p className="flex items-center gap-2 text-lg">
							Average <Stars value={rt.average / 2} className="text-2xl" /> {starsText(rt.average)}
						</p>
					)}
					<div>
						<h2 className="mb-2 text-lg font-bold">{Your} favourites</h2>
						<PosterShelf items={rt.top} note={(i) => starsText(i.count)} />
					</div>
					{rt.lowest && (
						<p className="text-base text-zinc-300">
							Least favourite:{" "}
							<span className="font-semibold text-white">{itemLabel(rt.lowest)}</span>,{" "}
							{starsText(rt.lowest.count)}
						</p>
					)}
				</>
			),
		});
	}

	if (r.hotTake) {
		const h = r.hotTake;
		add({
			key: "hot-take",
			tone: "red",
			title: "Hot take",
			body: (
				<>
					<Caption tone="red">Hot take</Caption>
					<PosterShelf items={[h]} />
					<p className="text-2xl font-semibold">
						{isMe ? "You" : r.member.displayName} gave it {starsText(h.count)}. The other {h.raters}{" "}
						gave it {starsText(h.crew)} on average.
					</p>
				</>
			),
		});
	}

	if (r.sTier.length > 0) {
		add({
			key: "s-tier",
			tone: "gold",
			title: "S tier",
			body: (
				<>
					<Caption tone="gold">{Your} S tier</Caption>
					<PosterShelf items={r.sTier} />
				</>
			),
		});
	}

	if (r.badges.length > 0) {
		add({
			key: "badges",
			tone: "blue",
			title: "Badges",
			body: (
				<>
					<Caption tone="blue">Badges earned</Caption>
					<Big sub={r.badges.length === 1 ? "badge this year" : "badges this year"}>
						{r.badges.length}
					</Big>
					<ul className="grid grid-cols-2 gap-3">
						{r.badges.slice(0, 8).map((b) => {
							const def = badgeByKey(b.key);
							return (
								<li key={b.key} className="flex items-center gap-2">
									<span aria-hidden className="text-3xl">
										{def?.icon ?? "🏅"}
									</span>
									<span className="font-semibold">{def?.name ?? b.key}</span>
								</li>
							);
						})}
					</ul>
					{r.badges.length > 8 && <p>and {r.badges.length - 8} more</p>}
				</>
			),
		});
	}

	if (r.quiz && r.quiz.games > 0) {
		const q = r.quiz;
		add({
			key: "quiz",
			tone: "ink",
			title: "Quiz night",
			body: (
				<>
					<Caption tone="ink">Quiz night</Caption>
					<Big sub={`${q.wins === 1 ? "win" : "wins"} from ${plural(q.games, "game", "games")}`}>
						{q.wins}
					</Big>
					<p className="text-lg">
						Best score {q.best.toLocaleString()}
						{q.asked > 0 ? `, ${Math.round((q.correct / q.asked) * 100)}% of questions right` : ""}.
					</p>
				</>
			),
		});
	}

	if (r.parties.hosted + r.parties.attended > 0) {
		add({
			key: "parties",
			tone: "gold",
			title: "Watch parties",
			body: (
				<>
					<Caption tone="gold">Watch parties</Caption>
					<Big sub={r.parties.attended === 1 ? "party" : "parties"}>{r.parties.attended}</Big>
					{r.parties.hosted > 0 && (
						<p className="text-xl font-semibold">
							{plural(r.parties.hosted, "of them", "of them")} hosted by {you}.
						</p>
					)}
				</>
			),
		});
	}

	const twin = r.twin ? r.members.find((m) => m.id === r.twin?.userId) : undefined;
	if (r.twin && twin) {
		add({
			key: "twin",
			tone: "red",
			title: "Marvel twin",
			body: (
				<>
					<Caption tone="red">{Your} Marvel twin</Caption>
					<p
						aria-hidden
						className="text-[6.5rem] leading-none drop-shadow-[6px_6px_0_rgba(0,0,0,0.35)]"
					>
						{twin.emoji}
					</p>
					<p className="font-display text-7xl leading-none tracking-wide">{twin.displayName}</p>
					<p className="text-xl">
						{isMe ? "You've" : "They've"} both seen {plural(r.twin.shared, "thing", "things")}, the
						closest match in the crew.
						{r.twin.agreement !== null &&
							` Your ratings land ${r.twin.agreement} ★ apart on average.`}
					</p>
				</>
			),
		});
	}

	if (r.onlyYou.length > 0) {
		add({
			key: "only-you",
			tone: "blue",
			title: `Only ${you}`,
			body: (
				<>
					<Caption tone="blue">Only {you}</Caption>
					<p className="text-xl font-semibold">Nobody else in the crew has seen these.</p>
					<PosterShelf items={r.onlyYou} dark={false} />
				</>
			),
		});
	}

	if (r.missing.length > 0) {
		add({
			key: "missing",
			tone: "ink",
			title: "The crew says",
			body: (
				<>
					<Caption tone="ink">The crew says</Caption>
					<p className="text-xl font-semibold">
						Most of them have seen these.{" "}
						{isMe ? "You haven't." : `${r.member.displayName} hasn't.`}
					</p>
					<PosterShelf items={r.missing} dark={false} note={(i) => `${i.count} have seen it`} />
				</>
			),
		});
	}

	add({
		key: "stand",
		tone: "gold",
		title: "Where you stand",
		body: (
			<>
				<Caption tone="gold">
					Where {you} stand{isMe ? "" : "s"}
				</Caption>
				<Big sub={`of ${r.totals.total} seen, ${r.totals.percent}% of everything that's out`}>
					{r.totals.watched}
				</Big>
				<p className="text-xl font-semibold">
					{ordinal(r.place)} in the crew. {formatHours(r.totals.minutes)} all time.
				</p>
			</>
		),
	});

	add({
		key: "wrap",
		tone: "red",
		title: "That's a wrap",
		body: (
			<>
				<Caption tone="red">That's a wrap</Caption>
				<ul className="space-y-1">
					{shareLines(r).map((l) => (
						<li key={l.label} className="flex items-baseline gap-3">
							<span className="font-display text-6xl leading-none text-gold [text-shadow:4px_4px_0_rgba(0,0,0,0.35)]">
								{l.value}
							</span>
							<span className="text-lg font-semibold">{l.label}</span>
						</li>
					))}
				</ul>
				<div className="flex flex-wrap gap-3">
					{share}
					<Link
						to={crewPath}
						className="inline-flex min-h-11 items-center rounded-lg border-2 border-white px-4 font-semibold hover:bg-white/10"
					>
						See the crew's {r.year}
					</Link>
				</div>
				<p className="text-base">
					<Link to={profilePath(r.member)} className="underline">
						Back to {your} profile
					</Link>
				</p>
			</>
		),
	});
	return slides;
}

function ShareButton({ review }: { review: YearReview }) {
	const [state, setState] = useState<"idle" | "busy" | "done">("idle");
	const [error, setError] = useState<string | null>(null);
	async function run() {
		setState("busy");
		setError(null);
		try {
			const blob = await drawShareCard(review, window.location.host);
			const how = await shareImage(
				blob,
				`${review.member.displayName.toLowerCase()}-${review.year}.png`,
				`${review.member.displayName}'s ${review.year}`,
			);
			setState(how === "saved" ? "done" : "idle");
		} catch (error_) {
			setState("idle");
			setError(error_ instanceof Error ? error_.message : "Couldn't make the image");
		}
	}
	return (
		<>
			<button
				type="button"
				onClick={() => void run()}
				disabled={state === "busy"}
				className="inline-flex min-h-11 items-center rounded-lg bg-gold px-4 font-semibold text-ink shadow-[4px_4px_0_rgba(0,0,0,0.4)] hover:brightness-105 disabled:opacity-70"
			>
				{state === "busy"
					? "Making the image…"
					: state === "done"
						? "Image saved"
						: "Share as an image"}
			</button>
			{error && (
				<p role="alert" className="w-full text-base font-semibold">
					{error}
				</p>
			)}
		</>
	);
}

/** /review/:year/:user — one member's year as a page-by-page story. */
export function YearStory() {
	const { year = "", user = "" } = useParams();
	const { me } = useAuth();
	const navigate = useNavigate();
	const { data, error } = useApi<YearReview>(`/review/${year}/${user}`);
	const [index, setIndex] = useState(0);
	const page = useRef<HTMLElement>(null);

	const isMe = data ? data.member.id === me?.id : false;
	const slides = data
		? buildSlides(data, isMe, `/review/${data.year}`, <ShareButton review={data} />)
		: [];
	const count = slides.length;
	const slide = slides[Math.min(index, Math.max(0, count - 1))];

	// Turning the page starts the new one at the top, with its title announced.
	useEffect(() => {
		window.scrollTo(0, 0);
		page.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
	}, [index, count]);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "ArrowRight") {
				setIndex((i) => Math.min(i + 1, count - 1));
			} else if (e.key === "ArrowLeft") {
				setIndex((i) => Math.max(i - 1, 0));
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [count]);

	if (error) {
		return (
			<div className="mx-auto max-w-md space-y-4 p-6">
				<ErrorNote error={error} />
				<Link to="/" className="text-gold underline">
					Go home
				</Link>
			</div>
		);
	}
	if (!data || !slide) {
		return (
			<div className="grid min-h-dvh place-items-center bg-hero">
				<Spinner />
			</div>
		);
	}
	const last = index >= count - 1;
	const close = () => void navigate(isMe ? "/" : profilePath(data.member));

	return (
		<div className={`relative isolate flex min-h-dvh flex-col overflow-hidden ${TONE[slide.tone]}`}>
			<div
				aria-hidden
				className="pointer-events-none absolute inset-0 -z-10"
				style={{
					backgroundImage: `radial-gradient(${DOTS[slide.tone]} 2px, transparent 2.5px)`,
					backgroundSize: "14px 14px",
				}}
			/>
			<header className="relative z-10 mx-auto flex w-full max-w-lg items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))]">
				<ol className="flex flex-1 gap-1" aria-label={`Page ${index + 1} of ${count}`}>
					{slides.map((s, i) => (
						<li
							key={s.key}
							className={`h-1.5 flex-1 rounded-full ${i <= index ? (slide.tone === "gold" ? "bg-ink" : "bg-white") : slide.tone === "gold" ? "bg-ink/25" : "bg-white/30"}`}
						/>
					))}
				</ol>
				<button
					type="button"
					onClick={close}
					aria-label="Close"
					className="grid size-10 place-items-center rounded-full text-xl hover:bg-black/15"
				>
					✕
				</button>
			</header>

			{/* Tap the left third to go back, anywhere else to go on. */}
			<button
				type="button"
				tabIndex={-1}
				aria-hidden
				className="absolute inset-y-0 left-0 z-0 w-1/3 cursor-w-resize"
				onClick={() => setIndex((i) => Math.max(i - 1, 0))}
			/>
			{!last && (
				<button
					type="button"
					tabIndex={-1}
					aria-hidden
					className="absolute inset-y-0 right-0 z-0 w-2/3 cursor-e-resize"
					onClick={() => setIndex((i) => Math.min(i + 1, count - 1))}
				/>
			)}

			<main
				ref={page}
				key={slide.key}
				className="pointer-events-none relative z-10 mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-6 px-6 py-8 motion-safe:animate-[review-in_300ms_ease-out] [&_a]:pointer-events-auto [&_button]:pointer-events-auto"
			>
				{slide.key !== "cover" && (
					<h1 tabIndex={-1} className="sr-only">
						{slide.title}
					</h1>
				)}
				{slide.body}
			</main>

			<nav
				aria-label="Pages"
				className="relative z-10 mx-auto flex w-full max-w-lg items-center justify-between gap-3 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
			>
				<button
					type="button"
					onClick={() => setIndex((i) => Math.max(i - 1, 0))}
					disabled={index === 0}
					className="min-h-11 rounded-lg px-4 font-semibold hover:bg-black/15 disabled:invisible"
				>
					Back
				</button>
				<span className="text-sm font-semibold">
					{index + 1} / {count}
				</span>
				{last ? (
					<button
						type="button"
						onClick={close}
						className="min-h-11 rounded-lg px-4 font-semibold hover:bg-black/15"
					>
						Done
					</button>
				) : (
					<button
						type="button"
						onClick={() => setIndex((i) => Math.min(i + 1, count - 1))}
						className={`min-h-11 rounded-lg px-5 font-semibold shadow-[4px_4px_0_rgba(0,0,0,0.35)] ${slide.tone === "gold" ? "bg-ink text-gold" : "bg-white text-ink"}`}
					>
						Next
					</button>
				)}
			</nav>
		</div>
	);
}

// ---------- The crew's year ----------

function Who({ ids, members }: { ids: Array<number>; members: Array<Member> }) {
	const who = members.filter((m) => ids.includes(m.id));
	return (
		<span className="flex flex-wrap items-center gap-x-3 gap-y-1">
			{who.map((m) => (
				<Link
					key={m.id}
					to={profilePath(m)}
					className="inline-flex items-center gap-1.5 font-semibold hover:underline"
				>
					<span aria-hidden className="text-2xl">
						{m.emoji}
					</span>
					{m.displayName}
				</Link>
			))}
		</span>
	);
}

/** /review/:year — the crew's year: totals, awards, what everyone watched. */
export function CrewYear() {
	const { year = "" } = useParams();
	const { me } = useAuth();
	const { data, error } = useApi<CrewYearReview>(`/review/${year}`);
	if (error) {
		return <ErrorNote error={error} />;
	}
	if (!data) {
		return <Spinner />;
	}
	const byId = new Map(data.members.map((m) => [m.id, m]));
	const together = [
		plural(data.logged, "thing logged", "things logged"),
		data.minutes >= 60 ? `${Math.round(data.minutes / 60).toLocaleString()} hours watched` : null,
		data.ratings > 0 ? plural(data.ratings, "rating", "ratings") : null,
		data.quizGames > 0 ? plural(data.quizGames, "quiz", "quizzes") : null,
		data.parties > 0 ? plural(data.parties, "watch party", "watch parties") : null,
		data.badges > 0 ? plural(data.badges, "badge earned", "badges earned") : null,
	].flatMap((s) => (s ? [s] : []));
	const meKey = me ? (me.username ?? String(me.id)) : null;

	return (
		<div className="space-y-5">
			<Heading sub={data.inProgress ? "So far. The year isn't over yet." : undefined}>
				The crew's {data.year}
			</Heading>
			<YearLinks years={data.years} current={data.year} to={(y) => `/review/${y}`} />

			{meKey && (
				<Link
					to={`/review/${data.year}/${meKey}`}
					className="relative isolate flex items-center gap-4 overflow-hidden rounded-2xl bg-hero p-4 text-white shadow-[5px_5px_0_#000] hover:brightness-110"
				>
					<span
						aria-hidden
						className="absolute inset-0 -z-10"
						style={{
							backgroundImage: "radial-gradient(rgba(0,0,0,0.16) 2px, transparent 2.5px)",
							backgroundSize: "14px 14px",
						}}
					/>
					<span aria-hidden className="text-5xl">
						{me?.emoji}
					</span>
					<span>
						<span className="block font-display text-3xl leading-none tracking-wide">
							Your {data.year}
						</span>
						<span className="text-sm font-semibold">Play your year in review</span>
					</span>
				</Link>
			)}

			<Card>
				<h2 className="mb-2 text-base font-semibold">Together</h2>
				<p className="text-lg leading-relaxed">
					{together.length > 0 ? `${together.join(", ")}.` : "Nothing logged this year yet."}
				</p>
			</Card>

			{data.superlatives.length > 0 && (
				<section aria-labelledby="awards" className="space-y-3">
					<h2 id="awards" className="text-base font-semibold">
						The awards
					</h2>
					<ul className="grid grid-cols-2 gap-3">
						{data.superlatives.map((s) => (
							<li
								key={s.key}
								className="space-y-2 rounded-xl border-2 border-line bg-panel p-3 shadow-[4px_4px_0_#000]"
							>
								<p className="inline-block -rotate-1 bg-gold px-2 py-0.5 text-sm font-bold text-ink">
									{s.label}
								</p>
								<Who ids={s.userIds} members={data.members} />
								<p className="text-sm text-muted">
									{s.value}
									{s.userIds.length > 1 ? " each" : ""}
								</p>
							</li>
						))}
					</ul>
				</section>
			)}

			{data.mostWatched.length > 0 && (
				<Card>
					<h2 className="mb-3 text-base font-semibold">What the crew watched most</h2>
					<PosterShelf items={data.mostWatched} note={(i) => `${i.count} of you`} />
				</Card>
			)}

			<Card>
				<h2 className="mb-2 text-base font-semibold">Everyone's year</h2>
				<ul className="divide-y divide-line">
					{data.people.map((p) => {
						const m = byId.get(p.userId);
						if (!m) {
							return null;
						}
						return (
							<li key={p.userId}>
								<Link
									to={`/review/${data.year}/${m.username ?? m.id}`}
									className="flex items-center gap-3 py-3 hover:text-gold"
								>
									<span aria-hidden className="text-3xl">
										{m.emoji}
									</span>
									<span className="min-w-0 flex-1">
										<span className="block font-semibold">{m.displayName}'s year</span>
										<span className="block text-sm text-muted">
											{plural(p.logged, "logged", "logged")}
											{p.minutes >= 60 ? `, ${Math.round(p.minutes / 60)} h` : ""}, {p.percent}% of
											everything
										</span>
									</span>
									<span aria-hidden className="text-muted">
										›
									</span>
								</Link>
							</li>
						);
					})}
				</ul>
			</Card>
		</div>
	);
}
