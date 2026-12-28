import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import type {
	Catalog as CatalogData,
	CatalogTitle,
	Franchise,
	Kind,
	Member,
} from "../../shared/api.ts";
import { FRANCHISES, KINDS, isFranchise, isKind } from "../../shared/api.ts";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { Sheet } from "../components/items.tsx";
import { Card, ErrorNote, Heading, Pill, Spinner, fieldClass } from "../components/ui.tsx";
import {
	KIND_LABEL,
	MemberEmoji,
	Poster,
	Segmented,
	profilePath,
	year,
} from "../components/watch.tsx";
import { ORDERS, ORDER_KEY, useStored } from "../stored.ts";
import type { Order } from "../stored.ts";
import { useApi } from "../useApi.ts";

type View = "grid" | "matrix";

const orderKey = (t: CatalogTitle, order: Order) =>
	order === "chrono" ? (t.chronoOrder ?? t.releaseOrder) : t.releaseOrder;

/** What a member's cell says: ✓ for titles (with rewatch count), seasons watched for shows. */
function cellLabel(t: CatalogTitle, n: number | undefined): string | null {
	if (!n) {
		return null;
	}
	if (t.kind === "show") {
		return n >= t.releasedSeasons ? "✓" : `${n}/${t.releasedSeasons}`;
	}
	return n > 1 ? `✓${n}` : "✓";
}

