import {
	DndContext,
	DragOverlay,
	KeyboardSensor,
	MouseSensor,
	TouchSensor,
	closestCorners,
	useDroppable,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import type { DragEndEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/core";
import {
	SortableContext,
	arrayMove,
	rectSortingStrategy,
	sortableKeyboardCoordinates,
	useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, NavLink, Navigate, useParams } from "react-router";
import type {
	Franchise,
	GroupTierItem,
	GroupTierList,
	Member,
	Tier,
	TierItem,
	TierList,
} from "../../shared/api.ts";
import { FRANCHISES, TIERS, isFranchise } from "../../shared/api.ts";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { Button, Card, ErrorNote, Heading, Spinner, fieldClass } from "../components/ui.tsx";
import { Poster, profilePath } from "../components/watch.tsx";
import { useApi } from "../useApi.ts";

type ContainerId = Tier | "tray";

const TIER_STYLE: Record<Tier, string> = {
	S: "bg-red-500",
	A: "bg-orange-500",
	B: "bg-amber-400",
	C: "bg-lime-500",
	D: "bg-sky-500",
	F: "bg-zinc-500",
};

const keyOf = (i: Pick<TierItem, "targetType" | "targetId">) => `${i.targetType}:${i.targetId}`;
const isTier = (v: string): v is Tier => TIERS.some((t) => t === v);
const isContainer = (v: string): v is ContainerId => v === "tray" || isTier(v);
const CONTAINERS: ReadonlyArray<ContainerId> = [...TIERS, "tray"];
const itemLabel = (i: TierItem) =>
	i.seasonNumber === null ? i.name : `${i.name} S${i.seasonNumber}`;

const tab = ({ isActive }: { isActive: boolean }) =>
	`rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-panel-2 text-white" : "text-muted hover:text-white"}`;

function Tabs({ members, meId }: { members: Array<Member>; meId: number }) {
	return (
		<nav aria-label="Tier lists" className="flex flex-wrap items-center gap-1">
			<NavLink to="/tiers" end className={tab}>
				My list
			</NavLink>
			<NavLink to="/tiers/group" className={tab}>
				Group
			</NavLink>
			{members
				.filter((m) => m.id !== meId)
				.map((m) => (
					<NavLink
						key={m.id}
						to={`/tiers/${m.username ?? m.id}`}
						className={tab}
						title={`${m.displayName}'s list`}
					>
						<span aria-hidden>{m.emoji}</span>
						<span className="sr-only">{m.displayName}'s list</span>
					</NavLink>
				))}
		</nav>
	);
}

function useMembers() {
	return useApi<{ members: Array<Member> }>("/members").data?.members ?? [];
}

/** A poster-sized tile; the season number sits in the corner. */
function Tile({ item, children }: { item: TierItem; children?: ReactNode }) {
	return (
		<span className="relative block w-14 sm:w-16">
			<Poster
				path={item.posterPath}
				name={itemLabel(item)}
				size="w92"
				className="rounded-md text-[9px] [&>span]:text-[10px]"
			/>
			{item.seasonNumber !== null && (
				<span className="absolute top-0.5 right-0.5 rounded bg-black/80 px-1 text-[10px] font-bold">
					S{item.seasonNumber}
				</span>
			)}
			{children}
		</span>
	);
}

function Row({ tier, children, id }: { tier: Tier; children: ReactNode; id?: string }) {
	const { setNodeRef, isOver } = useDroppable({
		id: id ?? `static-${tier}`,
		disabled: id === undefined,
	});
	return (
		<div className="flex min-h-20 overflow-hidden rounded-xl border border-line bg-panel">
			<div
				className={`flex w-12 shrink-0 items-center justify-center font-display text-3xl text-ink ${TIER_STYLE[tier]}`}
			>
				{tier}
			</div>
			<div
				ref={setNodeRef}
				className={`flex flex-1 flex-wrap content-start gap-1.5 p-1.5 ${isOver ? "bg-panel-2" : ""}`}
			>
				{children}
			</div>
		</div>
	);
}

// ---------- My list (editor) ----------

export function MyTiers() {
	const { me } = useAuth();
	const members = useMembers();
	const { data, error } = useApi<TierList>(me ? `/tiers/${me.username ?? me.id}` : null);
	if (!me) {
		return <Spinner />;
	}
	return (
		<div className="space-y-4">
			<Heading sub="Drag things you've watched into tiers, or tap one to place it.">
				Tier list
			</Heading>
			<Tabs members={members} meId={me.id} />
			<ErrorNote error={error} />
			{data ? <Editor key={data.member.id} list={data} /> : !error && <Spinner />}
		</div>
	);
}

type Columns = Record<ContainerId, Array<string>>;

function initialColumns(list: TierList): Columns {
	const cols: Columns = { S: [], A: [], B: [], C: [], D: [], F: [], tray: list.tray.map(keyOf) };
	for (const p of list.placed) {
		cols[p.tier].push(keyOf(p));
	}
	return cols;
}

function Editor({ list }: { list: TierList }) {
	const items = useMemo(
		() => new Map([...list.placed, ...list.tray].map((i) => [keyOf(i), i])),
		[list],
	);
	const [cols, setCols] = useState<Columns>(() => initialColumns(list));
	const [active, setActive] = useState<string | null>(null);
	const [picking, setPicking] = useState<string | null>(null);
	const [franchise, setFranchise] = useState<Franchise | "">("");
	const [query, setQuery] = useState("");
	const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
	const [error, setError] = useState<string | null>(null);
	const [version, setVersion] = useState(0);
	const colsRef = useRef(cols);
	useEffect(() => {
		colsRef.current = cols;
	}, [cols]);

	// Save shortly after each change (drops and taps), sending the whole list.
	useEffect(() => {
		if (version === 0) {
			return;
		}
		const timer = setTimeout(() => {
			setStatus("saving");
			const entries = TIERS.flatMap((tier) =>
				colsRef.current[tier].flatMap((k) => {
					const i = items.get(k);
					return i ? [{ targetType: i.targetType, targetId: i.targetId, tier }] : [];
				}),
			);
			api("PUT", "/tiers", { entries })
				.then(() => {
					setStatus("saved");
					setError(null);
				})
				.catch((error_: unknown) => {
					setStatus("error");
					setError(error_ instanceof Error ? error_.message : "Couldn't save");
				});
		}, 500);
		return () => clearTimeout(timer);
	}, [version, items]);

	const changed = () => setVersion((v) => v + 1);

	const sensors = useSensors(
		useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
		useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
		useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
	);

	const containerOf = (id: string): ContainerId | undefined =>
		isContainer(id) ? id : CONTAINERS.find((c) => cols[c].includes(id));

	function onDragStart(e: DragStartEvent) {
		setActive(String(e.active.id));
	}

	function onDragOver({ active: a, over }: DragOverEvent) {
		if (!over) {
			return;
		}
		const id = String(a.id);
		const from = containerOf(id);
		const to = containerOf(String(over.id));
		if (!from || !to || from === to) {
			return;
		}
		setCols((prev) => {
			const target = prev[to];
			const overIndex = target.indexOf(String(over.id));
			const index = overIndex === -1 ? target.length : overIndex;
			return {
				...prev,
				[from]: prev[from].filter((k) => k !== id),
				[to]: [...target.slice(0, index), id, ...target.slice(index)],
			};
		});
	}

	function onDragEnd({ active: a, over }: DragEndEvent) {
		setActive(null);
		const id = String(a.id);
		const from = containerOf(id);
		const to = over ? containerOf(String(over.id)) : undefined;
		if (from && to && from === to && over) {
			const oldIndex = cols[from].indexOf(id);
			const newIndex = cols[to].indexOf(String(over.id));
			if (newIndex !== -1 && oldIndex !== newIndex) {
				setCols((prev) => ({ ...prev, [from]: arrayMove(prev[from], oldIndex, newIndex) }));
			}
		}
		changed();
	}

	function moveTo(key: string, to: ContainerId) {
		setCols((prev) => {
			const next = { ...prev };
			for (const c of CONTAINERS) {
				next[c] = next[c].filter((k) => k !== key);
			}
			next[to] = [...next[to], key];
			return next;
		});
		setPicking(null);
		changed();
	}

	const q = query.trim().toLowerCase();
	const trayShown = cols.tray.filter((k) => {
		const i = items.get(k);
		return (
			i && (!franchise || i.franchise === franchise) && (!q || i.name.toLowerCase().includes(q))
		);
	});
	const activeItem = active ? items.get(active) : undefined;
	const pickingItem = picking ? items.get(picking) : undefined;
	const placedCount = TIERS.reduce((n, t) => n + cols[t].length, 0);

	if (items.size === 0) {
		return (
			<Card>
				<p className="text-sm text-muted">
					Nothing to rank yet.{" "}
					<Link to="/catalog" className="text-gold underline">
						Log some watches
					</Link>{" "}
					first.
				</p>
			</Card>
		);
	}

	return (
		<DndContext
			sensors={sensors}
			collisionDetection={closestCorners}
			onDragStart={onDragStart}
			onDragOver={onDragOver}
			onDragEnd={onDragEnd}
			onDragCancel={() => setActive(null)}
		>
			<p className="text-xs text-muted" role="status" aria-live="polite">
				{placedCount} placed ·{" "}
				{status === "saving"
					? "Saving…"
					: status === "saved"
						? "Saved"
						: status === "error"
							? "Not saved"
							: "Changes save automatically"}
			</p>
			<ErrorNote error={error} />

			<div className="space-y-1.5">
				{TIERS.map((tier) => (
					<Row key={tier} tier={tier} id={tier}>
						<SortableContext items={cols[tier]} strategy={rectSortingStrategy}>
							{cols[tier].map((k) => {
								const i = items.get(k);
								return i ? <SortableTile key={k} id={k} item={i} onPick={setPicking} /> : null;
							})}
						</SortableContext>
					</Row>
				))}
			</div>

			<Card className="space-y-3">
				<div className="flex flex-wrap items-center gap-2">
					<h2 className="mr-auto text-sm font-semibold tracking-wide text-muted uppercase">
						Not placed ({cols.tray.length})
					</h2>
					<select
						aria-label="Franchise"
						value={franchise}
						onChange={(e) => setFranchise(isFranchise(e.target.value) ? e.target.value : "")}
						className={`${fieldClass} w-auto`}
					>
						<option value="">All</option>
						{FRANCHISES.map((f) => (
							<option key={f} value={f}>
								{f}
							</option>
						))}
					</select>
					<input
						type="search"
						aria-label="Search the tray"
						placeholder="Search"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						className={`${fieldClass} w-32`}
					/>
				</div>
				<TrayDrop>
					<SortableContext items={trayShown} strategy={rectSortingStrategy}>
						{trayShown.map((k) => {
							const i = items.get(k);
							return i ? <SortableTile key={k} id={k} item={i} onPick={setPicking} /> : null;
						})}
					</SortableContext>
					{cols.tray.length === 0 && (
						<p className="p-2 text-sm text-muted">Everything you've watched is placed. 🎉</p>
					)}
				</TrayDrop>
			</Card>

			<DragOverlay>{activeItem ? <Tile item={activeItem} /> : null}</DragOverlay>

			{pickingItem && picking && (
				<Sheet onClose={() => setPicking(null)} title={itemLabel(pickingItem)}>
					<div className="grid grid-cols-6 gap-2">
						{TIERS.map((t) => (
							<button
								key={t}
								type="button"
								onClick={() => moveTo(picking, t)}
								className={`min-h-12 rounded-lg font-display text-2xl text-ink ${TIER_STYLE[t]} ${containerOf(picking) === t ? "ring-2 ring-white" : ""}`}
							>
								{t}
							</button>
						))}
					</div>
					<div className="flex flex-wrap gap-2">
						{containerOf(picking) !== "tray" && (
							<Button variant="ghost" onClick={() => moveTo(picking, "tray")}>
								Unplace
							</Button>
						)}
						<Link
							to={`/t/${pickingItem.slug}`}
							className="inline-flex min-h-10 items-center px-2 text-sm text-gold underline"
						>
							Open title page
						</Link>
					</div>
				</Sheet>
			)}
		</DndContext>
	);
}

function TrayDrop({ children }: { children: ReactNode }) {
	const { setNodeRef, isOver } = useDroppable({ id: "tray" });
	return (
		<div
			ref={setNodeRef}
			className={`flex min-h-20 flex-wrap content-start gap-1.5 rounded-xl border border-dashed border-line p-1.5 ${isOver ? "bg-panel-2" : ""}`}
		>
			{children}
		</div>
	);
}

function SortableTile({
	id,
	item,
	onPick,
}: {
	id: string;
	item: TierItem;
	onPick: (id: string) => void;
}) {
	const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
		id,
	});
	return (
		<button
			ref={setNodeRef}
			type="button"
			{...attributes}
			{...listeners}
			onClick={() => onPick(id)}
			aria-label={`${itemLabel(item)}: tap to place, or drag`}
			style={{ transform: CSS.Transform.toString(transform), transition }}
			className={`touch-manipulation rounded-md ${isDragging ? "opacity-30" : ""}`}
		>
			<Tile item={item} />
		</button>
	);
}

