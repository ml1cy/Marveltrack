import { Link } from "react-router";
import { useAuth } from "../auth.tsx";
import type { HomeSummary, Profile } from "../../shared/api.ts";
import { ActivityFeed } from "../components/activity.tsx";
import { InstallCard } from "../components/InstallCard.tsx";
import { ItemRow, formatDateTime, fromNow, itemLabel } from "../components/items.tsx";
import { Card, Heading, Pill, Spinner } from "../components/ui.tsx";
import { Poster, ProgressRing, formatHours } from "../components/watch.tsx";
import { useApi } from "../useApi.ts";

const sectionTitle = "text-sm font-semibold tracking-wide text-muted uppercase";

export function Home() {
	const { me } = useAuth();
	const { data: profile } = useApi<Profile>(me ? `/users/${me.username ?? me.id}` : null);
	const { data: home } = useApi<HomeSummary>("/home");
	const members = home?.members ?? null;
	const party = home?.nextParty ?? null;
	const poll = home?.openPolls[0] ?? null;

	return (
		<div className="space-y-4">
			<Heading sub="Who's seen what, together.">
				Hey {me?.displayName} {me?.emoji}
			</Heading>

			<InstallCard dismissible />

			<Card className="flex flex-wrap items-center gap-5">
				{profile ? (
					<>
						<ProgressRing percent={profile.stats.percent} />
						<div className="flex-1">
							<p className="font-display text-2xl tracking-wide uppercase">
								{profile.stats.watched} of {profile.stats.total} watched
							</p>
							<p className="text-sm text-muted">
								{formatHours(profile.stats.minutes)} in front of the screen
							</p>
						</div>
						<Link
							to="/catalog"
							className="w-full rounded-lg bg-hero px-4 py-2 text-center text-sm font-semibold hover:bg-hero-dark sm:w-auto"
						>
							Log a watch
						</Link>
					</>
				) : (
					<Spinner />
				)}
			</Card>

			{home && (
				<div className="grid gap-4 md:grid-cols-2">
					<Card className="space-y-3">
						<div className="flex items-center justify-between">
							<h2 className={sectionTitle}>Next watch party</h2>
							<Link to="/parties" className="text-sm text-gold hover:underline">
								All parties
							</Link>
						</div>
						{party ? (
							<Link
								to={`/parties#party-${party.id}`}
								className="flex gap-3 rounded-xl bg-panel-2 p-2 hover:ring-2 hover:ring-gold"
							>
								<Poster
									path={party.item.posterPath}
									name={itemLabel(party.item)}
									size="w92"
									className="w-12 shrink-0 rounded-md text-[8px] [&>span]:text-[9px]"
								/>
								<span className="min-w-0 space-y-0.5">
									<span className="block font-semibold">{itemLabel(party.item)}</span>
									<span className="block text-sm">
										{formatDateTime(party.scheduledAt)}{" "}
										<span className="text-muted">· {fromNow(party.scheduledAt)}</span>
									</span>
									<span className="block text-sm text-muted">
										{party.rsvps.filter((r) => r.status === "going").length} going
										{party.myRsvp ? ` · you: ${party.myRsvp}` : " · you haven't replied"}
									</span>
								</span>
							</Link>
						) : (
							<p className="text-sm text-muted">
								Nothing planned.{" "}
								<Link to="/parties?new=" className="text-gold underline">
									Plan one
								</Link>
							</p>
						)}
					</Card>

					<Card className="space-y-3">
						<div className="flex items-center justify-between">
							<h2 className={sectionTitle}>Open poll</h2>
							<Link to="/lists/polls" className="text-sm text-gold hover:underline">
								{home.openPolls.length > 1 ? `All ${home.openPolls.length} polls` : "Polls"}
							</Link>
						</div>
						{poll ? (
							<Link
								to="/lists/polls"
								className="block space-y-1 rounded-xl bg-panel-2 p-3 hover:ring-2 hover:ring-gold"
							>
								<span className="block font-semibold">{poll.question}</span>
								<span className="block text-sm text-muted">
									{poll.options.map((o) => itemLabel(o.item)).join(" · ")}
								</span>
								<span className="block text-sm">
									{poll.myVote === null ? (
										<span className="text-gold">You haven't voted yet →</span>
									) : (
										<span className="text-muted">You voted ✓</span>
									)}
									{poll.closesAt && (
										<span className="text-muted"> · closes {fromNow(poll.closesAt)}</span>
									)}
								</span>
							</Link>
						) : (
							<p className="text-sm text-muted">
								No open polls.{" "}
								<Link to="/lists/polls?new=1" className="text-gold underline">
									Start one
								</Link>
							</p>
						)}
					</Card>
				</div>
			)}

			{home && (
				<Card className="space-y-3">
					<div className="flex items-center justify-between">
						<h2 className={sectionTitle}>Group queue</h2>
						<Link to="/lists" className="text-sm text-gold hover:underline">
							{home.queueTotal > home.queue.length ? `See all ${home.queueTotal}` : "Open queue"}
						</Link>
					</div>
					{home.queue.length > 0 ? (
						<ol className="space-y-2">
							{home.queue.map((q, i) => (
								<li key={q.id} className="flex items-center gap-2">
									<span className="w-5 text-center text-xs font-bold text-zinc-400">{i + 1}</span>
									<div className="min-w-0 flex-1">
										<ItemRow item={q.item} members={home.members} />
									</div>
								</li>
							))}
						</ol>
					) : (
						<p className="text-sm text-muted">
							The queue is empty.{" "}
							<Link to="/lists" className="text-gold underline">
								Add something
							</Link>
						</p>
					)}
				</Card>
			)}

			<Card>
				<div className="mb-1 flex items-center justify-between">
					<h2 className={sectionTitle}>Activity</h2>
					<Link to="/activity" className="text-sm text-gold hover:underline">
						See all
					</Link>
				</div>
				<ActivityFeed limit={8} />
			</Card>

			<Card>
				<h2 className={`mb-3 ${sectionTitle}`}>The crew</h2>
				{members ? (
					<ul className="grid grid-cols-2 gap-2 sm:grid-cols-5">
						{members.map((m) => (
							<li key={m.id}>
								<Link
									to={`/u/${m.username ?? m.id}`}
									className="flex flex-col items-center gap-1 rounded-xl bg-panel-2 p-3 text-center hover:ring-2 hover:ring-gold"
								>
									<span className="text-4xl" aria-hidden>
										{m.emoji}
									</span>
									<span className="font-semibold">{m.displayName}</span>
									{m.claimed ? (
										m.role === "admin" ? (
											<Pill tone="gold">admin</Pill>
										) : (
											<Pill tone="green">joined</Pill>
										)
									) : (
										<Pill>not joined yet</Pill>
									)}
								</Link>
							</li>
						))}
					</ul>
				) : (
					<Spinner />
				)}
			</Card>

			{me?.role === "admin" && (
				<Card className="flex flex-wrap items-center justify-between gap-3">
					<div>
						<h2 className="font-semibold">Admin to-dos</h2>
						<p className="text-sm text-muted">Invite the crew and import the original list.</p>
					</div>
					<div className="flex gap-2">
						<Link
							to="/admin"
							className="rounded-lg bg-panel-2 px-4 py-2 text-sm font-semibold hover:bg-line"
						>
							Members
						</Link>
						<Link
							to="/admin/import"
							className="rounded-lg bg-hero px-4 py-2 text-sm font-semibold hover:bg-hero-dark"
						>
							Import review
						</Link>
					</div>
				</Card>
			)}
		</div>
	);
}
