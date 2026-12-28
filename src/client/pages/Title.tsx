import { WhereToWatch } from "../components/providers.tsx";
import { Suspense, lazy, useState } from "react";
import type { ReactNode } from "react";
import { Link, useParams } from "react-router";
import type {
	EpisodeDetail,
	Listed,
	Member,
	OpinionTarget,
	MemberWatch,
	SeasonDetail,
	TitleDetail,
	WatchLogEntry,
	WatchSource,
	WatchTarget,
} from "../../shared/api.ts";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { RatingPanel, Stars } from "../components/rating.tsx";
import { Button, Card, ErrorNote, Pill, Spinner, fieldClass } from "../components/ui.tsx";
import {
	KIND_LABEL,
	MemberEmoji,
	Poster,
	formatDate,
	formatRuntime,
	localToday,
	year,
} from "../components/watch.tsx";
import { useApi } from "../useApi.ts";
import { haptic } from "../platform.ts";

// The chat code loads only when a title page is opened.
const Discussion = lazy(async () => ({
	default: (await import("../chat/Discussion.tsx")).Discussion,
}));

type Actions = {
	busy: boolean;
	watch: (target: WatchTarget) => Promise<void>;
	unwatch: (target: WatchTarget, datedLogs: number, what: string) => Promise<void>;
	setDate: (logId: number, watchedOn: string | null) => Promise<void>;
	remove: (logId: number) => Promise<void>;
};

export function TitlePage() {
	const { slug = "" } = useParams();
	const { me } = useAuth();
	const { data, error, reload } = useApi<TitleDetail>(`/titles/${encodeURIComponent(slug)}`);
	const [date, setDate] = useState("");
	const [busy, setBusy] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);

	async function run(fn: () => Promise<void>) {
		setBusy(true);
		setActionError(null);
		try {
			await fn();
			reload();
		} catch (error_) {
			setActionError(error_ instanceof Error ? error_.message : "That didn't work");
		} finally {
			setBusy(false);
		}
	}

	const actions: Actions = {
		busy,
		watch: (target) =>
			run(async () => {
				await api("POST", "/watch", { ...target, watchedOn: date || null });
				haptic();
			}),
		unwatch: async (target, datedLogs, what) => {
			if (
				datedLogs > 0 &&
				!confirm(
					`Unmark ${what}? This deletes ${datedLogs} dated watch${datedLogs === 1 ? "" : "es"}.`,
				)
			) {
				return;
			}
			await run(async () => {
				await api("POST", "/watch/remove", target);
			});
		},
		setDate: (logId, watchedOn) =>
			run(async () => {
				await api("PATCH", `/watch/${logId}`, { watchedOn });
			}),
		remove: async (logId) => {
			if (confirm("Delete this watch?")) {
				await run(async () => {
					await api("DELETE", `/watch/${logId}`);
				});
			}
		},
	};

	if (error) {
		return (
			<div className="space-y-3">
				<ErrorNote error={error} />
				<Link to="/catalog" className="text-sm text-gold underline">
					Back to the catalog
				</Link>
			</div>
		);
	}
	if (!data || !me) {
		return <Spinner />;
	}

	const { title } = data;
	const released = title.status === "released";
	const facts = [
		year(title.releaseDate),
		KIND_LABEL[title.kind],
		title.franchise,
		title.phase ? `Phase ${title.phase}` : null,
		formatRuntime(title.runtimeMin),
	].filter(Boolean);

	return (
		<div className="space-y-4">
			{/* Phones and tablets have the top bar's back button. */}
			<Link to="/catalog" className="hidden text-sm text-muted hover:text-white lg:inline-block">
				← Browse
			</Link>

			<div className="flex gap-4">
				<Poster
					path={title.posterPath}
					name={title.name}
					size="w342"
					className="w-28 shrink-0 sm:w-44"
				/>
				<div className="min-w-0 space-y-2">
					<h1 className="font-display text-3xl leading-none tracking-wide uppercase sm:text-4xl">
						{title.name}
					</h1>
					<p className="text-sm text-muted">{facts.join(" · ")}</p>
					{!released && (
						<Pill tone="gold">
							Upcoming{title.releaseDate ? ` · ${formatDate(title.releaseDate)}` : ""}
						</Pill>
					)}
					{title.overview && (
						<p className="hidden text-sm text-zinc-300 sm:block">{title.overview}</p>
					)}
				</div>
			</div>
			{title.overview && <p className="text-sm text-zinc-300 sm:hidden">{title.overview}</p>}

			<ErrorNote error={actionError} />

			{released && title.kind !== "show" && (
				<TitleWatches
					data={data}
					actions={actions}
					dateLine={<DateLine date={date} onChange={setDate} />}
				/>
			)}
			{released && title.kind === "show" && (
				<Card>
					<DateLine date={date} onChange={setDate} />
				</Card>
			)}

			{title.kind !== "show" && <WhoSeen members={data.members} seen={data.seen} />}

			{data.rating && released && (
				<Card>
					<h2 className="mb-3 text-base font-semibold">Ratings and reviews</h2>
					<RatingPanel
						target={{ targetType: "title", targetId: title.id }}
						summary={data.rating}
						members={data.members}
						meId={me.id}
						onChanged={reload}
					/>
				</Card>
			)}

			{title.kind === "show" &&
				(data.seasons.length === 0 ? (
					<Card>
						<p className="text-sm text-muted">No seasons in the catalog yet.</p>
					</Card>
				) : (
					data.seasons.map((s) => (
						<Season
							key={s.id}
							season={s}
							members={data.members}
							meId={me.id}
							actions={actions}
							onRatingChanged={reload}
						/>
					))
				))}

			{released && (
				<Suspense fallback={<Spinner label="Loading the discussion" />}>
					<Discussion
						titleId={title.id}
						name={title.shortName ?? title.name}
						seasons={
							title.kind === "show"
								? data.seasons.map((s) => ({ id: s.id, number: s.number, released: s.released }))
								: null
						}
					/>
				</Suspense>
			)}

			{data.listed && (
				<Card className="space-y-2">
					<h2 className="text-base font-semibold">Watch it together</h2>
					<ListButtons
						target={{ targetType: "title", targetId: title.id }}
						listed={data.listed}
						onChanged={reload}
					/>
				</Card>
			)}

			{data.providers && <WhereToWatch providers={data.providers} />}
		</div>
	);
}

