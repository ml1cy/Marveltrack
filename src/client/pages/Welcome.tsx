import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { Member, Profile } from "../../shared/api.ts";
import { useAuth } from "../auth.tsx";
import { InstallCard } from "../components/InstallCard.tsx";
import { ProfileFields } from "../components/ProfileFields.tsx";
import { useApi } from "../useApi.ts";
import { CatchUpPicker } from "./CatchUp.tsx";

const STEPS = ["You", "Catch up", "Done"] as const;

// The five tabs at the bottom of the screen (the sidebar on a computer).
const PLACES = [
	{ icon: "🏠", name: "Home", what: "What to watch next, and anything the crew needs from you." },
	{
		icon: "🎬",
		name: "Browse",
		what: "Every movie and show: tick them off, rate them, see who's seen what.",
	},
	{
		icon: "👥",
		name: "Crew",
		what: "Your group: what to watch tonight, the queue, polls, parties, quiz and leaderboards.",
	},
	{
		icon: "💬",
		name: "Chat",
		what: "The group room, direct messages, and a discussion on every title.",
	},
	{
		icon: "🙂",
		name: "You",
		what: "Your profile, tier list, watchlist, friends, groups and settings.",
	},
];

/** /welcome: the tour a new member gets right after joining. */
export function Welcome() {
	const { me } = useAuth();
	const navigate = useNavigate();
	const [step, setStep] = useState(0);
	const [added, setAdded] = useState<number | null>(null);
	const { data: profile } = useApi<Profile>(me ? `/users/${me.username ?? me.id}` : null);
	const { data: crew } = useApi<{ members: Array<Member> }>("/members");
	const heading = useRef<HTMLHeadingElement>(null);

	// Each step is a new screen: start at the top with its heading focused.
	useEffect(() => {
		window.scrollTo(0, 0);
		heading.current?.focus();
	}, [step]);

	if (!me) {
		return null;
	}
	const others = (crew?.members ?? []).filter((m) => m.id !== me.id);
	const joined = others.filter((m) => m.claimed);
	const carried = profile?.stats.watched ?? null;

	return (
		<div className="mx-auto flex min-h-dvh max-w-3xl flex-col px-4 pt-6 pb-10">
			<header className="mb-6 flex items-center justify-between gap-4">
				<p className="font-display text-2xl tracking-wider uppercase">
					<span className="text-hero-light">Marvel</span> Tracker
				</p>
				<ol className="flex items-center gap-1.5" aria-label="Steps">
					{STEPS.map((s, i) => (
						<li key={s} aria-current={i === step ? "step" : undefined}>
							<span
								className={`block h-1.5 w-8 rounded-full ${i <= step ? "bg-hero" : "bg-panel-2"}`}
							/>
							<span className="sr-only">
								Step {i + 1}: {s}
								{i < step ? " (done)" : ""}
							</span>
						</li>
					))}
				</ol>
			</header>

			<main className="flex-1">
				{step === 0 && (
					<section className="space-y-6">
						<div className="flex items-center gap-4">
							<span className="text-6xl" aria-hidden>
								{me.emoji}
							</span>
							<div>
								<h1
									ref={heading}
									tabIndex={-1}
									className="font-display text-4xl leading-none tracking-wide uppercase focus:outline-none"
								>
									Welcome to the crew, {me.displayName}
								</h1>
								{carried !== null && carried > 0 && (
									<p className="mt-2 text-muted">
										Your {carried} {carried === 1 ? "watch" : "watches"} from the group-chat list
										came with you.
									</p>
								)}
							</div>
						</div>

						{joined.length > 0 && (
							<p className="text-sm">
								<span className="text-muted">Already here: </span>
								{joined.map((m) => (
									<span key={m.id} className="mr-3 inline-block">
										<span aria-hidden>{m.emoji}</span> {m.displayName}
									</span>
								))}
							</p>
						)}

						<div className="rounded-2xl border border-line bg-panel p-4">
							<h2 className="mb-1 font-semibold">This is how the crew will see you</h2>
							<p className="mb-4 text-sm text-muted">
								Your emoji shows up everywhere: on posters you've seen, in the feed and in the quiz.
							</p>
							<ProfileFields submitLabel="Looks good" onSaved={() => setStep(1)} />
						</div>
					</section>
				)}

				{step === 1 && (
					<section className="space-y-4">
						<div>
							<h1
								ref={heading}
								tabIndex={-1}
								className="font-display text-4xl leading-none tracking-wide uppercase focus:outline-none"
							>
								What else have you seen?
							</h1>
							<p className="mt-2 text-muted">
								The group-chat list only tracked first seasons and stopped a while back. Tap
								everything you've watched since and save it in one go. You can always do this later
								from Home.
							</p>
						</div>
						<CatchUpPicker
							withNav={false}
							onSaved={(n) => {
								setAdded(n);
								setStep(2);
							}}
							footer={
								<button
									type="button"
									onClick={() => setStep(2)}
									className="rounded-lg px-3 py-2 text-sm font-semibold text-muted hover:text-white"
								>
									Skip
								</button>
							}
						/>
					</section>
				)}

				{step === 2 && (
					<section className="space-y-6">
						<div>
							<h1
								ref={heading}
								tabIndex={-1}
								className="font-display text-4xl leading-none tracking-wide uppercase focus:outline-none"
							>
								You're all set
							</h1>
							<p className="mt-2 text-muted">
								{added
									? `Logged ${added} more. Here's where everything lives.`
									: "Here's where everything lives."}
							</p>
						</div>
						<ul className="grid gap-3 sm:grid-cols-2">
							{PLACES.map((p) => (
								<li key={p.name} className="flex gap-3 rounded-2xl border border-line bg-panel p-4">
									<span className="text-3xl" aria-hidden>
										{p.icon}
									</span>
									<span>
										<span className="block font-semibold">{p.name}</span>
										<span className="block text-sm text-muted">{p.what}</span>
									</span>
								</li>
							))}
						</ul>
						<InstallCard />
						<div className="flex flex-wrap items-center gap-4">
							<button
								type="button"
								onClick={() => void navigate("/", { replace: true })}
								className="min-h-11 rounded-lg bg-hero px-6 font-semibold text-white hover:bg-hero-dark"
							>
								Go to Home
							</button>
							<Link to="/tiers" className="text-sm font-semibold text-gold underline">
								Start my tier list
							</Link>
						</div>
					</section>
				)}
			</main>
		</div>
	);
}
