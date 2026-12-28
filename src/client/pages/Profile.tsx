import { useState } from "react";
import { Link, useParams } from "react-router";
import type { FriendRelation, Member, Profile as ProfileData } from "../../shared/api.ts";
import { BADGES } from "../../shared/badges.ts";
import { send } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { ReviewBanner } from "../components/ReviewBanner.tsx";
import { ActivityFeed } from "../components/activity.tsx";
import { ReviewText, Stars } from "../components/rating.tsx";
import { Button, Card, ErrorNote, Pill, Spinner } from "../components/ui.tsx";
import { Poster, ProgressRing, formatDate, formatHours } from "../components/watch.tsx";

const earnedDate = (ms: number) =>
	new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
import { useApi } from "../useApi.ts";
import { Avatar, StatusLine } from "../presence.tsx";

export function Profile() {
	const { user = "" } = useParams();
	const { me } = useAuth();
	const { data, error, reload } = useApi<ProfileData>(`/users/${encodeURIComponent(user)}`);

	if (error) {
		return (
			<div className="space-y-3">
				<ErrorNote error={error} />
				<p className="text-sm text-muted">
					You can see profiles of people in your groups and your friends.{" "}
					<Link to="/friends" className="text-gold underline">
						Add a friend by username
					</Link>
				</p>
			</div>
		);
	}
	if (!data) {
		return <Spinner />;
	}
	const { member, stats } = data;
	const isMe = me?.id === member.id;

	return (
		<div className="space-y-4">
			<header className="flex items-center gap-4">
				<Avatar
					id={member.id}
					emoji={member.emoji}
					className="text-6xl"
					dot="size-4 ring-4 ring-ink"
				/>
				<div>
					<h1 className="font-display text-4xl tracking-wide uppercase">{member.displayName}</h1>
					<p className="text-sm text-muted">
						{member.username ? `@${member.username}` : "Hasn't joined yet"}
						{member.role === "admin" && (
							<>
								{" "}
								<Pill tone="gold">admin</Pill>
							</>
						)}
					</p>
					{!isMe && <StatusLine id={member.id} className="block text-sm" />}
					{isMe && (
						<Link to="/account" className="text-sm text-gold underline">
							Account settings
						</Link>
					)}
					{!isMe && member.username && (
						<FriendButton member={member} relation={data.relation} onChanged={reload} />
					)}
				</div>
			</header>

			<Card className="flex flex-wrap items-center gap-5">
				<ProgressRing percent={stats.percent} size={112}>
					<span className="font-display text-3xl">{stats.percent}%</span>
					<span className="text-[10px] text-muted uppercase">complete</span>
				</ProgressRing>
				<dl className="grid flex-1 grid-cols-2 gap-3 text-sm">
					<div>
						<dt className="text-muted">Watched</dt>
						<dd className="font-display text-2xl">
							{stats.watched} <span className="text-base text-muted">/ {stats.total}</span>
						</dd>
					</div>
					<div>
						<dt className="text-muted">Hours</dt>
						<dd className="font-display text-2xl">{formatHours(stats.minutes)}</dd>
						<dd className="text-xs text-muted">
							{formatHours(stats.firstWatchMinutes)} first watches
						</dd>
					</div>
				</dl>
			</Card>

			<ReviewBanner member={member} isMe={isMe} />

			{data.byFranchise.length > 0 && (
				<Card>
					<h2 className="mb-3 text-base font-semibold">By franchise</h2>
					<ul className="space-y-3">
						{data.byFranchise.map((f) => (
							<li key={f.franchise}>
								<div className="mb-1 flex justify-between text-sm">
									<span>{f.franchise}</span>
									<span className="text-muted tabular-nums">
										{f.watched}/{f.total} · {f.percent}%
									</span>
								</div>
								<div
									className="h-2 overflow-hidden rounded-full bg-panel-2"
									role="progressbar"
									aria-label={`${f.franchise} progress`}
									aria-valuenow={f.percent}
									aria-valuemin={0}
									aria-valuemax={100}
								>
									<div className="h-full rounded-full bg-hero" style={{ width: `${f.percent}%` }} />
								</div>
							</li>
						))}
					</ul>
				</Card>
			)}

			<Card className="flex flex-wrap items-center gap-3">
				<div className="mr-auto text-sm">
					<p>
						<span className="font-semibold">{data.ratingsCount}</span>{" "}
						<span className="text-muted">rating{data.ratingsCount === 1 ? "" : "s"}</span>
					</p>
					<p className="text-muted">{data.tiersPlaced} ranked in their tier list</p>
				</div>
				<Link
					to={isMe ? "/tiers" : `/tiers/${member.username ?? member.id}`}
					className="rounded-lg bg-panel-2 px-4 py-2 text-sm font-semibold hover:bg-line"
				>
					🏆 {isMe ? "My tier list" : "Tier list"}
				</Link>
			</Card>

			<Card id="badges" className="scroll-mt-24">
				<div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
					<h2 className="text-base font-semibold">
						Badges · {data.badges.length}/{BADGES.length}
					</h2>
					<p className="text-sm">
						<span aria-hidden>🔥</span> {data.streak.current}-week streak
						{data.streak.longest > data.streak.current && (
							<span className="text-muted"> · best {data.streak.longest}</span>
						)}
					</p>
				</div>
				<ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
					{BADGES.map((b) => {
						const earned = data.badges.find((e) => e.key === b.key);
						return (
							<li
								key={b.key}
								title={b.description}
								className={`flex flex-col items-center gap-1 rounded-xl p-2 text-center ${earned ? "bg-gold/10 ring-1 ring-gold/40" : "bg-panel-2"}`}
							>
								<span className={`text-3xl ${earned ? "" : "opacity-40 grayscale"}`} aria-hidden>
									{b.icon}
								</span>
								<span
									className={`text-xs leading-tight font-semibold ${earned ? "" : "text-muted"}`}
								>
									{b.name}
								</span>
								<span className="text-[10px] leading-tight text-muted">
									{earned ? earnedDate(earned.earnedAt) : <span className="sr-only">Locked: </span>}
									{!earned && b.description}
								</span>
							</li>
						);
					})}
				</ul>
			</Card>

			{data.reviews.length > 0 && (
				<Card>
					<h2 className="mb-3 text-base font-semibold">Reviews</h2>
					<ul className="space-y-4">
						{data.reviews.map((r) => (
							<li key={`${r.targetType}:${r.targetId}`} className="flex gap-3">
								<Link to={`/t/${r.slug}`} className="shrink-0" tabIndex={-1} aria-hidden>
									<Poster path={r.posterPath} name={r.name} size="w92" className="w-10 rounded" />
								</Link>
								<div className="min-w-0 flex-1 space-y-1">
									<p className="flex flex-wrap items-center gap-2 text-sm">
										<Link to={`/t/${r.slug}`} className="font-medium hover:text-gold">
											{r.name}
											{r.seasonNumber !== null && (
												<span className="text-muted"> · Season {r.seasonNumber}</span>
											)}
										</Link>
										<Stars value={r.stars / 2} />
									</p>
									<ReviewText review={r} viewerWatched={r.viewerWatched || isMe} />
								</div>
							</li>
						))}
					</ul>
				</Card>
			)}

			<Card>
				<h2 className="mb-3 text-base font-semibold">Recent watches</h2>
				{data.recent.length === 0 ? (
					<p className="text-sm text-muted">Nothing logged here yet.</p>
				) : (
					<ul className="space-y-2">
						{data.recent.map((r) => (
							<li key={r.id}>
								<Link
									to={`/t/${r.slug}`}
									className="flex items-center gap-3 rounded-lg p-1 hover:bg-panel-2"
								>
									<Poster
										path={r.posterPath}
										name={r.name}
										size="w92"
										className="w-10 shrink-0 rounded"
									/>
									<div className="min-w-0">
										<p className="line-clamp-1 font-medium">
											{r.name}
											{r.seasonNumber !== null && (
												<span className="text-muted"> · Season {r.seasonNumber}</span>
											)}
										</p>
										<p className="text-xs text-muted">
											{r.watchedOn ? formatDate(r.watchedOn) : "No date"}
											{r.source === "party" && " · watch party"}
										</p>
									</div>
								</Link>
							</li>
						))}
					</ul>
				)}
				{data.importedCount > 0 && (
					<p className="mt-3 text-xs text-muted">
						Plus {data.importedCount} watches carried over from the original list.
					</p>
				)}
			</Card>
			<Card>
				<h2 className="mb-1 text-base font-semibold">Activity</h2>
				<ActivityFeed
					key={member.id}
					user={member.username ?? String(member.id)}
					limit={10}
					paged
				/>
			</Card>
		</div>
	);
}

/** Add, accept or show friendship from someone's profile. */
function FriendButton({
	member,
	relation,
	onChanged,
}: {
	member: Member;
	relation: FriendRelation;
	onChanged: () => void;
}) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	async function run(method: string, path: string, body?: unknown) {
		setBusy(true);
		setError(null);
		try {
			await send(method, path, body);
			onChanged();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Something went wrong");
		} finally {
			setBusy(false);
		}
	}
	return (
		<div className="mt-2 flex flex-wrap items-center gap-2">
			{relation === "friend" && <Pill tone="green">Friends</Pill>}
			{relation === "outgoing" && <Pill>Friend request sent</Pill>}
			{relation === "none" && (
				<Button
					variant="ghost"
					disabled={busy}
					onClick={() => void run("POST", "/friends/requests", { username: member.username })}
				>
					Add friend
				</Button>
			)}
			{relation === "incoming" && (
				<Button disabled={busy} onClick={() => void run("POST", `/friends/${member.id}/accept`)}>
					Accept friend request
				</Button>
			)}
			<ErrorNote error={error} />
		</div>
	);
}