/** Which date new watches get, folded away until someone wants to change it. */
function DateLine({ date, onChange }: { date: string; onChange: (date: string) => void }) {
	const [open, setOpen] = useState(false);
	const today = localToday();
	const when = !date ? "with no date" : date === today ? "as today" : `on ${formatDate(date)}`;
	return (
		<div className="space-y-2 text-sm">
			<p className="text-muted">
				New watches are logged <span className="text-zinc-100">{when}</span>.{" "}
				<button
					type="button"
					aria-expanded={open}
					onClick={() => setOpen((o) => !o)}
					className="font-semibold text-gold hover:underline"
				>
					{open ? "Done" : "Change"}
				</button>
			</p>
			{open && (
				<div className="flex flex-wrap items-center gap-2">
					<label className="flex items-center gap-2">
						<span className="sr-only">Watch date</span>
						<input
							type="date"
							value={date}
							max={today}
							onChange={(e) => onChange(e.target.value)}
							className={`${fieldClass} w-auto`}
						/>
					</label>
					<button
						type="button"
						onClick={() => onChange(today)}
						className="min-h-9 rounded-full border border-line bg-panel-2 px-3 hover:border-zinc-500"
					>
						Today
					</button>
					<button
						type="button"
						onClick={() => onChange("")}
						className="min-h-9 rounded-full border border-line bg-panel-2 px-3 hover:border-zinc-500"
					>
						No date
					</button>
				</div>
			)}
		</div>
	);
}

function WhoSeen({ members, seen }: { members: Array<Member>; seen: Array<MemberWatch> }) {
	const byUser = new Map(seen.map((s) => [s.userId, s]));
	return (
		<Card>
			<h2 className="mb-3 text-base font-semibold">Who's seen it</h2>
			<ul className="flex flex-wrap gap-3">
				{members.map((m) => {
					const s = byUser.get(m.id);
					return (
						<li key={m.id} className="flex flex-col items-center gap-1">
							<MemberEmoji
								member={m}
								className={`text-3xl ${s ? "" : "opacity-35 grayscale"}`}
								badge={s && s.count > 1 ? `×${s.count}` : null}
							/>
							<span className={`text-xs ${s ? "" : "text-muted"}`}>
								{m.displayName}
								{!s && <span className="sr-only"> (not seen)</span>}
							</span>
						</li>
					);
				})}
			</ul>
		</Card>
	);
}

function TitleWatches({
	data,
	actions,
	dateLine,
}: {
	data: TitleDetail;
	actions: Actions;
	dateLine: ReactNode;
}) {
	const target: WatchTarget = { targetType: "title", targetId: data.title.id };
	const logs = data.myLogs;
	const dated = logs.filter((l) => l.watchedOn).length;
	return (
		<Card className="space-y-3">
			<div className="flex flex-wrap items-center gap-2">
				{logs.length === 0 ? (
					<Button disabled={actions.busy} onClick={() => void actions.watch(target)}>
						Mark watched
					</Button>
				) : (
					<>
						<span className="mr-auto font-semibold text-emerald-300">
							✓ Watched{logs.length > 1 ? ` ${logs.length} times` : ""}
						</span>
						<Button disabled={actions.busy} onClick={() => void actions.watch(target)}>
							Watched again
						</Button>
						<Button
							variant="danger"
							disabled={actions.busy}
							onClick={() => void actions.unwatch(target, dated, "this title")}
						>
							Unmark
						</Button>
					</>
				)}
			</div>
			{dateLine}
			<History logs={logs} actions={actions} />
		</Card>
	);
}

