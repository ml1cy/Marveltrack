import { useState } from "react";
import { Link } from "react-router";
import type {
	CatalogItem,
	HomeSummary,
	Onboarding,
	OnboardingStep,
	Profile,
} from "../../shared/api.ts";
import { ONBOARDING_STEPS, RATE_GOAL } from "../../shared/api.ts";
import { api, send, tmdbImage } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { ActivityFeed } from "../components/activity.tsx";
import { InstallCard } from "../components/InstallCard.tsx";
import { NotifyCard } from "../components/Notifications.tsx";
import { NoGroup } from "../components/groups.tsx";
import { ReviewBanner, isReviewSeason } from "../components/ReviewBanner.tsx";
import { formatDateTime, fromNow, itemKey, itemLabel } from "../components/items.tsx";
import {
	Card,
	ErrorNote,
	RowGroup,
	RowIcon,
	SectionTitle,
	Spinner,
	rowClass,
} from "../components/ui.tsx";
import { KIND_LABEL, Poster, ProgressRing, Segmented, formatHours } from "../components/watch.tsx";
import { ORDERS, ORDER_KEY, useStored } from "../stored.ts";
import type { Order } from "../stored.ts";
import { useApi } from "../useApi.ts";
import { haptic } from "../platform.ts";

const ORDER_LABEL: Record<Order, string> = { release: "Release", chrono: "Timeline" };

const sectionTitle = "text-base font-semibold";
const linkClass = "text-sm font-semibold text-gold hover:underline";

export function Home() {
	const { me, group } = useAuth();
	const profilePath = me ? `/users/${me.username ?? me.id}` : null;
	const { data: profile, reload: reloadProfile } = useApi<Profile>(profilePath);
	const { data: home, reload } = useApi<HomeSummary>("/home");
	const refresh = () => {
		reload();
		reloadProfile();
	};

	return (
		<div className="space-y-5">
			<header className="flex items-center gap-4">
				<div className="min-w-0 flex-1">
					<h1 className="font-display text-4xl leading-none tracking-wide uppercase">
						Hey {me?.displayName} <span aria-hidden>{me?.emoji}</span>
					</h1>
					<p className="mt-1.5 text-sm text-muted">
						{profile ? (
							<>
								<span className="font-semibold text-zinc-100">
									{profile.stats.watched} of {profile.stats.total}
								</span>{" "}
								watched · {formatHours(profile.stats.minutes)} in front of the screen
							</>
						) : (
							"Who's seen what, together."
						)}
					</p>
				</div>
				{profile && (
					<Link to={`/u/${me?.username ?? me?.id}`}>
						<ProgressRing percent={profile.stats.percent} size={64}>
							<span className="font-display text-lg">
								{Math.round(profile.stats.percent)}%
								<span className="sr-only"> watched: your profile</span>
							</span>
						</ProgressRing>
					</Link>
				)}
			</header>

			{/* Before anything else: without a group, finding one is the next step. */}
			{home && !group && <NoGroup level="h2" />}

			{me && isReviewSeason() && <ReviewBanner member={me} isMe />}

			{home ? (
				<>
					<UpNext home={home} onLogged={refresh} />
					{group && <CrewGlance home={home} groupName={group.name} groupEmoji={group.emoji} />}
					<GetStarted onboarding={home.onboarding} onChange={reload} />
				</>
			) : (
				<Spinner />
			)}

			<InstallCard dismissible />
			<NotifyCard />

			{group && (
				<section aria-labelledby="latest">
					<SectionTitle
						id="latest"
						action={
							<Link to="/activity" className={linkClass}>
								See all
							</Link>
						}
					>
						Latest from {group.name}
					</SectionTitle>
					<Card className="py-1">
						<ActivityFeed limit={5} />
					</Card>
				</section>
			)}
		</div>
	);
}

// ---------- Up next ----------

