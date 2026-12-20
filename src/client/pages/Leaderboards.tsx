import { useEffect, useRef } from "react";
import { Link, useSearchParams } from "react-router";
import type { Franchise, Leaderboards, Member, Period, RatedItem } from "../../shared/api.ts";
import { FRANCHISES, isFranchise, isPeriod } from "../../shared/api.ts";
import { badgeByKey } from "../../shared/badges.ts";
import { useAuth } from "../auth.tsx";
import { itemLabel } from "../components/items.tsx";
import { Stars } from "../components/rating.tsx";
import { Card, ErrorNote, Heading, Spinner, fieldClass } from "../components/ui.tsx";
import { Poster, Segmented, formatHours, profilePath } from "../components/watch.tsx";
import { useApi } from "../useApi.ts";

const TABS = ["watched", "hours", "badges", "ratings", "quiz"] as const;
type Tab = (typeof TABS)[number];
const isTab = (v: unknown): v is Tab => TABS.some((t) => t === v);
const TAB_LABEL: Record<Tab, string> = {
	watched: "Most watched",
	hours: "Hours",
	badges: "Badges",
	ratings: "Ratings",
	quiz: "Quiz",
};
const PERIOD_LABEL: Record<Period, string> = {
	all: "All time",
	year: "This year",
	month: "This month",
};

const MEDALS = ["🥇", "🥈", "🥉"];

/** Standard competition ranking over rows sorted best first: ties share a place ("1, 1, 3"). */
function ranks(keys: Array<string>): Array<number> {
	return keys.map((k) => keys.indexOf(k) + 1);
}

/** Pairs each row with its member, dropping rows for unknown members. */
function withMembers<T extends { userId: number }>(rows: Array<T>, members: Array<Member>) {
	const byId = new Map(members.map((m) => [m.id, m]));
	return rows.flatMap((r) => {
		const member = byId.get(r.userId);
		return member ? [{ ...r, member }] : [];
	});
}

