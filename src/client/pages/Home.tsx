import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import type { Profile } from "../../shared/api.ts";
import { Card, Heading, Pill, Spinner } from "../components/ui.tsx";
import { ProgressRing, formatHours } from "../components/watch.tsx";
import { useApi } from "../useApi.ts";

type Member = {
	id: number;
	username: string | null;
	displayName: string;
	emoji: string;
	role: string;
	claimed: number;
};

export function Home() {
	const { me } = useAuth();
	const [members, setMembers] = useState<Array<Member> | null>(null);
	const { data: profile } = useApi<Profile>(me ? `/users/${me.username ?? me.id}` : null);

	useEffect(() => {
		api<{ members: Array<Member> }>("GET", "/members")
			.then((r) => setMembers(r.members))
			.catch((_error: unknown) => setMembers([]));
	}, []);

	return (
		<div className="space-y-4">
			<Heading sub="Who's seen what, together.">
				Hey {me?.displayName} {me?.emoji}
			</Heading>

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
							className="rounded-lg bg-hero px-4 py-2 text-sm font-semibold hover:bg-hero-dark"
						>
							Log a watch
						</Link>
					</>
				) : (
					<Spinner />
				)}
			</Card>

			<Card>
				<h2 className="mb-3 text-sm font-semibold tracking-wide text-muted uppercase">The crew</h2>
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