function UpNext({ home, onLogged }: { home: HomeSummary; onLogged: () => void }) {
	const [order, setOrder] = useStored<Order>(ORDER_KEY, "release", ORDERS);
	const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [logged, setLogged] = useState<CatalogItem | null>(null);

	const sorted = [...home.unseen].sort((a, b) =>
		order === "chrono"
			? a.chronoOrder - b.chronoOrder ||
				a.releaseOrder - b.releaseOrder ||
				(a.seasonNumber ?? 0) - (b.seasonNumber ?? 0)
			: a.releaseOrder - b.releaseOrder || (a.seasonNumber ?? 0) - (b.seasonNumber ?? 0),
	);
	const queue = sorted.filter((i) => !skipped.has(itemKey(i)));
	const next = queue[0] ?? sorted[0];
	const then = queue.slice(1, 5);
	const seenBy = next ? home.members.filter((m) => next.seenBy.includes(m.id)) : [];

	async function watched(item: CatalogItem) {
		setBusy(true);
		setError(null);
		try {
			await api("POST", "/watch", { targetType: item.targetType, targetId: item.targetId });
			haptic();
			setLogged(item);
			onLogged();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't log that");
		} finally {
			setBusy(false);
		}
	}

	const backdrop = next ? tmdbImage(next.posterPath, "w342") : null;
	return (
		<section
			aria-labelledby="up-next"
			className="relative isolate overflow-hidden rounded-2xl border border-line bg-panel"
		>
			{backdrop && (
				<img
					src={backdrop}
					alt=""
					className="absolute inset-0 -z-10 size-full scale-125 object-cover opacity-35 blur-2xl"
				/>
			)}
			<div className="absolute inset-0 -z-10 bg-gradient-to-r from-ink/95 via-ink/80 to-ink/60" />
			<div className="space-y-4 p-4">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h2 id="up-next" className={sectionTitle}>
						Up next for you
					</h2>
					<Segmented<Order>
						label="Order"
						value={order}
						options={ORDERS.map((o) => ({ value: o, label: ORDER_LABEL[o] }))}
						onChange={setOrder}
					/>
				</div>

				{logged && (
					<p role="status" className="rounded-lg bg-emerald-500/15 px-3 py-2 text-sm">
						Logged {itemLabel(logged)}.{" "}
						<Link to={`/t/${logged.slug}`} className="font-semibold text-gold underline">
							Rate it
						</Link>
					</p>
				)}

				{next ? (
					<div className="flex gap-4">
						<Link
							to={`/t/${next.slug}`}
							className="w-28 shrink-0 sm:w-36"
							tabIndex={-1}
							aria-hidden
						>
							<Poster
								path={next.posterPath}
								name={itemLabel(next)}
								size="w342"
								className="shadow-xl shadow-black/50"
							/>
						</Link>
						<div className="flex min-w-0 flex-1 flex-col">
							<Link
								to={`/t/${next.slug}`}
								className="font-display text-3xl leading-none tracking-wide uppercase hover:underline sm:text-4xl"
							>
								{next.name}
							</Link>
							<p className="mt-1 text-sm text-muted">
								{[
									next.seasonNumber === null ? null : `Season ${next.seasonNumber}`,
									next.year,
									next.seasonNumber === null ? KIND_LABEL[next.kind] : null,
									next.franchise,
								]
									.filter(Boolean)
									.join(" · ")}
							</p>
							<p className="mt-2 text-sm">
								{seenBy.length === 0 ? (
									<span className="text-muted">Nobody in the crew has seen it yet.</span>
								) : (
									<>
										<span aria-hidden>{seenBy.map((m) => m.emoji).join(" ")}</span>
										<span className="text-muted">
											{" "}
											{seenBy.length === 1
												? `${seenBy[0]?.displayName} has seen it`
												: `${seenBy.length} of the crew have seen it`}
										</span>
									</>
								)}
							</p>
							<div className="mt-auto flex flex-wrap gap-2 pt-3">
								<button
									type="button"
									disabled={busy}
									onClick={() => void watched(next)}
									className="min-h-10 rounded-lg bg-hero px-4 text-sm font-semibold text-white hover:bg-hero-dark disabled:opacity-60"
								>
									{busy ? "Logging…" : "I've watched it"}
								</button>
								{queue.length > 1 && (
									<button
										type="button"
										onClick={() => setSkipped((s) => new Set(s).add(itemKey(next)))}
										className="min-h-10 rounded-lg border border-line bg-ink/60 px-4 text-sm font-semibold hover:border-zinc-500"
									>
										Not now
									</button>
								)}
							</div>
						</div>
					</div>
				) : (
					<div className="space-y-1">
						<p className="font-display text-3xl tracking-wide uppercase">
							You've seen everything that's out
						</p>
						{home.upcoming ? (
							<p className="text-sm text-muted">
								Next up: {home.upcoming.name}
								{home.upcoming.releaseDate
									? `, ${releaseCountdown(home.upcoming.releaseDate)}`
									: ""}
								.
							</p>
						) : (
							<p className="text-sm text-muted">Time for a rewatch.</p>
						)}
					</div>
				)}
				<ErrorNote error={error} />

				{then.length > 0 && (
					<div>
						<h3 className="mb-2 text-sm text-muted">After that</h3>
						<ul className="grid grid-cols-4 gap-2 sm:grid-cols-8">
							{then.map((i) => (
								<li key={itemKey(i)}>
									<Link to={`/t/${i.slug}`} className="block">
										<Poster path={i.posterPath} name={itemLabel(i)} size="w92" />
										<span className="mt-1 block truncate text-xs text-muted">{itemLabel(i)}</span>
									</Link>
								</li>
							))}
						</ul>
					</div>
				)}
				<p className="text-sm">
					<Link to="/catch-up" className="text-gold hover:underline">
						Seen some of these already? Catch up
					</Link>
				</p>
			</div>
		</section>
	);
}

function releaseCountdown(date: string): string {
	const days = Math.round((new Date(`${date}T12:00:00`).getTime() - Date.now()) / 86_400_000);
	if (days <= 0) {
		return "out now";
	}
	return days === 1 ? "out tomorrow" : `out in ${days} days`;
}

// ---------- Get started ----------