/** A place on the board; null for members with nothing to show yet (no medal for zero). */
function Place({ rank }: { rank: number | null }) {
	return (
		<span className="w-7 shrink-0 text-center font-display text-xl text-muted tabular-nums">
			{rank === null ? (
				<span aria-label="Unranked">–</span>
			) : rank <= 3 ? (
				<span aria-label={`Place ${rank}`}>{MEDALS[rank - 1]}</span>
			) : (
				<span className="text-zinc-100">{rank}</span>
			)}
		</span>
	);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Row({
	rank,
	member,
	isMe,
	children,
	value,
	bar,
}: {
	rank: number | null;
	member: Member;
	isMe: boolean;
	children?: React.ReactNode;
	value: React.ReactNode;
	bar?: number;
}) {
	return (
		<li
			className={`flex items-center gap-3 rounded-xl p-2 ${isMe ? "bg-hero/10 ring-1 ring-hero/40" : "bg-panel-2"}`}
		>
			<Place rank={rank} />
			<Link to={profilePath(member)} className="flex min-w-0 flex-1 items-center gap-2">
				<span className="text-2xl" aria-hidden>
					{member.emoji}
				</span>
				<span className="min-w-0 flex-1">
					<span className="block truncate font-semibold">
						{member.displayName}
						{isMe && <span className="text-xs font-normal text-muted"> (you)</span>}
					</span>
					{children && <span className="block text-xs text-muted">{children}</span>}
					{bar !== undefined && (
						<span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-ink" aria-hidden>
							<span
								className="block h-full rounded-full bg-hero"
								style={{ width: `${Math.max(0, Math.min(100, bar))}%` }}
							/>
						</span>
					)}
				</span>
			</Link>
			<span className="shrink-0 text-right font-display text-2xl tabular-nums">{value}</span>
		</li>
	);
}

function Empty({ children }: { children: React.ReactNode }) {
	return <p className="py-6 text-center text-sm text-muted">{children}</p>;
}

function WatchedBoard({ data, meId }: { data: Leaderboards; meId: number | undefined }) {
	const rows = withMembers(data.watched, data.members);
	const all = data.period === "all";
	if (!all && rows.every((r) => r.watched === 0 && r.episodes === 0)) {
		return (
			<Empty>No dated watches {data.period === "year" ? "this year" : "this month"} yet.</Empty>
		);
	}
	const place = ranks(rows.map((r) => `${r.watched}:${r.episodes}`));
	return (
		<ol className="space-y-2">
			{rows.map((r, i) => (
				<Row
					key={r.userId}
					rank={r.watched + r.episodes > 0 ? (place[i] ?? i + 1) : null}
					member={r.member}
					isMe={r.userId === meId}
					bar={all ? (r.percent ?? 0) : undefined}
					value={all ? `${r.percent ?? 0}%` : r.watched}
				>
					{all
						? `${r.watched} of ${r.total ?? 0} watched`
						: plural(r.watched, "watch", "watches") +
							(r.episodes ? ` + ${plural(r.episodes, "episode")}` : "")}
				</Row>
			))}
		</ol>
	);
}

function HoursBoard({ data, meId }: { data: Leaderboards; meId: number | undefined }) {
	const rows = withMembers(data.hours, data.members);
	if (rows.every((r) => r.minutes === 0)) {
		return <Empty>No hours logged {data.period === "all" ? "yet" : "in this period"}.</Empty>;
	}
	const top = Math.max(1, ...rows.map((r) => r.minutes));
	const place = ranks(rows.map((r) => `${r.minutes}:${r.firstWatchMinutes ?? 0}`));
	return (
		<ol className="space-y-2">
			{rows.map((r, i) => (
				<Row
					key={r.userId}
					rank={r.minutes > 0 ? (place[i] ?? i + 1) : null}
					member={r.member}
					isMe={r.userId === meId}
					bar={(r.minutes / top) * 100}
					value={formatHours(r.minutes)}
				>
					{r.firstWatchMinutes !== null && `${formatHours(r.firstWatchMinutes)} first watches`}
				</Row>
			))}
		</ol>
	);
}

function BadgesBoard({ data, meId }: { data: Leaderboards; meId: number | undefined }) {
	const rows = withMembers(data.badges, data.members);
	const place = ranks(rows.map((r) => `${r.badges}:${r.current}:${r.longest}`));
	return (
		<ol className="space-y-2">
			{rows.map((r, i) => (
				<Row
					key={r.userId}
					rank={r.badges + r.longest > 0 ? (place[i] ?? i + 1) : null}
					member={r.member}
					isMe={r.userId === meId}
					value={r.badges}
				>
					<span aria-label="Recent badges">
						{r.recent.map((k) => badgeByKey(k)?.icon ?? "").join(" ") || "No badges yet"}
					</span>
					{(r.current > 0 || r.longest > 0) && (
						<>
							{" · "}🔥 {plural(r.current, "week")}
							{r.longest > r.current && ` (best ${r.longest})`}
						</>
					)}
				</Row>
			))}
		</ol>
	);
}

function QuizBoard({ data, meId }: { data: Leaderboards; meId: number | undefined }) {
	const rows = withMembers(data.quiz, data.members);
	if (rows.every((r) => r.games === 0)) {
		return (
			<Empty>
				No quiz games {data.period === "all" ? "yet" : "in this period"}.{" "}
				<Link to="/quiz" className="text-gold underline">
					Start one →
				</Link>
			</Empty>
		);
	}
	const place = ranks(rows.map((r) => `${r.wins}:${r.winRate ?? -1}:${r.points}`));
	return (
		<ol className="space-y-2">
			{rows.map((r, i) => (
				<Row
					key={r.userId}
					rank={r.games > 0 ? (place[i] ?? i + 1) : null}
					member={r.member}
					isMe={r.userId === meId}
					value={<span aria-label={plural(r.wins, "win")}>{r.wins}</span>}
				>
					{r.games === 0
						? "Hasn't played yet"
						: `${plural(r.games, "game")} · ${r.winRate ?? 0}% won · best ${r.best.toLocaleString()} · ${r.accuracy ?? 0}% right`}
				</Row>
			))}
		</ol>
	);
}

function RatedList({
	title,
	items,
	metric,
}: {
	title: string;
	items: Array<RatedItem>;
	metric: "average" | "spread";
}) {
	return (
		<Card>
			<h2 className="mb-3 text-sm font-semibold tracking-wide text-muted uppercase">{title}</h2>
			{items.length === 0 ? (
				<p className="text-sm text-muted">Not enough ratings yet.</p>
			) : (
				<ol className="space-y-2">
					{items.map((it, i) => (
						<li key={`${it.targetType}:${it.targetId}`}>
							<Link
								to={`/t/${it.slug}`}
								className="flex items-center gap-3 rounded-lg p-1 hover:bg-panel-2"
							>
								<span className="w-5 text-center text-xs font-bold text-zinc-400">{i + 1}</span>
								<Poster
									path={it.posterPath}
									name={itemLabel(it)}
									size="w92"
									className="w-9 shrink-0 rounded text-[6px] [&>span]:text-[7px]"
								/>
								<span className="min-w-0 flex-1">
									<span className="block truncate text-sm font-medium">{itemLabel(it)}</span>
									<span className="block text-xs text-muted">
										{plural(it.count, "rating")}
										{metric === "spread" && ` · avg ${it.average.toFixed(1)}★`}
									</span>
								</span>
								{metric === "average" ? (
									<span className="flex shrink-0 flex-col items-end">
										<Stars value={it.average} className="text-sm" />
										<span className="text-xs text-muted tabular-nums">{it.average.toFixed(2)}</span>
									</span>
								) : (
									<span className="shrink-0 text-right text-sm tabular-nums">
										±{it.spread.toFixed(1)}★
									</span>
								)}
							</Link>
						</li>
					))}
				</ol>
			)}
		</Card>
	);
}

function RatingsBoard({ data }: { data: Leaderboards }) {
	return (
		<div className="space-y-4">
			<p className="text-sm text-muted">
				Group averages, from titles and seasons with at least {data.minRatings} ratings. Ratings
				aren't dated, so the time filter doesn't apply here.
			</p>
			<div className="grid gap-4 md:grid-cols-2">
				<RatedList title="Highest rated" items={data.ratings.highest} metric="average" />
				<RatedList title="Lowest rated" items={data.ratings.lowest} metric="average" />
			</div>
			<RatedList title="Most divisive" items={data.ratings.divisive} metric="spread" />
		</div>
	);
}

export function LeaderboardsPage() {
	const { me } = useAuth();
	const [params, setParams] = useSearchParams();
	const tabParam = params.get("tab");
	const tab: Tab = isTab(tabParam) ? tabParam : "watched";
	const periodParam = params.get("period");
	const period: Period = isPeriod(periodParam) ? periodParam : "all";
	const franchiseParam = params.get("franchise");
	const franchise: Franchise | null = isFranchise(franchiseParam) ? franchiseParam : null;
	const tabsRef = useRef<HTMLElement>(null);
	// On phones the tab row scrolls sideways: keep the open tab in view.
	useEffect(() => {
		tabsRef.current
			?.querySelector('[aria-current="page"]')
			?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [tab]);

	const query = new URLSearchParams({ period });
	if (franchise) {
		query.set("franchise", franchise);
	}
	const { data, error } = useApi<Leaderboards>(`/leaderboards?${query.toString()}`);

	function update(changes: Record<string, string | null>) {
		const next = new URLSearchParams(params);
		for (const [k, v] of Object.entries(changes)) {
			if (v === null) {
				next.delete(k);
			} else {
				next.set(k, v);
			}
		}
		setParams(next, { replace: true });
	}

	const showFilters = tab === "watched" || tab === "hours" || tab === "quiz";

	return (
		<div className="space-y-4">
			<Heading
				sub={
					<>
						Who's winning the Multiverse.{" "}
						<Link to="/tiers" className="text-gold underline">
							Tier lists →
						</Link>
					</>
				}
			>
				Leaderboards
			</Heading>

			<nav
				ref={tabsRef}
				aria-label="Leaderboards"
				className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-panel p-1"
			>
				{TABS.map((t) => (
					<button
						key={t}
						type="button"
						aria-current={tab === t ? "page" : undefined}
						onClick={() => update({ tab: t === "watched" ? null : t })}
						className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap ${tab === t ? "bg-hero text-white" : "text-muted hover:text-white"}`}
					>
						{TAB_LABEL[t]}
					</button>
				))}
			</nav>

			{showFilters && (
				<div className="flex flex-wrap items-center gap-2">
					<Segmented<Period>
						label="Time period"
						value={period}
						options={(["all", "year", "month"] as const).map((p) => ({
							value: p,
							label: PERIOD_LABEL[p],
						}))}
						onChange={(p) => update({ period: p === "all" ? null : p })}
					/>
					{tab !== "quiz" && (
						<label className="flex items-center gap-2 text-sm text-muted">
							<span className="sr-only">Franchise</span>
							<select
								className={fieldClass}
								value={franchise ?? ""}
								onChange={(e) => update({ franchise: e.target.value || null })}
							>
								<option value="">All franchises</option>
								{FRANCHISES.map((f) => (
									<option key={f} value={f}>
										{f}
									</option>
								))}
							</select>
						</label>
					)}
				</div>
			)}
			{showFilters && tab !== "quiz" && period !== "all" && (
				<p className="text-xs text-muted">Only watches with a date count toward time filters.</p>
			)}

			<ErrorNote error={error} />
			{!data && !error && <Spinner />}
			{data && (
				<>
					{tab === "watched" && <WatchedBoard data={data} meId={me?.id} />}
					{tab === "hours" && <HoursBoard data={data} meId={me?.id} />}
					{tab === "badges" && <BadgesBoard data={data} meId={me?.id} />}
					{tab === "ratings" && <RatingsBoard data={data} />}
					{tab === "quiz" && <QuizBoard data={data} meId={me?.id} />}
				</>
			)}
		</div>
	);
}
