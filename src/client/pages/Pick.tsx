import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { Member, PickKind, PickMode, PickPage, PickResult } from "../../shared/api.ts";
import { FRANCHISES, POLL_OPTIONS_MAX, isFranchise } from "../../shared/api.ts";
import { surprise } from "../../shared/pick.ts";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { ListTabs } from "../components/ListTabs.tsx";
import { itemLabel } from "../components/items.tsx";
import { Card, ErrorNote, Heading, Spinner, fieldClass } from "../components/ui.tsx";
import { Poster, Segmented, formatRuntime } from "../components/watch.tsx";
import { useApi } from "../useApi.ts";

const MODES: Array<{ value: PickMode; label: string }> = [
	{ value: "fresh", label: "New to us" },
	{ value: "rewatch", label: "Rewatch" },
];
const KINDS: Array<{ value: PickKind; label: string }> = [
	{ value: "movies", label: "Movies" },
	{ value: "seasons", label: "Seasons" },
	{ value: "any", label: "Anything" },
];
// "Under 2½ hours" covers nearly every movie but the three-hour epics.
const SHORT_NIGHT = 150;
const POLL_DEFAULT = 3;
const POLL_QUESTION = "What should we watch?";

const keyOf = (r: PickResult) => `${r.item.targetType}:${r.item.targetId}`;
const starText = (tenths: number) => `${Math.round(tenths * 5) / 10} ★`;
const isMode = (v: string | null): v is PickMode => v === "fresh" || v === "rewatch";
const isKind = (v: string | null): v is PickKind =>
	v === "movies" || v === "seasons" || v === "any";

function nameList(ids: Array<number>, members: Map<number, Member>): string {
	const names = ids.flatMap((id) => {
		const m = members.get(id);
		return m ? [`${m.emoji} ${m.displayName}`] : [];
	});
	return names.length <= 2
		? names.join(" and ")
		: `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Why this pick: the handful of facts that make the case for it. */
function reasons(r: PickResult, mode: PickMode, members: Map<number, Member>, solo: boolean) {
	const out: Array<{ text: string; tone?: "warn" | "good" }> = [];
	if (mode === "fresh") {
		if (r.seenBy.length === 0) {
			out.push({ text: solo ? "New to you" : "New to all of you", tone: "good" });
		} else {
			out.push({ text: `New to ${nameList(r.unseenBy, members)}`, tone: "good" });
		}
	} else if (r.theirRating) {
		out.push({
			text: `${solo ? "You gave it" : "You rated it"} ${starText(r.theirRating.average)}${r.theirRating.count > 1 ? " on average" : ""}`,
			tone: "good",
		});
	} else {
		out.push({ text: solo ? "You've seen it" : "All of you have seen it" });
	}
	if (r.needsEarlier.length > 0) {
		const n = (r.item.seasonNumber ?? 2) - 1;
		out.push({
			text: `${nameList(r.needsEarlier, members)} ${r.needsEarlier.length === 1 ? "hasn't" : "haven't"} seen Season ${n}`,
			tone: "warn",
		});
	}
	if (r.nextSeason) {
		out.push({ text: "The next season for you" });
	}
	const rater = r.topRater ? members.get(r.topRater.userId) : undefined;
	if (mode === "fresh" && r.topRater && rater && r.topRater.stars >= 7) {
		out.push({ text: `${rater.emoji} ${rater.displayName} gave it ${starText(r.topRater.stars)}` });
	} else if (r.rating && r.rating.count >= 2) {
		out.push({ text: `Crew average ${starText(r.rating.average)}` });
	}
	if (r.onQueue) {
		out.push({ text: "On the group queue" });
	}
	if (r.listedBy.length > 0) {
		out.push({ text: `On ${nameList(r.listedBy, members)}'s list` });
	}
	return out;
}