function Sheet({
	title,
	onClose,
	children,
}: {
	title: string;
	onClose: () => void;
	children: ReactNode;
}) {
	useEffect(() => {
		const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose();
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);
	return (
		<div
			className="fixed inset-0 z-30 flex items-end justify-center bg-black/60 sm:items-center"
			onClick={onClose}
		>
			<div
				role="dialog"
				aria-modal="true"
				aria-label={title}
				onClick={(e) => e.stopPropagation()}
				className="w-full max-w-md space-y-3 rounded-t-2xl border border-line bg-panel p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:rounded-2xl"
			>
				<div className="flex items-center gap-2">
					<h2 className="mr-auto font-display text-2xl tracking-wide uppercase">{title}</h2>
					<button
						type="button"
						onClick={onClose}
						aria-label="Close"
						className="rounded px-2 py-1 text-muted hover:text-white"
					>
						✕
					</button>
				</div>
				{children}
			</div>
		</div>
	);
}

// ---------- Someone else's list ----------

export function UserTiers() {
	const { user = "" } = useParams();
	const { me } = useAuth();
	const members = useMembers();
	const { data, error } = useApi<TierList>(`/tiers/${encodeURIComponent(user)}`);
	if (!me) {
		return <Spinner />;
	}
	if (data && data.member.id === me.id) {
		return <Navigate to="/tiers" replace />;
	}
	return (
		<div className="space-y-4">
			<Heading sub={data ? `${data.placed.length} placed` : undefined}>
				{data ? `${data.member.emoji} ${data.member.displayName}'s tiers` : "Tier list"}
			</Heading>
			<Tabs members={members} meId={me.id} />
			<ErrorNote error={error} />
			{!data ? (
				!error && <Spinner />
			) : data.placed.length === 0 ? (
				<Card>
					<p className="text-sm text-muted">
						{data.member.displayName} hasn't ranked anything yet.{" "}
						<Link to={profilePath(data.member)} className="text-gold underline">
							See their profile
						</Link>
					</p>
				</Card>
			) : (
				<div className="space-y-1.5">
					{TIERS.map((tier) => (
						<Row key={tier} tier={tier}>
							{data.placed
								.filter((p) => p.tier === tier)
								.map((p) => (
									<Link key={keyOf(p)} to={`/t/${p.slug}`} title={itemLabel(p)}>
										<Tile item={p} />
									</Link>
								))}
						</Row>
					))}
				</div>
			)}
		</div>
	);
}

// ---------- Group list ----------

// How much people disagree, from the standard deviation of their placements.
const SPREADS = [
	{ below: 0.75, label: "agreed", dot: "bg-emerald-400" },
	{ below: 1.5, label: "mixed", dot: "bg-gold" },
	{ below: Infinity, label: "divisive", dot: "bg-hero" },
] as const;

const spreadLabel = (spread: number) => SPREADS.find((s) => spread < s.below) ?? SPREADS[2];

export function GroupTiers() {
	const { me } = useAuth();
	const { data, error } = useApi<GroupTierList>("/group-tiers");
	const [open, setOpen] = useState<GroupTierItem | null>(null);
	if (!me) {
		return <Spinner />;
	}
	const byId = new Map((data?.members ?? []).map((m) => [m.id, m]));
	return (
		<div className="space-y-4">
			<Heading
				sub={`Everyone's placements averaged (S = 6 … F = 1). Needs ${data?.minPlacements ?? 2}+ people to place something.`}
			>
				Group tiers
			</Heading>
			<Tabs members={data?.members ?? []} meId={me.id} />
			<ErrorNote error={error} />
			{!data ? (
				!error && <Spinner />
			) : data.items.length === 0 ? (
				<Card>
					<p className="text-sm text-muted">
						Nothing has enough placements yet.{" "}
						<Link to="/tiers" className="text-gold underline">
							Rank your watches
						</Link>
						.
					</p>
				</Card>
			) : (
				<>
					<div className="space-y-1.5">
						{TIERS.map((tier) => (
							<Row key={tier} tier={tier}>
								{data.items
									.filter((i) => i.tier === tier)
									.map((i) => {
										const s = spreadLabel(i.spread);
										return (
											<button
												key={keyOf(i)}
												type="button"
												onClick={() => setOpen(i)}
												aria-label={`${itemLabel(i)}: average ${i.average}, ${s.label}`}
											>
												<Tile item={i}>
													<span className="mt-0.5 flex items-center justify-center gap-1 text-[10px] text-muted tabular-nums">
														<span className={`size-1.5 rounded-full ${s.dot}`} aria-hidden />
														{i.average.toFixed(1)}
													</span>
												</Tile>
											</button>
										);
									})}
							</Row>
						))}
					</div>
					<p className="flex flex-wrap gap-3 text-xs text-muted">
						{SPREADS.map((s) => (
							<span key={s.label} className="flex items-center gap-1">
								<span className={`size-2 rounded-full ${s.dot}`} aria-hidden />
								{s.label}
							</span>
						))}
					</p>
				</>
			)}
			{open && (
				<Sheet title={itemLabel(open)} onClose={() => setOpen(null)}>
					<p className="text-sm text-muted">
						Average {open.average.toFixed(2)} → {open.tier} · spread ±{open.spread.toFixed(2)} (
						{spreadLabel(open.spread).label})
					</p>
					<ul className="space-y-1.5">
						{open.placements.map((p) => {
							const m = byId.get(p.userId);
							return (
								<li key={p.userId} className="flex items-center gap-3">
									<span
										className={`flex size-8 items-center justify-center rounded font-display text-xl text-ink ${TIER_STYLE[p.tier]}`}
									>
										{p.tier}
									</span>
									<span className="text-xl" aria-hidden>
										{m?.emoji}
									</span>
									<span>{m?.displayName ?? "Someone"}</span>
								</li>
							);
						})}
					</ul>
					<Link to={`/t/${open.slug}`} className="text-sm text-gold underline">
						Open title page
					</Link>
				</Sheet>
			)}
		</div>
	);
}