export function Catalog() {
	const { me } = useAuth();
	const { data, error, reload } = useApi<CatalogData>("/catalog");
	const [view, setView] = useStored<View>("mt.view", "grid", ["grid", "matrix"]);
	const [order, setOrder] = useStored<Order>(ORDER_KEY, "release", ORDERS);
	const [params, setParams] = useSearchParams();
	const [busy, setBusy] = useState<number | null>(null);
	// Pressing "/" elsewhere on desktop opens Browse with the search box ready.
	const location = useLocation();
	const state: unknown = location.state;
	const focusSearch = typeof state === "object" && state !== null && "focusSearch" in state;
	const [actionError, setActionError] = useState<string | null>(null);
	const [filtering, setFiltering] = useState(false);

	const franchiseParam = params.get("franchise");
	const franchise: Franchise | null = isFranchise(franchiseParam) ? franchiseParam : null;
	const kindParam = params.get("kind");
	const kind: Kind | null = isKind(kindParam) ? kindParam : null;
	const seen = params.get("seen") ?? "";
	const query = params.get("q") ?? "";
	const hideUpcoming = params.get("upcoming") === "hide";

	// Changes made before the URL catches up (two filters in quick succession) build on
	// each other instead of on the last render's params.
	const pending = useRef<URLSearchParams | null>(null);
	useEffect(() => {
		pending.current = null;
	}, [params]);
	const updateParams = (change: (p: URLSearchParams) => void) => {
		const next = new URLSearchParams(pending.current ?? params);
		change(next);
		pending.current = next;
		setParams(next, { replace: true });
	};
	const setParam = (key: string, value: string | null) =>
		updateParams((p) => {
			if (value) {
				p.set(key, value);
			} else {
				p.delete(key);
			}
		});

	// Numbered in the chosen order before filtering, so # matches the full list.
	const ordered = useMemo(
		() =>
			[...(data?.titles ?? [])]
				.sort((a, b) => orderKey(a, order) - orderKey(b, order) || a.releaseOrder - b.releaseOrder)
				.map((t, i) => ({ t, n: i + 1 })),
		[data, order],
	);

	const visible = useMemo(() => {
		const q = query.trim().toLowerCase();
		const [mode, id] = seen.split(":");
		const memberIds = (data?.members ?? []).map((m) => m.id);
		return ordered.filter(({ t }) => {
			if (franchise && t.franchise !== franchise) {
				return false;
			}
			if (kind && t.kind !== kind) {
				return false;
			}
			if (hideUpcoming && t.status === "upcoming") {
				return false;
			}
			if (q && !t.name.toLowerCase().includes(q)) {
				return false;
			}
			const has = (userId: number) => (t.seen[userId] ?? 0) > 0;
			if (mode === "seen") {
				return has(Number(id));
			}
			if (mode === "unseen") {
				return t.status === "released" && !has(Number(id));
			}
			if (mode === "nobody") {
				return t.status === "released" && !memberIds.some(has);
			}
			if (mode === "everyone") {
				return memberIds.every(has);
			}
			return true;
		});
	}, [ordered, franchise, kind, hideUpcoming, query, seen, data]);

	async function toggle(t: CatalogTitle) {
		if (!me || busy !== null) {
			return;
		}
		const count = t.seen[me.id] ?? 0;
		if (
			count > 0 &&
			!confirm(
				`Remove ${count === 1 ? "your watch" : `all ${count} of your watches`} of ${t.name}?`,
			)
		) {
			return;
		}
		setBusy(t.id);
		setActionError(null);
		try {
			await api("POST", count > 0 ? "/watch/remove" : "/watch", {
				targetType: "title",
				targetId: t.id,
			});
			reload();
		} catch (error_) {
			setActionError(error_ instanceof Error ? error_.message : "That didn't work");
		} finally {
			setBusy(null);
		}
	}

	if (error) {
		return <ErrorNote error={error} />;
	}
	if (!data || !me) {
		return <Spinner />;
	}
	if (data.titles.length === 0) {
		return (
			<>
				<Heading>Browse</Heading>
				<Card>
					<p className="text-sm text-muted">
						The catalog is empty.{" "}
						{me.role === "admin" ? (
							<Link to="/admin/import" className="text-gold underline">
								Import the original list
							</Link>
						) : (
							"An admin needs to import the original list first."
						)}
					</p>
				</Card>
			</>
		);
	}

	const others = data.members.filter((m) => m.id !== me.id);
	const seenOptions = [
		{ value: `unseen:${me.id}`, label: "I haven't seen" },
		{ value: `seen:${me.id}`, label: "I've seen" },
		{ value: "nobody", label: "Nobody's seen" },
		{ value: "everyone", label: "Everyone's seen" },
		...others.flatMap((m) => [
			{ value: `seen:${m.id}`, label: `${m.emoji} ${m.displayName} has seen` },
			{ value: `unseen:${m.id}`, label: `${m.emoji} ${m.displayName} hasn't seen` },
		]),
	];
	const chips = [
		franchise ? { key: "franchise", label: franchise } : null,
		kind ? { key: "kind", label: `${KIND_LABEL[kind]}s` } : null,
		seen
			? { key: "seen", label: seenOptions.find((o) => o.value === seen)?.label ?? "Seen by" }
			: null,
		hideUpcoming ? { key: "upcoming", label: "No upcoming" } : null,
	].flatMap((c) => (c ? [c] : []));

	return (
		<div className="space-y-4">
			<Heading sub={`${visible.length} of ${data.titles.length} titles`}>Browse</Heading>

			<div className="flex gap-2">
				<input
					id="catalog-search"
					type="search"
					enterKeyHint="search"
					autoFocus={focusSearch}
					aria-label="Search titles"
					placeholder="Search movies and shows"
					value={query}
					onChange={(e) => setParam("q", e.target.value)}
					className={`${fieldClass} min-w-0 flex-1 sm:max-w-xs`}
				/>
				<button
					type="button"
					onClick={() => setFiltering(true)}
					className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line bg-panel-2 px-3 text-sm font-semibold hover:border-zinc-500"
				>
					Filters
					{chips.length > 0 && (
						<span className="rounded-full bg-gold px-1.5 text-xs leading-5 text-ink">
							{chips.length}
						</span>
					)}
				</button>
			</div>

			<div className="flex flex-wrap items-center gap-2">
				<Segmented<View>
					label="View"
					value={view}
					onChange={setView}
					options={[
						{ value: "grid", label: "Grid" },
						{ value: "matrix", label: "Matrix" },
					]}
				/>
				<Segmented<Order>
					label="Order"
					value={order}
					onChange={setOrder}
					options={[
						{ value: "release", label: "Release" },
						{ value: "chrono", label: "Timeline" },
					]}
				/>
			</div>

			{chips.length > 0 && (
				<ul className="flex flex-wrap gap-2" aria-label="Active filters">
					{chips.map((c) => (
						<li key={c.key}>
							<button
								type="button"
								onClick={() => setParam(c.key, null)}
								className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-gold/40 bg-gold/10 px-3 text-sm text-gold hover:bg-gold/20"
							>
								{c.label}
								<span aria-hidden>✕</span>
								<span className="sr-only">(remove filter)</span>
							</button>
						</li>
					))}
					{chips.length > 1 && (
						<li>
							<button
								type="button"
								onClick={() =>
									updateParams((p) => {
										for (const c of chips) {
											p.delete(c.key);
										}
									})
								}
								className="min-h-8 px-2 text-sm text-muted hover:text-white"
							>
								Clear all
							</button>
						</li>
					)}
				</ul>
			)}

			{filtering && (
				<Sheet title="Filters" onClose={() => setFiltering(false)}>
					<label className="block space-y-1 text-sm">
						<span className="font-medium">Franchise</span>
						<select
							value={franchise ?? ""}
							onChange={(e) => setParam("franchise", e.target.value)}
							className={`${fieldClass} w-full`}
						>
							<option value="">All franchises</option>
							{FRANCHISES.map((f) => (
								<option key={f} value={f}>
									{f}
								</option>
							))}
						</select>
					</label>
					<label className="block space-y-1 text-sm">
						<span className="font-medium">Kind</span>
						<select
							value={kind ?? ""}
							onChange={(e) => setParam("kind", e.target.value)}
							className={`${fieldClass} w-full`}
						>
							<option value="">Everything</option>
							{KINDS.map((k) => (
								<option key={k} value={k}>
									{KIND_LABEL[k]}s
								</option>
							))}
						</select>
					</label>
					<label className="block space-y-1 text-sm">
						<span className="font-medium">Who's seen it</span>
						<select
							value={seen}
							onChange={(e) => setParam("seen", e.target.value)}
							className={`${fieldClass} w-full`}
						>
							<option value="">Anyone or no one</option>
							{seenOptions.map((o) => (
								<option key={o.value} value={o.value}>
									{o.label}
								</option>
							))}
						</select>
					</label>
					<label className="flex items-center gap-2 py-1 text-sm">
						<input
							type="checkbox"
							checked={!hideUpcoming}
							onChange={(e) => setParam("upcoming", e.target.checked ? null : "hide")}
							className="size-4 accent-hero"
						/>
						Show upcoming titles
					</label>
					<button
						type="button"
						onClick={() => setFiltering(false)}
						className="min-h-10 w-full rounded-lg bg-hero px-4 text-sm font-semibold text-white hover:bg-hero-dark"
					>
						Show {visible.length} {visible.length === 1 ? "title" : "titles"}
					</button>
				</Sheet>
			)}

			<ErrorNote error={actionError} />

			{visible.length === 0 ? (
				<Card>
					<p className="text-sm text-muted">Nothing matches those filters.</p>
				</Card>
			) : view === "grid" ? (
				<Grid rows={visible} members={data.members} meId={me.id} />
			) : (
				<Matrix rows={visible} members={data.members} meId={me.id} busy={busy} onToggle={toggle} />
			)}
		</div>
	);
}