const STEP_TEXT: Record<OnboardingStep, { label: string; to: (me: number) => string }> = {
	catch_up: { label: "Tick off everything else you've seen", to: () => "/catch-up" },
	rate: {
		label: `Rate ${RATE_GOAL} things you've watched`,
		to: (me) => `/catalog?seen=seen:${me}`,
	},
	tiers: { label: "Start your tier list", to: () => "/tiers" },
	list: { label: "Add something you want to watch", to: () => "/lists" },
	quiz: { label: "Play a quiz with the crew", to: () => "/quiz" },
};

function GetStarted({ onboarding, onChange }: { onboarding: Onboarding; onChange: () => void }) {
	const { me } = useAuth();
	const doneCount = ONBOARDING_STEPS.filter((s) => onboarding.done[s]).length;
	if (!me || onboarding.hidden || doneCount === ONBOARDING_STEPS.length) {
		return null;
	}
	return (
		<Card className="space-y-3">
			<div className="flex items-center justify-between gap-3">
				<h2 className={sectionTitle}>
					Get started{" "}
					<span className="font-normal text-muted">
						{doneCount} of {ONBOARDING_STEPS.length}
					</span>
				</h2>
				<button
					type="button"
					onClick={() => void send("PUT", "/onboarding", { hidden: true }).then(onChange)}
					className="rounded-lg px-2 py-1 text-sm text-muted hover:text-white"
				>
					Hide
				</button>
			</div>
			<ul className="divide-y divide-line">
				{ONBOARDING_STEPS.map((s) => {
					const done = onboarding.done[s];
					const text = STEP_TEXT[s];
					return (
						<li key={s}>
							<Link to={text.to(me.id)} className="flex items-center gap-3 py-2.5 hover:text-gold">
								<span
									aria-hidden
									className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${done ? "bg-emerald-500 text-ink" : "border border-zinc-600"}`}
								>
									{done ? "✓" : ""}
								</span>
								<span className={`flex-1 text-sm ${done ? "text-muted line-through" : ""}`}>
									{text.label}
									{s === "rate" && !done && onboarding.rated > 0 && (
										<span className="text-muted">
											{" "}
											({onboarding.rated} of {RATE_GOAL})
										</span>
									)}
									<span className="sr-only">{done ? " (done)" : ""}</span>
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
	);
}

// ---------- With the crew: the one thing that needs you, and the way to the Crew tab ----------

function CrewGlance({
	home,
	groupName,
	groupEmoji,
}: {
	home: HomeSummary;
	groupName: string;
	groupEmoji: string;
}) {
	const party = home.nextParty;
	const poll = home.openPolls.find((p) => p.myVote === null) ?? null;
	const rows: Array<{
		key: string;
		to: string;
		icon: string;
		title: string;
		detail: string;
		cta?: string;
	}> = [];
	if (party) {
		rows.push({
			key: "party",
			to: `/parties#party-${party.id}`,
			icon: "🍿",
			title: itemLabel(party.item),
			detail: `Watch party ${fromNow(party.scheduledAt)} · ${formatDateTime(party.scheduledAt)}`,
			cta: party.myRsvp ? undefined : "Reply",
		});
	}
	if (poll) {
		rows.push({
			key: "poll",
			to: "/lists/polls",
			icon: "🗳️",
			title: poll.question,
			detail: poll.closesAt
				? `Poll · closes ${fromNow(poll.closesAt)}`
				: "Poll · you haven't voted",
			cta: "Vote",
		});
	}
	if (rows.length === 0 && home.queue[0]) {
		const next = home.queue[0];
		rows.push({
			key: "queue",
			to: "/lists",
			icon: "📋",
			title: itemLabel(next.item),
			detail: `Top of the queue · ${home.queueTotal} lined up`,
		});
	}
	return (
		<section aria-labelledby="with-crew">
			<SectionTitle
				id="with-crew"
				action={
					<Link to="/crew" className={linkClass}>
						Open Crew
					</Link>
				}
			>
				<span aria-hidden>{groupEmoji}</span> With {groupName}
			</SectionTitle>
			{rows.length > 0 ? (
				<RowGroup>
					{rows.map((r) => (
						<li key={r.key}>
							<Link to={r.to} className={rowClass}>
								<RowIcon>{r.icon}</RowIcon>
								<span className="min-w-0 flex-1">
									<span className="block truncate font-medium">{r.title}</span>
									<span className="block truncate text-sm text-muted">{r.detail}</span>
								</span>
								{r.cta && (
									<span className="shrink-0 rounded-lg bg-hero px-3 py-1.5 text-sm font-semibold text-white">
										{r.cta}
									</span>
								)}
							</Link>
						</li>
					))}
				</RowGroup>
			) : (
				<Card className="flex flex-wrap items-center gap-3">
					<p className="min-w-48 flex-1 text-sm text-muted">
						Nothing planned. Get picks for tonight, or plan a movie night.
					</p>
					<Link
						to="/lists/pick"
						className="inline-flex min-h-10 items-center rounded-lg bg-hero px-4 text-sm font-semibold text-white hover:bg-hero-dark"
					>
						🎲 What should we watch?
					</Link>
				</Card>
			)}
		</section>
	);
}