/** "Surprise me": spins through the top picks and lands on one. */
function Spinner3000({
	results,
	members,
	onQueue,
}: {
	results: Array<PickResult>;
	members: Map<number, Member>;
	onQueue: (r: PickResult) => void;
}) {
	const [shown, setShown] = useState<number | null>(null);
	const [spinning, setSpinning] = useState(false);
	const timers = useRef<Array<ReturnType<typeof setTimeout>>>([]);
	useEffect(() => () => timers.current.forEach(clearTimeout), []);

	const pool = results.slice(0, 8);
	function spin() {
		const landing = surprise(results, Math.random());
		if (landing < 0) {
			return;
		}
		timers.current.forEach(clearTimeout);
		timers.current = [];
		if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || pool.length < 2) {
			setShown(landing);
			return;
		}
		// Slows down like a wheel: 14 flips, each a little longer, ending on the pick.
		setSpinning(true);
		const flips = 14;
		let at = 0;
		for (let i = 0; i < flips; i += 1) {
			at += 45 + i * i * 2.2;
			const index = i === flips - 1 ? landing : (landing + flips - 1 - i) % pool.length;
			timers.current.push(
				setTimeout(() => {
					setShown(index);
					if (i === flips - 1) {
						setSpinning(false);
					}
				}, at),
			);
		}
	}

	const current = shown === null ? null : (pool[shown] ?? null);
	const landed = current && !spinning ? current : null;
	return (
		<section
			aria-labelledby="surprise"
			className="relative isolate overflow-hidden rounded-2xl border-2 border-ink bg-gold p-4 text-ink shadow-[5px_5px_0_#000]"
		>
			<span
				aria-hidden
				className="absolute inset-0 -z-10"
				style={{
					backgroundImage: "radial-gradient(rgba(11,11,16,0.12) 2px, transparent 2.5px)",
					backgroundSize: "14px 14px",
				}}
			/>
			<div className="flex gap-4">
				<div className="w-28 shrink-0 sm:w-32">
					{current ? (
						<Poster
							path={current.item.posterPath}
							name={itemLabel(current.item)}
							size="w342"
							className={`border-4 border-ink shadow-[4px_4px_0_rgba(0,0,0,0.4)] ${landed ? "motion-safe:animate-[pick-land_350ms_ease-out]" : ""}`}
						/>
					) : (
						<div
							aria-hidden
							className="grid aspect-[2/3] place-items-center rounded-lg border-4 border-dashed border-ink/40 font-display text-6xl text-ink/50"
						>
							?
						</div>
					)}
				</div>
				<div className="flex min-w-0 flex-1 flex-col gap-2">
					<h2 id="surprise" className="font-display text-3xl leading-none tracking-wide">
						Can't decide?
					</h2>
					<p aria-live="polite" className="text-base font-semibold">
						{landed ? (
							<>
								Tonight:{" "}
								<Link to={`/t/${landed.item.slug}`} className="underline">
									{itemLabel(landed.item)}
								</Link>
							</>
						) : spinning ? (
							"Spinning…"
						) : (
							"Let the app pick from the best few."
						)}
					</p>
					{landed && (
						<p className="text-sm">
							{reasons(landed, "fresh", members, false)
								.slice(0, 2)
								.map((r) => r.text)
								.join(". ")}
						</p>
					)}
					<div className="mt-auto flex flex-wrap gap-2">
						<button
							type="button"
							onClick={spin}
							disabled={spinning || results.length === 0}
							className="min-h-10 rounded-lg bg-ink px-4 text-sm font-bold text-gold shadow-[3px_3px_0_rgba(0,0,0,0.35)] disabled:opacity-60"
						>
							{shown === null ? "Surprise me" : "Spin again"}
						</button>
						{landed && (
							<>
								<Link
									to={`/parties?new=${keyOf(landed)}`}
									className="inline-flex min-h-10 items-center rounded-lg border-2 border-ink px-3 text-sm font-bold hover:bg-ink/10"
								>
									Plan a party
								</Link>
								{!landed.onQueue && (
									<button
										type="button"
										onClick={() => onQueue(landed)}
										className="min-h-10 rounded-lg border-2 border-ink px-3 text-sm font-bold hover:bg-ink/10"
									>
										Queue it
									</button>
								)}
							</>
						)}
					</div>
				</div>
			</div>
		</section>
	);
}

