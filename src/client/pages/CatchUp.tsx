import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { CatalogItem } from "../../shared/api.ts";
import { CATCH_UP_MAX } from "../../shared/api.ts";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { itemKey, itemLabel } from "../components/items.tsx";
import { Button, ErrorNote, Heading, Spinner, inputClass } from "../components/ui.tsx";
import { KIND_LABEL, Poster } from "../components/watch.tsx";
import { useApi } from "../useApi.ts";
import { haptic } from "../platform.ts";

type Group = { id: string; title: string; hint: string; items: Array<CatalogItem> };

/**
 * Splits what the viewer hasn't logged into: later seasons of shows they've started (the
 * original list only tracked first seasons), other shows, then movies, One-Shots and specials.
 */
function groupUnseen(items: Array<CatalogItem>, me: number): Array<Group> {
	const started = new Set(
		items.flatMap((i) => (i.targetType === "season" && i.seenBy.includes(me) ? [i.slug] : [])),
	);
	const unseen = items.filter((i) => i.released && !i.seenBy.includes(me));
	const later: Array<CatalogItem> = [];
	const shows: Array<CatalogItem> = [];
	const titles: Array<CatalogItem> = [];
	for (const i of unseen) {
		if (i.targetType === "title") {
			titles.push(i);
		} else if (started.has(i.slug)) {
			later.push(i);
		} else {
			shows.push(i);
		}
	}
	return [
		{
			id: "later",
			title: "More seasons of shows you've seen",
			hint: "The group-chat list only tracked first seasons.",
			items: later,
		},
		{ id: "titles", title: "Movies, One-Shots and specials", hint: "", items: titles },
		{ id: "shows", title: "Other shows", hint: "", items: shows },
	].filter((g) => g.items.length > 0);
}

/**
 * Tick everything you've already seen and save it in one go. Used on its own (/catch-up) and as
 * a step of the welcome tour.
 */