type Row = { t: CatalogTitle; n: number };

function Grid({ rows, members, meId }: { rows: Array<Row>; members: Array<Member>; meId: number }) {
	return (
		<ul className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
			{rows.map(({ t }) => {
				const mine = cellLabel(t, t.seen[meId]);
				const viewers = members.filter((m) => t.seen[m.id]);
				return (
					<li key={t.id}>
						<Link to={`/t/${t.slug}`} className="group block">
							<div className="relative">
								<Poster
									path={t.posterPath}
									name={t.name}
									className={`transition group-hover:ring-2 group-hover:ring-gold ${t.status === "upcoming" ? "opacity-60" : ""}`}
								/>
								{mine && (
									<span className="absolute top-1.5 right-1.5 rounded-full bg-hero px-2 py-0.5 text-xs font-bold shadow">
										{mine}
									</span>
								)}
								{t.status === "upcoming" && (
									<span className="absolute top-1.5 left-1.5">
										<Pill tone="gold">Soon</Pill>
									</span>
								)}
								{viewers.length > 0 && (
									<span className="absolute inset-x-0 bottom-0 flex flex-wrap gap-0.5 bg-gradient-to-t from-black/90 to-transparent px-1.5 pt-4 pb-1 text-sm">
										{viewers.map((m) => (
											<span key={m.id} title={m.displayName} aria-label={m.displayName}>
												{m.emoji}
											</span>
										))}
									</span>
								)}
							</div>
							<p className="mt-1.5 line-clamp-2 text-sm leading-tight font-medium">
								{t.shortName ?? t.name}
							</p>
							<p className="text-xs text-muted">
								{[year(t.releaseDate), t.kind === "movie" ? null : KIND_LABEL[t.kind]]
									.filter(Boolean)
									.join(" · ")}
							</p>
						</Link>
					</li>
				);
			})}
		</ul>
	);
}

