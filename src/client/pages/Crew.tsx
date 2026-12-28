// The Crew tab: everything you do with your active group, on one page. What's coming up (a party,
// a poll waiting on your vote, a quiz lobby), then every group page with a line saying what's in it.
import { useState } from "react";
import { Link } from "react-router";
import type { HomeSummary, Member } from "../../shared/api.ts";
import type { QuizHub } from "../../shared/quiz.ts";
import { tmdbImage } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { useChatLive } from "../chat/live.tsx";
import { NoGroup } from "../components/groups.tsx";
import { formatDateTime, fromNow, itemLabel } from "../components/items.tsx";
import { Heading, LinkRow, RowGroup, SectionTitle, Spinner } from "../components/ui.tsx";
import { useApi } from "../useApi.ts";
import { Avatar, usePresence } from "../presence.tsx";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Badge({ children }: { children: string }) {
	return (
		<span className="rounded-full bg-hero px-2 text-xs leading-5 font-bold text-white">
			{children}
		</span>
	);
}

export function CrewHub() {
	const { group, me } = useAuth();
	const { data: home } = useApi<HomeSummary>(group ? "/home" : null);
	const { data: quiz } = useApi<QuizHub>(group ? "/quiz" : null);
	const { inbox } = useChatLive();
	const [year] = useState(() => new Date().getFullYear());
	if (!group) {
		return <NoGroup />;
	}
	const party = home?.nextParty ?? null;
	const polls = home?.openPolls ?? [];
	const unvoted = polls.filter((p) => p.myVote === null).length;
	const lobbies = quiz?.lobbies.filter((l) => l.status === "lobby") ?? [];
	const roomUnread = inbox?.groups.find((g) => g.id === group.id)?.unread ?? 0;

	return (
		<div className="space-y-6">
			<Heading
				sub={
					home
						? `${plural(home.members.length, "person", "people")} · ${group.role === "admin" ? "you run it" : "member"}`
						: undefined
				}
			>
				<span aria-hidden>{group.emoji}</span> {group.name}
			</Heading>

			{!home ? (
				<Spinner />
			) : (
				<>
					{(party || unvoted > 0 || lobbies.length > 0) && (
						<section aria-labelledby="coming-up">
							<SectionTitle id="coming-up">Coming up</SectionTitle>
							<div className="space-y-2">
								{lobbies.map((l) => (
									<Link
										key={l.code}
										to={`/quiz/${l.code}`}
										className="flex items-center gap-3 rounded-2xl border border-gold/40 bg-gold/10 p-3 hover:border-gold"
									>
										<span aria-hidden className="text-3xl">
											🧠
										</span>
										<span className="min-w-0 flex-1">
											<span className="block font-semibold">A quiz is waiting for players</span>
											<span className="block text-sm text-zinc-300">
												{plural(l.players.length, "player")} in game {l.code}
											</span>
										</span>
										<span className="rounded-lg bg-gold px-3 py-1.5 text-sm font-bold text-ink">
											Join
										</span>
									</Link>
								))}
								{party && <PartyCard party={party} />}
								{unvoted > 0 && polls[0] && (
									<Link
										to="/lists/polls"
										className="block rounded-2xl border border-line bg-panel p-3 hover:border-zinc-500"
									>
										<span className="block text-sm text-muted">
											{unvoted === 1
												? "A poll is waiting for your vote"
												: `${unvoted} polls are waiting for your vote`}
										</span>
										<span className="block font-semibold">
											{(polls.find((p) => p.myVote === null) ?? polls[0]).question}
										</span>
									</Link>
								)}
							</div>
						</section>
					)}

					<section aria-labelledby="decide">
						<SectionTitle id="decide">Decide what to watch</SectionTitle>
						<RowGroup>
							<LinkRow
								to="/lists/pick"
								icon="🎲"
								tone="gold"
								title="What should we watch?"
								detail="Picks for whoever's watching tonight"
							/>
							<LinkRow
								to="/lists"
								icon="📋"
								title="Watch queue"
								detail={
									home.queueTotal
										? `${plural(home.queueTotal, "thing")} lined up`
										: "Nothing lined up yet"
								}
							/>
							<LinkRow
								to="/lists/polls"
								icon="🗳️"
								title="Polls"
								detail={
									polls.length
										? `${plural(polls.length, "open poll")}`
										: "Let everyone vote on what's next"
								}
								badge={unvoted > 0 ? <Badge>{`${unvoted} to vote`}</Badge> : undefined}
							/>
							<LinkRow
								to="/parties"
								icon="🍿"
								title="Watch parties"
								detail={
									party
										? `Next: ${formatDateTime(party.scheduledAt)}`
										: "Plan a night, RSVP, log it for everyone"
								}
							/>
						</RowGroup>
					</section>

					<section aria-labelledby="compete">
						<SectionTitle id="compete">Play and compete</SectionTitle>
						<RowGroup>
							<LinkRow
								to="/quiz"
								icon="🧠"
								title="Quiz"
								detail={
									lobbies.length
										? `${plural(lobbies.length, "game")} waiting for players`
										: "Live trivia: 1v1, teams or everyone"
								}
							/>
							<LinkRow
								to="/leaderboards"
								icon="🏆"
								title="Leaderboards"
								detail="Most watched, hours, badges, ratings"
							/>
							<LinkRow
								to="/tiers/group"
								icon="🏅"
								title="Tier lists"
								detail="The group average, and everyone's own lists"
							/>
						</RowGroup>
					</section>

					<section aria-labelledby="keep-up">
						<SectionTitle id="keep-up">Keep up</SectionTitle>
						<RowGroup>
							<LinkRow
								to="/chat"
								icon="💬"
								title="Group chat"
								detail={
									roomUnread ? `${plural(roomUnread, "new message")}` : `The ${group.name} room`
								}
								badge={
									roomUnread > 0 ? (
										<Badge>{roomUnread > 99 ? "99+" : String(roomUnread)}</Badge>
									) : undefined
								}
							/>
							<LinkRow
								to="/activity"
								icon="📰"
								title="Activity"
								detail="What everyone's been watching"
							/>
							<LinkRow
								to={`/review/${year}`}
								icon="📅"
								title={`${year} in review`}
								detail="The crew's year: totals and awards"
							/>
						</RowGroup>
					</section>

					<People
						members={home.members}
						meId={me?.id ?? 0}
						groupId={group.id}
						runs={group.role === "admin"}
					/>
				</>
			)}
		</div>
	);
}