const SOURCE_LABEL: Record<Exclude<WatchSource, "manual">, string> = {
	import: "from the old list",
	catch_up: "caught up",
	party: "watch party",
};

function History({ logs, actions }: { logs: Array<WatchLogEntry>; actions: Actions }) {
	if (logs.length === 0) {
		return null;
	}
	return (
		<ul className="divide-y divide-line/60 text-sm">
			{logs.map((l, i) => (
				<li key={l.id} className="flex flex-wrap items-center gap-2 py-2">
					<span className="w-16 text-muted">{i === 0 ? "First" : `Watch ${i + 1}`}</span>
					<input
						type="date"
						aria-label={`Date of watch ${i + 1}`}
						defaultValue={l.watchedOn ?? ""}
						max={localToday()}
						disabled={actions.busy}
						onBlur={(e) => {
							const v = e.target.value || null;
							if (v !== l.watchedOn) {
								void actions.setDate(l.id, v);
							}
						}}
						className={`${fieldClass} w-auto`}
					/>
					{l.source !== "manual" && <Pill>{SOURCE_LABEL[l.source]}</Pill>}
					<button
						type="button"
						disabled={actions.busy}
						onClick={() => void actions.remove(l.id)}
						className="ml-auto rounded px-2 py-1 text-muted hover:text-hero-light"
						aria-label={`Delete watch ${i + 1}`}
					>
						✕
					</button>
				</li>
			))}
		</ul>
	);
}

function Season({
	season,
	members,
	meId,
	actions,
	onRatingChanged,
}: {
	season: SeasonDetail;
	members: Array<Member>;
	meId: number;
	actions: Actions;
	onRatingChanged: () => void;
}) {
	const [open, setOpen] = useState(false);
	const [ratingsOpen, setRatingsOpen] = useState(false);
	const target: WatchTarget = { targetType: "season", targetId: season.id };
	const mine = season.seen.find((s) => s.userId === meId);
	const watched = (mine?.count ?? 0) > 0;
	const epsSeen = mine?.episodesSeen ?? 0;
	const byUser = new Map(season.seen.map((s) => [s.userId, s]));
	const facts = [
		year(season.releaseDate),
		season.episodeCount ? `${season.episodeCount} episodes` : null,
		formatRuntime(season.minutes),
	].filter(Boolean);

	return (
		<Card className="space-y-3">
			<div className="flex flex-wrap items-start gap-3">
				<div className="mr-auto">
					<h2 className="text-lg font-semibold">{season.name ?? `Season ${season.number}`}</h2>
					<p className="text-xs text-muted">{facts.join(" · ")}</p>
				</div>
				{!season.released ? (
					<Pill tone="gold">Upcoming</Pill>
				) : watched ? (
					<div className="flex flex-wrap items-center gap-2">
						<span className="font-semibold text-emerald-300">
							✓{mine && mine.count > 1 ? ` ×${mine.count}` : ""}
						</span>
						<Button disabled={actions.busy} onClick={() => void actions.watch(target)}>
							Again
						</Button>
						<Button
							variant="danger"
							disabled={actions.busy}
							onClick={() =>
								void actions.unwatch(
									target,
									season.myDatedLogs,
									season.name ?? `season ${season.number}`,
								)
							}
						>
							Unmark
						</Button>
					</div>
				) : (
					<Button disabled={actions.busy} onClick={() => void actions.watch(target)}>
						Mark season watched
					</Button>
				)}
			</div>

			<ul className="flex flex-wrap gap-3">
				{members.map((m) => {
					const s = byUser.get(m.id);
					const full = (s?.count ?? 0) > 0;
					const badge = full
						? s && s.count > 1
							? `×${s.count}`
							: null
						: s?.episodesSeen
							? `${s.episodesSeen}/${season.episodeCount}`
							: null;
					return (
						<li key={m.id} className={full ? "" : s ? "opacity-70" : "opacity-35 grayscale"}>
							<MemberEmoji member={m} className="text-2xl" badge={badge} />
						</li>
					);
				})}
			</ul>

			{season.episodes.length > 0 ? (
				<div>
					<button
						type="button"
						aria-expanded={open}
						onClick={() => setOpen(!open)}
						className="text-sm text-gold hover:underline"
					>
						{open ? "Hide" : "Show"} episodes ({epsSeen}/{season.episodeCount} seen)
					</button>
					{open && (
						<ul className="mt-2 divide-y divide-line/60">
							{season.episodes.map((e) => (
								<Episode
									key={e.id}
									episode={e}
									disabled={actions.busy || !season.released}
									actions={actions}
								/>
							))}
						</ul>
					)}
				</div>
			) : (
				<p className="text-xs text-muted">No episode list yet: log the whole season.</p>
			)}

			{season.released && (
				<div className="border-t border-line/60 pt-3">
					<button
						type="button"
						aria-expanded={ratingsOpen}
						onClick={() => setRatingsOpen(!ratingsOpen)}
						className="flex w-full items-center gap-2 text-left text-sm"
					>
						{season.rating.average !== null && <Stars value={season.rating.average} />}
						<span className="text-gold hover:underline">
							{season.rating.count === 0
								? "Rate this season"
								: `${season.rating.average?.toFixed(1)} · ${season.rating.count} rating${season.rating.count === 1 ? "" : "s"}`}
							{season.rating.mine ? " · yours " + `${season.rating.mine.stars / 2}★` : ""}
						</span>
						<span className="ml-auto text-muted" aria-hidden>
							{ratingsOpen ? "▴" : "▾"}
						</span>
					</button>
					{ratingsOpen && (
						<div className="mt-3">
							<RatingPanel
								target={{ targetType: "season", targetId: season.id }}
								summary={season.rating}
								members={members}
								meId={meId}
								onChanged={onRatingChanged}
								showSummary={false}
							/>
						</div>
					)}
				</div>
			)}

			<ListButtons
				target={{ targetType: "season", targetId: season.id }}
				listed={season.listed}
				onChanged={onRatingChanged}
			/>

			{season.myLogs.length > 0 && (
				<details className="text-sm">
					<summary className="cursor-pointer text-muted">Your season watches</summary>
					<History logs={season.myLogs} actions={actions} />
				</details>
			)}
		</Card>
	);
}

