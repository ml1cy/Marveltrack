// The You tab: your profile at a glance, then everything that's yours (tier list, watchlist, your
// year), the people you know, and settings.
import { useState } from "react";
import { Link } from "react-router";
import type { Profile } from "../../shared/api.ts";
import { useAuth } from "../auth.tsx";
import { Heading, LinkRow, RowGroup, SectionTitle, rowClass } from "../components/ui.tsx";
import { ProgressRing, formatHours } from "../components/watch.tsx";
import { useApi } from "../useApi.ts";

export function YouHub() {
	const { me, groups, logout } = useAuth();
	const mine = me ? (me.username ?? String(me.id)) : "";
	const { data: profile } = useApi<Profile>(me ? `/users/${mine}` : null);
	const [year] = useState(() => new Date().getFullYear());
	if (!me) {
		return null;
	}
	const stats = profile?.stats;

	return (
		<div className="space-y-6">
			<Heading>You</Heading>
			<Link
				to={`/u/${mine}`}
				className="flex items-center gap-4 rounded-2xl border border-line bg-panel p-4 hover:border-zinc-500 android:rounded-3xl"
			>
				<span
					aria-hidden
					className="grid size-16 shrink-0 place-items-center rounded-full bg-panel-2 text-4xl"
				>
					{me.emoji}
				</span>
				<span className="min-w-0 flex-1">
					<span className="block truncate font-display text-3xl leading-none tracking-wide uppercase">
						{me.displayName}
					</span>
					<span className="mt-1 block text-sm text-muted">
						@{me.username}
						{me.role === "admin" ? " · admin" : ""}
					</span>
					<span className="mt-1 block text-sm">
						{stats
							? `${stats.watched} of ${stats.total} watched · ${formatHours(stats.minutes)}`
							: "Your profile"}
					</span>
				</span>
				{stats && (
					<ProgressRing percent={stats.percent} size={56}>
						<span className="text-sm font-bold">{Math.round(stats.percent)}%</span>
					</ProgressRing>
				)}
			</Link>

			<section aria-labelledby="yours">
				<SectionTitle id="yours">Yours</SectionTitle>
				<RowGroup>
					<LinkRow
						to={`/u/${mine}`}
						icon="🪪"
						title="Profile"
						detail="Stats, badges, reviews and recent watches"
					/>
					<LinkRow
						to="/tiers"
						icon="🏅"
						title="Tier list"
						detail={profile ? `${profile.tiersPlaced} placed` : "Rank what you've watched, S to F"}
					/>
					<LinkRow
						to={`/lists/${mine}`}
						icon="🔖"
						title="Watchlist"
						detail="What you want to watch next"
					/>
					<LinkRow
						to="/catch-up"
						icon="✅"
						title="Catch up"
						detail="Tick off everything you've already seen"
					/>
					<LinkRow
						to={`/review/${year}/${mine}`}
						icon="📅"
						title={`Your ${year}`}
						detail="Your year in review, as a story"
					/>
				</RowGroup>
			</section>

			<section aria-labelledby="people">
				<SectionTitle id="people">People</SectionTitle>
				<RowGroup>
					<LinkRow
						to="/friends"
						icon="🤝"
						title="Friends"
						detail="Find people, requests, what friends are up to"
					/>
					<LinkRow
						to="/groups"
						icon="👥"
						title="Groups"
						detail={
							groups.length
								? groups.map((g) => `${g.emoji} ${g.name}`).join(", ")
								: "Start or join a group"
						}
					/>
				</RowGroup>
			</section>

			<section aria-labelledby="settings">
				<SectionTitle id="settings">Settings</SectionTitle>
				<RowGroup>
					<LinkRow to="/account" icon="⚙️" title="Account" detail="Name and emoji, password" />
					<LinkRow
						to="/account#notifications"
						icon="🔔"
						title="Notifications"
						detail="Pop-ups, push on this device, what to be told about"
					/>
					<LinkRow
						to="/account#online-status"
						icon="🟢"
						title="Online status"
						detail="Who sees when you're on"
					/>
					<LinkRow
						to="/account#install"
						icon="📲"
						title="Install the app"
						detail="Open it from your home screen"
					/>
					{me.owner && (
						<LinkRow
							to="/pranks"
							icon="😈"
							title="Pranks"
							detail="Fake ads, pop-ups and chaos for whoever's online"
						/>
					)}
					{me.role === "admin" && (
						<LinkRow
							to="/admin"
							icon="🛡️"
							title="Admin"
							detail="Members, catalog, import, quiz questions"
						/>
					)}
					<li>
						<button
							type="button"
							onClick={() => void logout()}
							className={`${rowClass} text-hero-light`}
						>
							<span aria-hidden className="grid size-9 shrink-0 place-items-center text-xl">
								🚪
							</span>
							<span className="font-medium">Sign out</span>
						</button>
					</li>
				</RowGroup>
			</section>
		</div>
	);
}