function PartyCard({ party }: { party: NonNullable<HomeSummary["nextParty"]> }) {
	const poster = tmdbImage(party.item.posterPath, "w92");
	const going = party.rsvps.filter((r) => r.status === "going").length;
	return (
		<Link
			to={`/parties#party-${party.id}`}
			className="flex items-center gap-3 rounded-2xl border border-line bg-panel p-3 hover:border-zinc-500"
		>
			{poster ? (
				<img src={poster} alt="" className="h-16 w-11 shrink-0 rounded-md object-cover" />
			) : (
				<span
					aria-hidden
					className="grid h-16 w-11 shrink-0 place-items-center rounded-md bg-panel-2 text-2xl"
				>
					🍿
				</span>
			)}
			<span className="min-w-0 flex-1">
				<span className="block text-sm text-muted">Watch party · {fromNow(party.scheduledAt)}</span>
				<span className="block truncate font-semibold">{itemLabel(party.item)}</span>
				<span className="block text-sm">
					{formatDateTime(party.scheduledAt)} · {going} going
				</span>
			</span>
			{!party.myRsvp && (
				<span className="shrink-0 rounded-lg bg-hero px-3 py-1.5 text-sm font-semibold text-white">
					Reply
				</span>
			)}
		</Link>
	);
}

function People({
	members,
	meId,
	groupId,
	runs,
}: {
	members: Array<Member>;
	meId: number;
	groupId: number;
	runs: boolean;
}) {
	const { people } = usePresence();
	const online = members.filter((m) => m.id !== meId && people.get(m.id)?.online).length;
	// Who's on right now first, then the rest in their usual order.
	const sorted = [...members].sort(
		(a, b) => Number(Boolean(people.get(b.id)?.online)) - Number(Boolean(people.get(a.id)?.online)),
	);
	return (
		<section aria-labelledby="people">
			<SectionTitle
				id="people"
				action={
					<Link
						to={`/groups/${groupId}`}
						className="text-sm font-semibold text-gold hover:underline"
					>
						{runs ? "Invite & manage" : "Group page"}
					</Link>
				}
			>
				People
				{online > 0 && (
					<span className="ml-2 text-sm font-normal text-emerald-300">{online} online</span>
				)}
			</SectionTitle>
			<ul className="flex flex-wrap gap-2">
				{sorted.map((m) => (
					<li key={m.id}>
						<Link
							to={`/u/${m.username ?? m.id}`}
							className="flex min-h-11 items-center gap-2 rounded-full border border-line bg-panel py-1 pr-3.5 pl-1.5 hover:border-zinc-500"
						>
							<Avatar id={m.id} emoji={m.emoji} faded={!m.claimed} />
							<span className="text-sm font-medium">
								{m.displayName}
								{m.id === meId && <span className="text-muted"> (you)</span>}
							</span>
							{!m.claimed && <span className="text-xs text-muted">not joined</span>}
						</Link>
					</li>
				))}
			</ul>
		</section>
	);
}