function Episode({
	episode,
	disabled,
	actions,
}: {
	episode: EpisodeDetail;
	disabled: boolean;
	actions: Actions;
}) {
	const target: WatchTarget = { targetType: "episode", targetId: episode.id };
	const label = `${episode.number}. ${episode.name ?? `Episode ${episode.number}`}`;
	return (
		<li className="flex items-center gap-3 py-1.5">
			<input
				type="checkbox"
				id={`ep-${episode.id}`}
				checked={episode.watched}
				disabled={disabled}
				onChange={() =>
					void (episode.watched
						? actions.unwatch(target, episode.myDated ? 1 : 0, label)
						: actions.watch(target))
				}
				className="size-5 shrink-0 accent-hero"
			/>
			<label htmlFor={`ep-${episode.id}`} className="min-w-0 flex-1 text-sm">
				<span className="line-clamp-1">{label}</span>
			</label>
			{episode.myCount > 1 && <span className="text-xs text-gold">×{episode.myCount}</span>}
			{episode.runtimeMin && (
				<span className="text-xs text-muted tabular-nums">{episode.runtimeMin}m</span>
			)}
		</li>
	);
}

const chip = (on: boolean) =>
	`inline-flex min-h-9 items-center gap-1 rounded-full border px-3 text-sm font-medium disabled:opacity-50 ${on ? "border-gold bg-gold/10 text-gold" : "border-line text-zinc-300 hover:border-zinc-500"}`;

/** Add to / remove from the group queue and your own list, or plan a party for it. */
function ListButtons({
	target,
	listed,
	onChanged,
}: {
	target: OpinionTarget;
	listed: Listed;
	onChanged: () => void;
}) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function toggle(list: "group" | "mine") {
		setBusy(true);
		setError(null);
		const itemId = listed[list];
		try {
			await (itemId === null
				? api("POST", "/lists/items", { list, ...target })
				: api("DELETE", `/lists/items/${itemId}`));
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "That didn't work");
		}
		setBusy(false);
		onChanged();
	}

	return (
		<div className="space-y-2">
			<div className="flex flex-wrap gap-2">
				<button
					type="button"
					disabled={busy}
					aria-pressed={listed.group !== null}
					onClick={() => void toggle("group")}
					className={chip(listed.group !== null)}
				>
					{listed.group !== null ? "✓ In the group queue" : "＋ Group queue"}
				</button>
				<button
					type="button"
					disabled={busy}
					aria-pressed={listed.mine !== null}
					onClick={() => void toggle("mine")}
					className={chip(listed.mine !== null)}
				>
					{listed.mine !== null ? "✓ On my list" : "＋ My list"}
				</button>
				<Link to={`/parties?new=${target.targetType}:${target.targetId}`} className={chip(false)}>
					🍿 Plan a party
				</Link>
			</div>
			<ErrorNote error={error} />
		</div>
	);
}