export function CatchUpPicker({
	onSaved,
	footer,
	withNav = true,
}: {
	onSaved: (added: number) => void;
	footer?: ReactNode;
	// The phone tab bar is showing, so the save bar sits above it.
	withNav?: boolean;
}) {
	const { me } = useAuth();
	const { data, error: loadError } = useApi<{ items: Array<CatalogItem> }>("/items");
	const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
	const [query, setQuery] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const groups = useMemo(() => (data && me ? groupUnseen(data.items, me.id) : []), [data, me]);
	const q = query.trim().toLowerCase();
	const shown = groups
		.map((g) => ({ ...g, items: g.items.filter((i) => !q || i.name.toLowerCase().includes(q)) }))
		.filter((g) => g.items.length > 0);

	if (loadError) {
		return <ErrorNote error={loadError} />;
	}
	if (!data) {
		return <Spinner label="Loading the catalog" />;
	}
	if (groups.length === 0) {
		return (
			<div className="space-y-3 rounded-2xl border border-line bg-panel p-4">
				<p className="font-semibold">You've logged everything that's out.</p>
				<p className="text-sm text-muted">Nothing to catch up on.</p>
				{footer}
			</div>
		);
	}

	const toggle = (keys: Array<string>, on: boolean) =>
		setPicked((prev) => {
			const next = new Set(prev);
			for (const k of keys) {
				if (on) {
					next.add(k);
				} else {
					next.delete(k);
				}
			}
			return next;
		});

	async function save() {
		setBusy(true);
		setError(null);
		try {
			const targets = [...picked].slice(0, CATCH_UP_MAX).map((k) => {
				const [targetType, id] = k.split(":");
				return { targetType, targetId: Number(id) };
			});
			const r = await api<{ added: number }>("POST", "/watch/catch-up", { targets });
			haptic();
			setPicked(new Set());
			onSaved(r.added);
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't save");
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="space-y-6">
			<label className="block">
				<span className="sr-only">Search</span>
				<input
					type="search"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					placeholder="Search"
					className={inputClass}
				/>
			</label>
			{shown.length === 0 && <p className="text-sm text-muted">Nothing matches “{query}”.</p>}
			{shown.map((g) => {
				const keys = g.items.map(itemKey);
				const all = keys.every((k) => picked.has(k));
				return (
					<section key={g.id} aria-labelledby={`group-${g.id}`} className="space-y-3">
						<div className="flex items-end justify-between gap-3">
							<div>
								<h2 id={`group-${g.id}`} className="text-base font-semibold">
									{g.title} <span className="font-normal text-muted">{g.items.length}</span>
								</h2>
								{g.hint && <p className="text-sm text-muted">{g.hint}</p>}
							</div>
							<button
								type="button"
								onClick={() => toggle(keys, !all)}
								className="shrink-0 rounded-lg px-2 py-1 text-sm font-semibold text-gold hover:underline"
							>
								{all ? "Clear" : "Pick all"}
								<span className="sr-only"> in {g.title}</span>
							</button>
						</div>
						<ul className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-6">
							{g.items.map((i) => {
								const k = itemKey(i);
								const on = picked.has(k);
								return (
									<li key={k}>
										<button
											type="button"
											aria-pressed={on}
											onClick={() => toggle([k], !on)}
											className="group block w-full text-left"
										>
											<span className="relative block">
												<Poster
													path={i.posterPath}
													name={itemLabel(i)}
													className={`transition ${on ? "ring-3 ring-gold" : "opacity-80 group-hover:opacity-100"}`}
												/>
												{i.seasonNumber !== null && (
													<span className="absolute top-1.5 left-1.5 rounded-md bg-ink/85 px-1.5 py-0.5 text-xs font-bold">
														S{i.seasonNumber}
													</span>
												)}
												<span
													aria-hidden
													className={`absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-full text-sm font-bold ${on ? "bg-gold text-ink" : "border border-white/40 bg-ink/60 text-transparent"}`}
												>
													✓
												</span>
											</span>
											<span className="mt-1.5 block text-sm leading-tight font-medium">
												{i.name}
												{i.seasonNumber !== null && (
													<span className="text-muted"> · Season {i.seasonNumber}</span>
												)}
											</span>
											<span className="block text-xs text-muted">
												{[i.year, i.targetType === "season" ? null : KIND_LABEL[i.kind]]
													.filter(Boolean)
													.join(" · ")}
											</span>
										</button>
									</li>
								);
							})}
						</ul>
					</section>
				);
			})}
			<div
				className={`sticky ${withNav ? "bottom-[calc(var(--bar-bottom)+0.75rem)]" : "bottom-[calc(1rem+env(safe-area-inset-bottom))]"} z-[5] space-y-2 rounded-2xl border border-line bg-panel/95 p-3 shadow-lg shadow-black/40 backdrop-blur lg:bottom-4`}
			>
				<ErrorNote error={error} />
				<div className="flex items-center gap-3">
					<p className="flex-1 text-sm" aria-live="polite">
						{picked.size === 0 ? (
							<span className="text-muted">Tap everything you've seen.</span>
						) : (
							<>
								<span className="font-semibold">{picked.size}</span> picked
							</>
						)}
					</p>
					{footer}
					<Button onClick={() => void save()} disabled={busy || picked.size === 0}>
						{busy ? "Saving…" : picked.size === 0 ? "Save" : `Save ${picked.size}`}
					</Button>
				</div>
			</div>
		</div>
	);
}

/** /catch-up */
export function CatchUpPage() {
	const [added, setAdded] = useState<number | null>(null);
	return (
		<div className="space-y-4">
			<Heading sub="Already seen something here? Tick it off. These count as watched with no date, and post to the feed once.">
				Catch up
			</Heading>
			{added !== null && (
				<div role="status" className="rounded-2xl border border-gold/30 bg-gold/10 p-4 text-sm">
					<p className="font-semibold text-gold">
						{added === 0
							? "Those were already on your profile."
							: `Logged ${added}. They're waiting in your tier list.`}
					</p>
					<p className="mt-1 flex flex-wrap gap-x-4">
						<Link to="/tiers" className="font-semibold underline">
							Rank them
						</Link>
						<Link to="/" className="font-semibold underline">
							Back home
						</Link>
					</p>
				</div>
			)}
			<CatchUpPicker onSaved={setAdded} />
		</div>
	);
}