/** /lists/pick: what should we watch tonight? */
export function PickPage() {
	const { me } = useAuth();
	const navigate = useNavigate();
	const [params, setParams] = useSearchParams();
	const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null);
	const [busy, setBusy] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);

	const withIds = (params.get("with") ?? "").split(",").flatMap((s) => {
		const n = Number(s);
		return Number.isInteger(n) && n > 0 ? [n] : [];
	});
	const present = withIds.length > 0 ? withIds : me ? [me.id] : [];
	const modeParam = params.get("mode");
	const mode: PickMode = isMode(modeParam) ? modeParam : "fresh";
	const kindParam = params.get("kind");
	const kind: PickKind = isKind(kindParam) ? kindParam : "movies";
	const franchiseParam = params.get("franchise");
	const franchise = franchiseParam && isFranchise(franchiseParam) ? franchiseParam : null;
	const short = params.get("max") === String(SHORT_NIGHT);

	const query = new URLSearchParams({ with: present.join(","), mode, kind });
	if (franchise) {
		query.set("franchise", franchise);
	}
	if (short) {
		query.set("max", String(SHORT_NIGHT));
	}
	const { data, error, reload } = useApi<PickPage>(present.length > 0 ? `/pick?${query}` : null);

	const update = (change: (p: URLSearchParams) => void) => {
		const next = new URLSearchParams(params);
		change(next);
		setChosen(null);
		setParams(next, { replace: true });
	};
	const set = (key: string, value: string | null) =>
		update((p) => {
			if (value === null) {
				p.delete(key);
			} else {
				p.set(key, value);
			}
		});
	const toggleMember = (id: number) => {
		const next = present.includes(id) ? present.filter((x) => x !== id) : [...present, id];
		if (next.length > 0) {
			set("with", [...next].sort((a, b) => a - b).join(","));
		}
	};

	const members = data?.members ?? [];
	const byId = new Map(members.map((m) => [m.id, m]));
	const results = data?.results ?? [];
	const poll = chosen ?? new Set(results.slice(0, POLL_DEFAULT).map(keyOf));
	const pollPicks = results.filter((r) => poll.has(keyOf(r)));
	const solo = present.length === 1;

	const togglePoll = (r: PickResult) => {
		const next = new Set(poll);
		if (next.has(keyOf(r))) {
			next.delete(keyOf(r));
		} else if (next.size < POLL_OPTIONS_MAX) {
			next.add(keyOf(r));
		}
		setChosen(next);
	};

	async function queue(r: PickResult) {
		setActionError(null);
		try {
			await api("POST", "/lists/items", {
				list: "group",
				targetType: r.item.targetType,
				targetId: r.item.targetId,
			});
			reload();
		} catch (error_) {
			setActionError(error_ instanceof Error ? error_.message : "Couldn't add that");
		}
	}

	async function startPoll() {
		setBusy(true);
		setActionError(null);
		try {
			await api("POST", "/polls", {
				question: POLL_QUESTION,
				options: pollPicks.map((r) => ({
					targetType: r.item.targetType,
					targetId: r.item.targetId,
				})),
			});
			void navigate("/lists/polls");
		} catch (error_) {
			setActionError(error_ instanceof Error ? error_.message : "Couldn't start the poll");
			setBusy(false);
		}
	}

	return (
		<div className="space-y-4 pb-24">
			<Heading sub="Picks for the people watching, from what the crew has seen and rated.">
				What should we watch?
			</Heading>
			{data && <ListTabs members={members} />}

			<Card className="space-y-4">
				<fieldset>
					<legend className="mb-2 text-base font-semibold">Who's watching?</legend>
					<ul className="flex flex-wrap gap-2">
						{members.map((m) => {
							const on = present.includes(m.id);
							return (
								<li key={m.id}>
									<button
										type="button"
										aria-pressed={on}
										onClick={() => toggleMember(m.id)}
										className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border-2 py-1 pr-3 pl-1.5 text-sm font-semibold ${on ? "border-gold bg-gold/15 text-white" : "border-line bg-panel-2 text-muted hover:border-zinc-500"}`}
									>
										<span aria-hidden className={`text-2xl ${on ? "" : "opacity-40 grayscale"}`}>
											{m.emoji}
										</span>
										{m.displayName}
									</button>
								</li>
							);
						})}
					</ul>
				</fieldset>
				<div className="flex flex-wrap items-center gap-2">
					<Segmented<PickMode>
						label="New or rewatch"
						value={mode}
						options={MODES}
						onChange={(v) => set("mode", v === "fresh" ? null : v)}
					/>
					<Segmented<PickKind>
						label="Kind"
						value={kind}
						options={KINDS}
						onChange={(v) => set("kind", v === "movies" ? null : v)}
					/>
				</div>
				<div className="flex flex-wrap items-center gap-3">
					<select
						aria-label="Franchise"
						value={franchise ?? ""}
						onChange={(e) => set("franchise", e.target.value || null)}
						className={`${fieldClass} w-auto`}
					>
						<option value="">All franchises</option>
						{FRANCHISES.map((f) => (
							<option key={f} value={f}>
								{f}
							</option>
						))}
					</select>
					<label className="flex items-center gap-2 text-sm">
						<input
							type="checkbox"
							checked={short}
							onChange={(e) => set("max", e.target.checked ? String(SHORT_NIGHT) : null)}
							className="size-4 accent-hero"
						/>
						Under 2½ hours
					</label>
				</div>
			</Card>

			<ErrorNote error={error ?? actionError} />

			{!data ? (
				!error && <Spinner />
			) : results.length === 0 ? (
				<Card>
					<p className="text-sm text-muted">
						{mode === "fresh"
							? `${solo ? "You've" : "You've all"} seen everything that matches. Try Rewatch, or loosen the filters.`
							: `Nothing ${solo ? "you've" : "all of you have"} seen matches. Try New to us, or loosen the filters.`}
					</p>
				</Card>
			) : (
				<>
					<Spinner3000 results={results} members={byId} onQueue={(r) => void queue(r)} />

					<section aria-labelledby="picks" className="space-y-3">
						<h2 id="picks" className="text-base font-semibold">
							Top picks <span className="font-normal text-muted">{results.length}</span>
						</h2>
						<ol className="space-y-3">
							{results.map((r, i) => {
								const inPoll = poll.has(keyOf(r));
								return (
									<li
										key={keyOf(r)}
										className="space-y-3 rounded-xl border border-line bg-panel p-3"
									>
										<div className="flex gap-3">
											<span className="w-5 shrink-0 pt-1 text-center font-display text-xl text-muted">
												{i + 1}
											</span>
											<Link
												to={`/t/${r.item.slug}`}
												className="w-16 shrink-0"
												tabIndex={-1}
												aria-hidden
											>
												<Poster path={r.item.posterPath} name={itemLabel(r.item)} size="w92" />
											</Link>
											<div className="min-w-0 flex-1 space-y-2">
												<div>
													<Link to={`/t/${r.item.slug}`} className="font-semibold hover:text-gold">
														{itemLabel(r.item)}
													</Link>
													<p className="text-sm text-muted">
														{[r.item.year, formatRuntime(r.minutes), r.item.franchise]
															.filter(Boolean)
															.join(" · ")}
													</p>
												</div>
												<ul className="flex flex-wrap gap-1.5 text-xs">
													{reasons(r, mode, byId, solo).map((reason) => (
														<li
															key={reason.text}
															className={`rounded-full px-2 py-1 ${reason.tone === "warn" ? "bg-hero/20 text-hero-light" : reason.tone === "good" ? "bg-emerald-500/15 text-emerald-300" : "bg-panel-2 text-zinc-300"}`}
														>
															{reason.tone === "warn" && <span aria-hidden>⚠ </span>}
															{reason.text}
														</li>
													))}
												</ul>
											</div>
										</div>
										<div className="flex flex-wrap items-center gap-2 text-sm sm:pl-[6.75rem]">
											<label className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-line px-2.5">
												<input
													type="checkbox"
													checked={inPoll}
													onChange={() => togglePoll(r)}
													className="size-4 accent-gold"
												/>
												In the poll
											</label>
											<Link
												to={`/parties?new=${keyOf(r)}`}
												className="inline-flex min-h-9 items-center rounded-lg border border-line px-2.5 hover:border-zinc-500"
											>
												Plan a party
											</Link>
											{r.onQueue ? (
												<span className="text-muted">Queued ✓</span>
											) : (
												<button
													type="button"
													onClick={() => void queue(r)}
													className="min-h-9 rounded-lg border border-line px-2.5 hover:border-zinc-500"
												>
													Queue it
												</button>
											)}
										</div>
									</li>
								);
							})}
						</ol>
					</section>

					<div className="fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 px-4 sm:bottom-6">
						<div className="mx-auto flex max-w-3xl items-center gap-3 rounded-2xl border border-line bg-panel/95 p-3 shadow-xl backdrop-blur">
							<p className="flex-1 text-sm">
								<span className="font-semibold">{pollPicks.length} in the poll</span>
								{pollPicks.length < 2 && <span className="text-muted"> (pick at least 2)</span>}
							</p>
							<button
								type="button"
								disabled={busy || pollPicks.length < 2}
								onClick={() => void startPoll()}
								className="min-h-10 rounded-lg bg-hero px-4 text-sm font-semibold text-white hover:bg-hero-dark disabled:opacity-50"
							>
								{busy ? "Starting…" : "Poll the crew"}
							</button>
						</div>
					</div>
				</>
			)}
		</div>
	);
}
