import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type { ActivityEvent, ActivityPage, Member, TierItem } from "../../shared/api.ts";
import { badgeByKey } from "../../shared/badges.ts";
import { api } from "../api.ts";
import { fromNow, itemLabel } from "./items.tsx";
import { Stars } from "./rating.tsx";
import { Button, ErrorNote, Spinner } from "./ui.tsx";
import { Poster, formatDate, profilePath } from "./watch.tsx";

function ItemLink({ item }: { item: TierItem }) {
	return (
		<Link to={`/t/${item.slug}`} className="font-semibold hover:text-gold">
			{itemLabel(item)}
		</Link>
	);
}

function Who({ member }: { member: Member | undefined }) {
	if (!member) {
		return <span className="font-semibold">Someone</span>;
	}
	return (
		<Link to={profilePath(member)} className="font-semibold hover:text-gold">
			{member.displayName}
		</Link>
	);
}

/** One line describing an event, without the actor's emoji. */
function Sentence({ event, members }: { event: ActivityEvent; members: Array<Member> }) {
	const who = <Who member={members.find((m) => m.id === event.userId)} />;
	const item = event.item ? <ItemLink item={event.item} /> : <span>something</span>;
	switch (event.type) {
		case "watched":
		case "rewatched": {
			return (
				<>
					{who} {event.type === "watched" ? "watched" : "rewatched"} {item}
					{event.watchedOn && <span className="text-muted"> on {formatDate(event.watchedOn)}</span>}
				</>
			);
		}
		case "rated": {
			return (
				<>
					{who} rated {item}{" "}
					{event.stars !== null && <Stars value={event.stars / 2} className="align-[-2px]" />}
				</>
			);
		}
		case "reviewed": {
			return (
				<>
					{who} reviewed {item}
				</>
			);
		}
		case "badge": {
			const badge = event.badgeKey ? badgeByKey(event.badgeKey) : undefined;
			return (
				<>
					{who} earned <span className="font-semibold text-gold">{badge?.name ?? "a badge"}</span>
				</>
			);
		}
		case "joined": {
			return <>{who} joined the crew</>;
		}
		case "party_scheduled": {
			return (
				<>
					{who} planned a{" "}
					<Link to={`/parties#party-${event.partyId ?? ""}`} className="text-gold hover:underline">
						watch party
					</Link>{" "}
					for {item}
				</>
			);
		}
		case "party_completed": {
			const names = event.attendees
				.map((id) => members.find((m) => m.id === id)?.emoji)
				.filter(Boolean)
				.join(" ");
			return (
				<>
					Watch party for {item} wrapped up{names && <span aria-hidden> · {names}</span>}
				</>
			);
		}
		case "poll_opened": {
			return (
				<>
					{who} opened a{" "}
					<Link to="/lists/polls" className="text-gold hover:underline">
						poll
					</Link>
					{event.question && <>: “{event.question}”</>}
				</>
			);
		}
		case "poll_closed": {
			return (
				<>
					Poll closed{event.question && <>: “{event.question}”</>}
					{event.winner ? (
						<>
							{" "}
							— <ItemLink item={event.winner} /> won
						</>
					) : (
						<span className="text-muted"> — no winner</span>
					)}
				</>
			);
		}
		case "released": {
			return <>{item} is out now 🎬</>;
		}
		default: {
			return null;
		}
	}
}

function EventRow({
	event,
	members,
	now,
}: {
	event: ActivityEvent;
	members: Array<Member>;
	now: number;
}) {
	const actor = members.find((m) => m.id === event.userId);
	const poster = event.item ?? event.winner;
	const badge = event.type === "badge" && event.badgeKey ? badgeByKey(event.badgeKey) : undefined;
	return (
		<li className="flex items-start gap-3 py-2">
			<span className="grid size-9 shrink-0 place-items-center rounded-full bg-panel-2 text-xl">
				<span aria-hidden>
					{actor?.emoji ??
						(event.type.startsWith("poll") ? "🗳️" : event.type === "released" ? "🎬" : "🍿")}
				</span>
			</span>
			<div className="min-w-0 flex-1 text-sm leading-snug">
				<p>
					<Sentence event={event} members={members} />
				</p>
				<p className="text-xs text-muted">
					<time dateTime={new Date(event.createdAt).toISOString()}>
						{fromNow(event.createdAt, now)}
					</time>
				</p>
			</div>
			{badge ? (
				<span className="text-3xl" aria-hidden>
					{badge.icon}
				</span>
			) : (
				poster && (
					<Link to={`/t/${poster.slug}`} className="shrink-0" tabIndex={-1} aria-hidden>
						<Poster
							path={poster.posterPath}
							name={itemLabel(poster)}
							size="w92"
							className="w-8 rounded text-[6px] [&>span]:text-[7px]"
						/>
					</Link>
				)
			)}
		</li>
	);
}

/** The activity feed, newest first. `limit` events per page; `paged` adds "Load more". */
export function ActivityFeed({
	limit = 20,
	paged = false,
	user,
}: {
	limit?: number;
	paged?: boolean;
	user?: string;
}) {
	const [members, setMembers] = useState<Array<Member>>([]);
	const [events, setEvents] = useState<Array<ActivityEvent> | null>(null);
	const [nextBefore, setNextBefore] = useState<number | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [now] = useState(() => Date.now());

	const load = useCallback(
		async (before: number | null) => {
			const params = new URLSearchParams({ limit: String(limit) });
			if (before !== null) {
				params.set("before", String(before));
			}
			if (user) {
				params.set("user", user);
			}
			return api<ActivityPage>("GET", `/activity?${params.toString()}`);
		},
		[limit, user],
	);

	useEffect(() => {
		let cancelled = false;
		load(null)
			.then((page) => {
				if (!cancelled) {
					setMembers(page.members);
					setEvents(page.events);
					setNextBefore(page.nextBefore);
					setError(null);
				}
			})
			.catch((error_: unknown) => {
				if (!cancelled) {
					setError(error_ instanceof Error ? error_.message : "Couldn't load the feed");
				}
			});
		return () => {
			cancelled = true;
		};
	}, [load]);

	async function more() {
		if (nextBefore === null) {
			return;
		}
		setLoading(true);
		try {
			const page = await load(nextBefore);
			setMembers(page.members);
			setEvents((prev) => [...(prev ?? []), ...page.events]);
			setNextBefore(page.nextBefore);
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't load more");
		} finally {
			setLoading(false);
		}
	}

	if (error && !events) {
		return <ErrorNote error={error} />;
	}
	if (!events) {
		return <Spinner />;
	}
	if (events.length === 0) {
		return <p className="text-sm text-muted">Nothing here yet. Log a watch to get things going.</p>;
	}
	return (
		<div>
			<ul className="divide-y divide-line">
				{events.map((e) => (
					<EventRow key={e.id} event={e} members={members} now={now} />
				))}
			</ul>
			<ErrorNote error={error} />
			{paged && nextBefore !== null && (
				<Button variant="ghost" className="mt-3 w-full" onClick={more} disabled={loading}>
					{loading ? "Loading…" : "Load more"}
				</Button>
			)}
		</div>
	);
}