function Matrix({
	rows,
	members,
	meId,
	busy,
	onToggle,
}: {
	rows: Array<Row>;
	members: Array<Member>;
	meId: number;
	busy: number | null;
	onToggle: (t: CatalogTitle) => void;
}) {
	return (
		<div className="overflow-x-auto rounded-2xl border border-line bg-panel">
			<table className="w-full border-collapse text-sm">
				<thead className="sticky top-0 bg-panel-2">
					<tr>
						<th scope="col" className="w-10 px-2 py-2 text-right font-medium text-muted">
							#
						</th>
						<th scope="col" className="px-2 py-2 text-left font-medium text-muted">
							Title
						</th>
						{members.map((m) => (
							<th
								key={m.id}
								scope="col"
								className={`w-11 px-1 py-2 text-xl ${m.id === meId ? "bg-hero/15" : ""}`}
							>
								<MemberEmoji member={m} />
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map(({ t, n }) => {
						const canToggle = t.kind !== "show" && t.status === "released";
						return (
							<tr key={t.id} className="border-t border-line/60 hover:bg-panel-2/60">
								<td className="px-2 py-1.5 text-right text-xs text-muted tabular-nums">{n}</td>
								<th scope="row" className="max-w-56 px-2 py-1.5 text-left font-normal">
									<Link to={`/t/${t.slug}`} className="line-clamp-2 leading-tight hover:text-gold">
										{t.shortName ?? t.name}
									</Link>
									{t.status === "upcoming" && <span className="text-xs text-gold">upcoming</span>}
								</th>
								{members.map((m) => {
									const label = cellLabel(t, t.seen[m.id]);
									const mine = m.id === meId;
									const content = label ?? <span className="text-line">·</span>;
									return (
										<td key={m.id} className={`px-1 text-center ${mine ? "bg-hero/10" : ""}`}>
											{mine && canToggle ? (
												<button
													type="button"
													disabled={busy !== null}
													onClick={() => onToggle(t)}
													aria-label={`${label ? "Unmark" : "Mark"} ${t.name} as watched`}
													aria-pressed={!!label}
													className={`min-h-9 w-full rounded font-semibold ${busy === t.id ? "animate-pulse" : ""} ${label ? "text-emerald-300" : "hover:bg-panel-2"}`}
												>
													{content}
												</button>
											) : mine && t.kind === "show" ? (
												<Link
													to={`/t/${t.slug}`}
													className="block min-h-9 py-2 font-semibold text-emerald-300"
													aria-label={`${t.name} seasons`}
												>
													{content}
												</Link>
											) : (
												<span className="font-semibold text-emerald-300">{content}</span>
											)}
										</td>
									);
								})}
							</tr>
						);
					})}
				</tbody>
			</table>
			<p className="border-t border-line px-3 py-2 text-xs text-muted">
				Tap your column to mark movies watched. Shows open their seasons.{" "}
				<Link
					to={profilePath({
						id: meId,
						username: members.find((m) => m.id === meId)?.username ?? null,
					})}
					className="underline"
				>
					Your profile
				</Link>
			</p>
		</div>
	);
}
